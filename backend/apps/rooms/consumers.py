from datetime import timedelta

from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncJsonWebsocketConsumer
from django.db import transaction
from django.utils import timezone

from apps.games.registry import registry as game_registry
from apps.players.auth import authenticate_guest_token, extract_guest_token_from_scope
from apps.players.models import GuestPlayer

from .models import LudoTurnEvent, Room, RoomPresence, get_room_ttl_seconds


LUDO_TURN_RATE_WINDOW = timedelta(minutes=1)
LUDO_TURN_RATE_LIMIT = 20
LUDO_TURN_TIMEOUT_MS = 15 * 60 * 1000


class RoomConsumer(AsyncJsonWebsocketConsumer):
    """Authenticated WebSocket consumer for two-player game rooms."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.invite_code: str = ''
        self.room_group_name: str = ''
        self.room: Room | None = None
        self.player: GuestPlayer | None = None
        self._joined_group: bool = False

    async def connect(self):
        self.invite_code = self.scope['url_route']['kwargs']['invite_code']
        self.room_group_name = f'room_{self.invite_code}'

        raw_token = extract_guest_token_from_scope(self.scope)
        player = await self._authenticate(raw_token)
        if player is None:
            await self.close(code=4401)
            return

        result, error_code = await self._authorize_and_register(
            self.invite_code, player, self.channel_name
        )
        if error_code is not None or result is None:
            await self.close(code=error_code or 4400)
            return

        room, room_dict, started_now, connected_ids = result
        self.player = player
        self.room = room

        await self.channel_layer.group_add(self.room_group_name, self.channel_name)
        self._joined_group = True
        await self.accept()

        await self.channel_layer.group_send(
            self.room_group_name,
            {
                'type': 'room.event',
                'sender_channel': self.channel_name,
                'payload': {
                    'type': 'player.connected',
                    'player': {
                        'id': str(player.id),
                        'nickname': player.nickname,
                    },
                },
            },
        )

        if started_now:
            await self.channel_layer.group_send(
                self.room_group_name,
                {
                    'type': 'room.event',
                    'payload': {
                        'type': 'game.started',
                        'room': room_dict,
                        'game_state': room_dict['game_state'],
                        'connected_players': connected_ids,
                    },
                },
            )
        elif room_dict.get('game_state'):
            await self.send_json(
                {
                    'type': 'game.state',
                    'room': room_dict,
                    'game_state': room_dict['game_state'],
                    'connected_players': connected_ids,
                }
            )

    async def disconnect(self, close_code):
        if self.room is not None and self.player is not None:
            await self._unregister_presence(
                self.room.id, self.player.id, self.channel_name
            )
            if self._joined_group:
                await self.channel_layer.group_send(
                    self.room_group_name,
                    {
                        'type': 'room.event',
                        'sender_channel': self.channel_name,
                        'payload': {
                            'type': 'player.disconnected',
                            'player': {
                                'id': str(self.player.id),
                                'nickname': self.player.nickname,
                            },
                        },
                    },
                )

        if self._joined_group:
            await self.channel_layer.group_discard(
                self.room_group_name, self.channel_name
            )
            self._joined_group = False

    async def receive_json(self, content, **kwargs):
        if not isinstance(content, dict):
            await self.send_json({'type': 'error', 'error': 'invalid_message'})
            return

        msg_type = content.get('type')

        if msg_type == 'ping':
            expired = await self._expire_ludo_turn_if_needed()
            if expired is not None:
                await self.channel_layer.group_send(
                    self.room_group_name,
                    {'type': 'room.event', 'payload': expired},
                )
            await self.send_json({'type': 'pong'})
            return

        if msg_type == 'game.move':
            events, error = await self._process_move(content)
            if error is not None:
                await self.send_json(error)
                return
            for payload in events:
                await self.channel_layer.group_send(
                    self.room_group_name,
                    {'type': 'room.event', 'payload': payload},
                )
            return

        if msg_type == 'game.turn.completed':
            accepted, error, duplicate = await self._process_ludo_turn(content)
            if error is not None:
                await self.send_json(error)
                return
            if accepted is None:
                await self.send_json({'type': 'game.turn.rejected', 'error': 'invalid_turn'})
                return
            ack = {
                **accepted,
                'type': 'game.turn.accepted',
            }
            await self.send_json(ack)
            if not duplicate:
                await self.channel_layer.group_send(
                    self.room_group_name,
                    {
                        'type': 'room.event',
                        'sender_channel': self.channel_name,
                        'payload': accepted,
                    },
                )
            return

        if msg_type == 'game.start':
            payload, error = await self._process_game_start(content)
            if error is not None:
                await self.send_json(error)
                return
            await self.channel_layer.group_send(
                self.room_group_name,
                {'type': 'room.event', 'payload': payload},
            )
            return

        if msg_type in {'rematch.requested', 'rematch.request'}:
            payload, error = await self._process_rematch_request(content)
            if error is not None:
                await self.send_json(error)
                return
            await self.channel_layer.group_send(
                self.room_group_name,
                {'type': 'room.event', 'payload': payload},
            )
            return

        if msg_type in {'rematch.accepted', 'rematch.accept'}:
            payload, error = await self._process_rematch_accept(content)
            if error is not None:
                await self.send_json(error)
                return
            await self.channel_layer.group_send(
                self.room_group_name,
                {'type': 'room.event', 'payload': payload},
            )
            return

        if msg_type in {'rematch.declined', 'rematch.decline'}:
            payload, error = await self._process_rematch_decline(content)
            if error is not None:
                await self.send_json(error)
                return
            await self.channel_layer.group_send(
                self.room_group_name,
                {'type': 'room.event', 'payload': payload},
            )
            return

        await self.send_json({'type': 'error', 'error': 'unsupported_message'})

    async def room_event(self, event):
        if event.get('sender_channel') == self.channel_name:
            return
        await self.send_json(event['payload'])

    @database_sync_to_async
    def _expire_ludo_turn_if_needed(self) -> dict | None:
        if self.room is None:
            return None
        with transaction.atomic():
            room = Room.objects.select_for_update().filter(pk=self.room.pk).first()
            if room is None or room.game_slug != 'ludo' or not room.game_state:
                return None
            state = room.game_state
            if state.get('status') != 'active':
                return None
            started = state.get('turn_started_at_ms')
            now = timezone.now()
            if not isinstance(started, int) or int(now.timestamp() * 1000) - started <= LUDO_TURN_TIMEOUT_MS:
                return None
            old_player = state['turn']
            next_index = (int(state.get('turn_index', 0)) + 1) % len(state['players'])
            state = {**state, 'turn_index': next_index, 'turn': state['players'][next_index],
                     'turn_id': int(state.get('turn_id', 1)) + 1,
                     'version': int(state.get('version', 0)) + 1,
                     'turn_started_at_ms': int(now.timestamp() * 1000),
                     'dice_values': [], 'dice_used': [], 'extra_turn_pending': False,
                     'last_turn_timeout': {'player_id': old_player, 'turn_id': state.get('turn_id', 1)}}
            room.game_state = state
            room.last_activity_at = now
            room.save(update_fields=['game_state', 'last_activity_at'])
            room_dict = room.to_dict()
            return {
                'type': 'game.turn.expired', 'room': room_dict,
                'game_state': room_dict.get('game_state'),
                'connected_players': [str(pid) for pid in RoomPresence.objects.filter(room=room).values_list('player_id', flat=True)],
            }

    @database_sync_to_async
    def _process_ludo_turn(self, content: dict) -> tuple[dict | None, dict | None, bool]:
        if self.room is None or self.player is None:
            return None, {'type': 'game.turn.rejected', 'error': 'unauthorized'}, False

        event_id = content.get('event_id')
        if not isinstance(event_id, str) or not event_id or len(event_id) > 64:
            return None, {'type': 'game.turn.rejected', 'error': 'invalid_event_id', 'detail': 'A valid turn event ID is required.'}, False

        submitted = {
            'game': content.get('game'),
            'room_id': content.get('room_id'),
            'player_id': content.get('player_id'),
            'expected_version': content.get('expected_version'),
            'turn_id': content.get('turn_id'),
            'rolls': content.get('rolls'),
            'moves': content.get('moves'),
        }
        now = timezone.now()
        with transaction.atomic():
            room = Room.objects.select_for_update().filter(pk=self.room.pk).first()
            if room is None or room.mark_expired_if_needed():
                return None, {'type': 'game.turn.rejected', 'event_id': event_id, 'error': 'room_unavailable'}, False
            if room.game_slug != 'ludo' or not room.has_player(self.player.id):
                return None, {'type': 'game.turn.rejected', 'event_id': event_id, 'error': 'forbidden'}, False

            existing = LudoTurnEvent.objects.filter(room=room, event_id=event_id).first()
            if existing is not None:
                if existing.player_id != self.player.id or existing.payload != submitted:
                    return None, {'type': 'game.turn.rejected', 'event_id': event_id, 'error': 'event_id_conflict', 'detail': 'This event ID was already used for a different turn.'}, False
                room_dict = room.to_dict()
                if not existing.accepted:
                    return None, {
                        'type': 'game.turn.rejected', 'event_id': event_id,
                        'error': 'turn_rejected', 'detail': existing.error_detail,
                        'room': room_dict, 'game_state': room_dict.get('game_state'),
                    }, False
                return {
                    'event_id': event_id,
                    'player_id': str(self.player.id),
                    'room': room_dict,
                    'game_state': room_dict.get('game_state'),
                    'connected_players': [str(pid) for pid in RoomPresence.objects.filter(room=room).values_list('player_id', flat=True)],
                }, None, True

            recent_attempts = LudoTurnEvent.objects.filter(
                room=room, player=self.player, created_at__gte=now - LUDO_TURN_RATE_WINDOW
            ).count()
            if recent_attempts >= LUDO_TURN_RATE_LIMIT:
                return None, {'type': 'game.turn.rejected', 'event_id': event_id, 'error': 'rate_limited', 'detail': 'Too many turn submissions. Please wait briefly.'}, False

            attempt = LudoTurnEvent.objects.create(
                room=room,
                player=self.player,
                event_id=event_id,
                expected_version=content.get('expected_version') if isinstance(content.get('expected_version'), int) and content.get('expected_version') >= 0 else 0,
                turn_id=content.get('turn_id') if isinstance(content.get('turn_id'), int) and content.get('turn_id') >= 0 else 0,
                payload=submitted,
            )
            room_dict = room.to_dict()
            state = room.game_state
            def reject(code: str, detail: str):
                attempt.error_detail = detail[:240]
                attempt.save(update_fields=['error_detail'])
                return None, {
                    'type': 'game.turn.rejected', 'event_id': event_id,
                    'error': code, 'detail': detail,
                    'room': room_dict, 'game_state': room_dict.get('game_state'),
                }, False

            if not state or state.get('status') != 'active':
                return reject('game_not_active', 'This Ludo game is not active.')
            if submitted['game'] != 'ludo' or submitted['room_id'] != room.invite_code or submitted['player_id'] != str(self.player.id):
                return reject('turn_identity_mismatch', 'The submitted turn does not match this room and player.')
            expected_version = submitted['expected_version']
            turn_id = submitted['turn_id']
            if isinstance(expected_version, bool) or not isinstance(expected_version, int) or expected_version < 0:
                return reject('invalid_version', 'The expected game-state version is invalid.')
            if isinstance(turn_id, bool) or not isinstance(turn_id, int) or turn_id < 1:
                return reject('invalid_turn_id', 'The turn identifier is invalid.')
            if expected_version != int(state.get('version', 0)) or turn_id != int(state.get('turn_id', 1)):
                return reject('stale_turn', 'The game changed before this turn was accepted.')
            if state.get('turn') != str(self.player.id):
                return reject('not_your_turn', 'It is not your turn.')
            started = state.get('turn_started_at_ms')
            if isinstance(started, int) and int(now.timestamp() * 1000) - started > LUDO_TURN_TIMEOUT_MS:
                return reject('turn_timeout', 'This turn timed out. The latest board state has been restored.')

            engine = game_registry.get('ludo')
            if engine is None:
                return reject('unknown_game', 'Ludo is unavailable.')
            try:
                new_state, replayed_moves = engine.apply_completed_turn(
                    state, str(self.player.id), submitted['rolls'], submitted['moves']
                )
            except (TypeError, ValueError, KeyError) as exc:
                return reject('illegal_turn', str(exc))

            new_state['last_event_id'] = event_id
            room.game_state = new_state
            room.last_activity_at = now
            if new_state.get('status') == 'completed':
                room.status = Room.Status.COMPLETED
            room.save(update_fields=['game_state', 'status', 'last_activity_at'])
            attempt.accepted = True
            attempt.result_version = new_state['version']
            attempt.save(update_fields=['accepted', 'result_version'])
            room_dict = room.to_dict()
            return {
                'type': 'game.turn.completed',
                'event_id': event_id,
                'player_id': str(self.player.id),
                'turn_id': turn_id,
                'expected_version': expected_version,
                'rolls': submitted['rolls'],
                'moves': replayed_moves,
                'room': room_dict,
                'game_state': room_dict.get('game_state'),
                'connected_players': [str(pid) for pid in RoomPresence.objects.filter(room=room).values_list('player_id', flat=True)],
            }, None, False

    @database_sync_to_async
    def _authenticate(self, raw_token: str | None) -> GuestPlayer | None:
        return authenticate_guest_token(raw_token)

    @database_sync_to_async
    def _authorize_and_register(
        self, invite_code: str, player: GuestPlayer, channel_name: str
    ) -> tuple[tuple[Room, dict, bool, list[str]] | None, int | None]:
        with transaction.atomic():
            room = (
                Room.objects.select_for_update()
                .filter(invite_code=invite_code)
                .first()
            )
            if room is None:
                return None, 4404

            if room.mark_expired_if_needed():
                return None, 4410

            if not room.has_player(player.id):
                return None, 4403

            other_connected = (
                RoomPresence.objects.filter(room=room)
                .exclude(player=player)
                .count()
            )
            engine = game_registry.get(room.game_slug)
            max_players = engine.metadata.max_players if engine is not None else 2
            if other_connected >= max_players - 1:
                return None, 4409

            RoomPresence.objects.update_or_create(
                room=room,
                player=player,
                defaults={'channel_name': channel_name},
            )

            now = timezone.now()
            room.last_activity_at = now
            started_now = False

            connected_ids = [
                str(pid)
                for pid in RoomPresence.objects.filter(room=room).values_list(
                    'player_id', flat=True
                )
            ]

            if (
                room.game_slug != 'ludo'
                and not room.game_state
                and room.player_one_id is not None
                and room.player_two_id is not None
                and len(connected_ids) == 2
            ):
                if engine is not None:
                    try:
                        room.game_state = engine.initial_state(
                            [str(room.player_one_id), str(room.player_two_id)]
                        )
                        room.status = Room.Status.ACTIVE
                        started_now = True
                    except NotImplementedError:
                        pass

            room.expires_at = now + timedelta(seconds=get_room_ttl_seconds())
            room.save(
                update_fields=[
                    'game_state',
                    'status',
                    'last_activity_at',
                    'expires_at',
                ]
            )
            return (room, room.to_dict(), started_now, connected_ids), None

    @database_sync_to_async
    def _process_game_start(self, content: dict) -> tuple[dict | None, dict | None]:
        if self.room is None or self.player is None:
            return None, {'type': 'error', 'error': 'unauthorized'}
        with transaction.atomic():
            room = Room.objects.select_for_update().filter(pk=self.room.pk).first()
            if room is None or room.mark_expired_if_needed():
                return None, {'type': 'error', 'error': 'room_unavailable'}
            if room.game_slug != 'ludo':
                return None, {'type': 'error', 'error': 'unsupported_action'}
            if room.creator_id != self.player.id:
                return None, {'type': 'error', 'error': 'host_only', 'detail': 'Only the host can start this match.'}
            if room.status != Room.Status.WAITING or room.game_state:
                return None, {'type': 'error', 'error': 'already_started'}
            seats = list(room.ludo_seats.order_by('slot').values_list('player_id', flat=True))
            if len(seats) < 2:
                return None, {'type': 'error', 'error': 'not_enough_players', 'detail': 'At least two players must join before starting.'}
            engine = game_registry.get('ludo')
            if engine is None:
                return None, {'type': 'error', 'error': 'unknown_game'}
            configuration = content.get('configuration')
            if not isinstance(configuration, dict):
                configuration = {}
            try:
                room.game_state = engine.initial_state([str(player_id) for player_id in seats], configuration=configuration)
            except (TypeError, ValueError) as exc:
                return None, {'type': 'error', 'error': 'invalid_configuration', 'detail': str(exc)}
            room.status = Room.Status.ACTIVE
            room.last_activity_at = timezone.now()
            room.save(update_fields=['game_state', 'status', 'last_activity_at'])
            room_dict = room.to_dict()
            connected_ids = [str(pid) for pid in RoomPresence.objects.filter(room=room).values_list('player_id', flat=True)]
            return {
                'type': 'game.started',
                'room': room_dict,
                'game_state': room_dict['game_state'],
                'connected_players': connected_ids,
            }, None

    @database_sync_to_async
    def _unregister_presence(self, room_id, player_id, channel_name: str) -> None:
        RoomPresence.objects.filter(
            room_id=room_id,
            player_id=player_id,
            channel_name=channel_name,
        ).delete()

    @database_sync_to_async
    def _process_move(
        self, content: dict
    ) -> tuple[list[dict], dict | None]:
        move_id = content.get('move_id')
        move_id = move_id if isinstance(move_id, str) and len(move_id) <= 128 else None

        if self.room is None or self.player is None:
            return [], {'type': 'error', 'error': 'unauthorized', 'move_id': move_id}

        with transaction.atomic():
            room = (
                Room.objects.select_for_update()
                .filter(pk=self.room.pk)
                .first()
            )
            if room is None or room.mark_expired_if_needed():
                return [], {'type': 'error', 'error': 'room_unavailable', 'move_id': move_id}

            if not room.has_player(self.player.id):
                return [], {'type': 'error', 'error': 'forbidden', 'move_id': move_id}

            if not room.game_state:
                return [], {'type': 'error', 'error': 'game_not_started', 'move_id': move_id}

            if room.game_slug == 'ludo':
                return [], {
                    'type': 'error', 'error': 'completed_turn_required',
                    'detail': 'Ludo actions are submitted as a completed turn.',
                    'move_id': move_id,
                }

            engine = game_registry.get(room.game_slug)
            if engine is None:
                return [], {'type': 'error', 'error': 'unknown_game', 'move_id': move_id}

            try:
                new_state = engine.apply_move(
                    room.game_state, str(self.player.id), content
                )
            except (ValueError, NotImplementedError) as exc:
                return [], {
                    'type': 'error',
                    'error': 'invalid_move',
                    'detail': str(exc),
                    'move_id': move_id,
                }

            now = timezone.now()
            room.game_state = new_state
            room.last_activity_at = now
            if new_state.get('status') == 'completed':
                room.status = Room.Status.COMPLETED
            room.save(update_fields=['game_state', 'status', 'last_activity_at'])
            room_dict = room.to_dict()
            public_state = room_dict.get('game_state')
            if isinstance(public_state, dict):
                new_state = public_state

        events = [
            {
                'type': 'move.accepted',
                'move_id': move_id,
            },
            {
                'type': 'game.updated',
                'move_id': move_id,
                'room': room_dict,
                'game_state': new_state,
            }
        ]
        if new_state.get('status') == 'completed':
            events.append(
                {
                    'type': 'game.completed',
                    'move_id': move_id,
                    'room': room_dict,
                    'game_state': new_state,
                }
            )
        return events, None

    @database_sync_to_async
    def _process_rematch_request(
        self, content: dict
    ) -> tuple[dict | None, dict | None]:
        if self.room is None or self.player is None:
            return None, {'type': 'error', 'error': 'unauthorized'}

        with transaction.atomic():
            room = (
                Room.objects.select_for_update()
                .filter(pk=self.room.pk)
                .first()
            )
            if room is None or room.mark_expired_if_needed():
                return None, {'type': 'error', 'error': 'room_unavailable'}

            if not room.has_player(self.player.id):
                return None, {'type': 'error', 'error': 'forbidden'}

            if not room.game_state or room.game_state.get('status') != 'completed':
                return None, {
                    'type': 'error',
                    'error': 'rematch_not_allowed',
                    'detail': 'Rematch can only be requested after a completed game.',
                }

            current_round = int(room.game_state.get('round', 1))
            if 'round' in content and content['round'] != current_round:
                return None, {
                    'type': 'error',
                    'error': 'stale_round',
                    'detail': 'Rematch request does not match the current round.',
                }

            if (
                room.rematch_requested_by_id is not None
                and room.rematch_requested_by_id != self.player.id
            ):
                requester = room.rematch_requested_by
                return {
                    'type': 'rematch.requested',
                    'requested_by': {
                        'id': str(requester.id),
                        'nickname': requester.nickname,
                    },
                    'round': current_round,
                    'room': room.to_dict(),
                }, None

            room.rematch_requested_by = self.player
            room.last_activity_at = timezone.now()
            room.save(update_fields=['rematch_requested_by', 'last_activity_at'])
            room_dict = room.to_dict()

        return {
            'type': 'rematch.requested',
            'requested_by': {
                'id': str(self.player.id),
                'nickname': self.player.nickname,
            },
            'round': current_round,
            'room': room_dict,
        }, None

    @database_sync_to_async
    def _process_rematch_accept(
        self, content: dict
    ) -> tuple[dict | None, dict | None]:
        if self.room is None or self.player is None:
            return None, {'type': 'error', 'error': 'unauthorized'}

        with transaction.atomic():
            room = (
                Room.objects.select_for_update()
                .filter(pk=self.room.pk)
                .first()
            )
            if room is None or room.mark_expired_if_needed():
                return None, {'type': 'error', 'error': 'room_unavailable'}

            if not room.has_player(self.player.id):
                return None, {'type': 'error', 'error': 'forbidden'}

            if (
                not room.game_state
                or room.game_state.get('status') != 'completed'
                or room.rematch_requested_by_id is None
            ):
                return None, {
                    'type': 'error',
                    'error': 'no_pending_rematch',
                    'detail': 'No rematch request is pending.',
                }

            if room.rematch_requested_by_id == self.player.id:
                return None, {
                    'type': 'error',
                    'error': 'cannot_self_accept',
                    'detail': 'Your opponent must accept your rematch request.',
                }

            current_round = int(room.game_state.get('round', 1))
            if 'round' in content and content['round'] != current_round:
                return None, {
                    'type': 'error',
                    'error': 'stale_round',
                    'detail': 'Rematch acceptance does not match the current round.',
                }

            engine = game_registry.get(room.game_slug)
            if engine is None:
                return None, {'type': 'error', 'error': 'unknown_game'}

            old_state = room.game_state or {}
            old_best_of = int(old_state.get('best_of', 3)) if room.game_slug == 'rock-paper-scissors' else 3
            best_of = content.get('best_of', old_best_of)
            if room.game_slug == 'rock-paper-scissors':
                if best_of not in (3, 5):
                    return None, {
                        'type': 'error',
                        'error': 'invalid_match_format',
                        'detail': 'Best-of format must be 3 or 5.',
                    }
                new_state = engine.initial_state(
                    [str(room.player_one_id), str(room.player_two_id)],
                    round_number=1,
                    best_of=best_of,
                )
            else:
                new_state = engine.initial_state(
                    [str(room.player_one_id), str(room.player_two_id)],
                    round_number=current_round + 1,
                )
            room.game_state = new_state
            room.rematch_requested_by = None
            room.status = Room.Status.ACTIVE
            room.last_activity_at = timezone.now()
            room.save(
                update_fields=[
                    'game_state',
                    'rematch_requested_by',
                    'status',
                    'last_activity_at',
                ]
            )
            room_dict = room.to_dict()
            public_state = room_dict.get('game_state')
            if isinstance(public_state, dict):
                new_state = public_state

        return {
            'type': 'rematch.accepted',
            'room': room_dict,
            'game_state': new_state,
        }, None

    @database_sync_to_async
    def _process_rematch_decline(
        self, content: dict
    ) -> tuple[dict | None, dict | None]:
        if self.room is None or self.player is None:
            return None, {'type': 'error', 'error': 'unauthorized'}

        with transaction.atomic():
            room = (
                Room.objects.select_for_update()
                .filter(pk=self.room.pk)
                .first()
            )
            if room is None or room.mark_expired_if_needed():
                return None, {'type': 'error', 'error': 'room_unavailable'}

            if not room.has_player(self.player.id):
                return None, {'type': 'error', 'error': 'forbidden'}

            if room.rematch_requested_by_id is None:
                return None, {
                    'type': 'error',
                    'error': 'no_pending_rematch',
                    'detail': 'No rematch request is pending.',
                }

            if room.rematch_requested_by_id == self.player.id:
                return None, {
                    'type': 'error',
                    'error': 'cannot_self_decline',
                    'detail': 'Only the invited opponent can decline.',
                }

            current_round = int(room.game_state.get('round', 1))
            if 'round' in content and content['round'] != current_round:
                return None, {
                    'type': 'error',
                    'error': 'stale_round',
                    'detail': 'Rematch decline does not match the current round.',
                }

            room.rematch_requested_by = None
            room.last_activity_at = timezone.now()
            room.save(update_fields=['rematch_requested_by', 'last_activity_at'])
            room_dict = room.to_dict()

        return {
            'type': 'rematch.declined',
            'declined_by': {
                'id': str(self.player.id),
                'nickname': self.player.nickname,
            },
            'round': current_round,
            'room': room_dict,
        }, None
