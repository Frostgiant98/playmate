from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncJsonWebsocketConsumer
from django.db import transaction
from django.utils import timezone

from apps.players.auth import authenticate_guest_token, extract_guest_token_from_scope
from apps.players.models import GuestPlayer

from .models import Room, RoomPresence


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

        room, error_code = await self._authorize_and_register(
            self.invite_code, player, self.channel_name
        )
        if error_code is not None:
            await self.close(code=error_code)
            return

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

        if content.get('type') == 'ping':
            await self.send_json({'type': 'pong'})
            return

        await self.send_json({'type': 'error', 'error': 'unsupported_message'})

    async def room_event(self, event):
        if event.get('sender_channel') == self.channel_name:
            return
        await self.send_json(event['payload'])

    @database_sync_to_async
    def _authenticate(self, raw_token: str | None) -> GuestPlayer | None:
        return authenticate_guest_token(raw_token)

    @database_sync_to_async
    def _authorize_and_register(
        self, invite_code: str, player: GuestPlayer, channel_name: str
    ) -> tuple[Room | None, int | None]:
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
            if other_connected >= 2:
                return None, 4409

            RoomPresence.objects.update_or_create(
                room=room,
                player=player,
                defaults={'channel_name': channel_name},
            )
            room.last_activity_at = timezone.now()
            room.save(update_fields=['last_activity_at'])
            return room, None

    @database_sync_to_async
    def _unregister_presence(self, room_id, player_id, channel_name: str) -> None:
        RoomPresence.objects.filter(
            room_id=room_id,
            player_id=player_id,
            channel_name=channel_name,
        ).delete()
