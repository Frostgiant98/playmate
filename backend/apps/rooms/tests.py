from datetime import timedelta
import json

from channels.routing import URLRouter
from channels.testing import WebsocketCommunicator
from django.test import TestCase, TransactionTestCase, override_settings
from django.utils import timezone

from apps.games.registry import registry as game_registry
from apps.rooms.models import Room
from apps.rooms.routing import websocket_urlpatterns


def _create_guest(client, nickname: str | None = None) -> tuple[str, str]:
    payload = {'nickname': nickname} if nickname else {}
    res = client.post(
        '/api/players/guest/',
        data=json.dumps(payload),
        content_type='application/json',
    )
    data = res.json()
    return data['token'], data['player']['id']


class RoomApiTests(TestCase):
    def test_room_creation_requires_valid_guest_token(self):
        res = self.client.post(
            '/api/rooms/',
            data=json.dumps({'game': 'tic-tac-toe'}),
            content_type='application/json',
        )
        self.assertEqual(res.status_code, 401)

    def test_room_creation_and_retrieval(self):
        token, player_id = _create_guest(self.client, 'Creator')
        res = self.client.post(
            '/api/rooms/',
            data=json.dumps({'game': 'tic-tac-toe'}),
            content_type='application/json',
            HTTP_AUTHORIZATION=f'Bearer {token}',
        )
        self.assertEqual(res.status_code, 201)
        room = res.json()['room']
        self.assertEqual(room['game'], 'tic-tac-toe')
        self.assertEqual(room['status'], 'waiting')
        self.assertEqual(room['player_count'], 1)
        self.assertEqual(room['players'][0]['id'], player_id)
        self.assertGreaterEqual(len(room['invite_code']), 12)

        detail_res = self.client.get(f"/api/rooms/{room['invite_code']}/")
        self.assertEqual(detail_res.status_code, 200)
        self.assertEqual(detail_res.json()['room']['invite_code'], room['invite_code'])

    def test_second_player_joins_and_third_player_rejected(self):
        token1, p1_id = _create_guest(self.client, 'Alice')
        token2, p2_id = _create_guest(self.client, 'Bob')
        token3, _ = _create_guest(self.client, 'Charlie')

        create_res = self.client.post(
            '/api/rooms/',
            data=json.dumps({'game': 'connect-four'}),
            content_type='application/json',
            HTTP_AUTHORIZATION=f'Bearer {token1}',
        )
        invite_code = create_res.json()['room']['invite_code']

        # Duplicate join by creator does not occupy slot 2
        dup_res = self.client.post(
            f'/api/rooms/{invite_code}/join/',
            HTTP_AUTHORIZATION=f'Bearer {token1}',
        )
        self.assertEqual(dup_res.status_code, 200)
        self.assertEqual(dup_res.json()['room']['player_count'], 1)
        self.assertEqual(dup_res.json()['room']['status'], 'waiting')

        # Second player joins
        join_res = self.client.post(
            f'/api/rooms/{invite_code}/join/',
            HTTP_AUTHORIZATION=f'Bearer {token2}',
        )
        self.assertEqual(join_res.status_code, 200)
        room = join_res.json()['room']
        self.assertEqual(room['status'], 'active')
        self.assertEqual(room['player_count'], 2)
        self.assertEqual([p['id'] for p in room['players']], [p1_id, p2_id])

        # Third player is rejected
        third_res = self.client.post(
            f'/api/rooms/{invite_code}/join/',
            HTTP_AUTHORIZATION=f'Bearer {token3}',
        )
        self.assertEqual(third_res.status_code, 409)
        self.assertEqual(third_res.json()['error'], 'room_full')

    def test_invalid_invite_code_returns_404(self):
        token, _ = _create_guest(self.client, 'Alice')
        get_res = self.client.get('/api/rooms/nonexistent-code/')
        self.assertEqual(get_res.status_code, 404)

        join_res = self.client.post(
            '/api/rooms/nonexistent-code/join/',
            HTTP_AUTHORIZATION=f'Bearer {token}',
        )
        self.assertEqual(join_res.status_code, 404)

    def test_expired_room_returns_410(self):
        token1, _ = _create_guest(self.client, 'Alice')
        token2, _ = _create_guest(self.client, 'Bob')
        create_res = self.client.post(
            '/api/rooms/',
            data=json.dumps({'game': 'rock-paper-scissors'}),
            content_type='application/json',
            HTTP_AUTHORIZATION=f'Bearer {token1}',
        )
        invite_code = create_res.json()['room']['invite_code']

        Room.objects.filter(invite_code=invite_code).update(
            expires_at=timezone.now() - timedelta(minutes=1)
        )

        get_res = self.client.get(f'/api/rooms/{invite_code}/')
        self.assertEqual(get_res.status_code, 410)
        self.assertEqual(get_res.json()['error'], 'room_expired')

        join_res = self.client.post(
            f'/api/rooms/{invite_code}/join/',
            HTTP_AUTHORIZATION=f'Bearer {token2}',
        )
        self.assertEqual(join_res.status_code, 410)
        self.assertEqual(join_res.json()['error'], 'room_expired')

    def test_completed_room_allows_existing_member_to_reopen(self):
        token1, p1_id = _create_guest(self.client, 'Alice')
        token2, p2_id = _create_guest(self.client, 'Bob')
        create_res = self.client.post(
            '/api/rooms/',
            data=json.dumps({'game': 'tic-tac-toe'}),
            content_type='application/json',
            HTTP_AUTHORIZATION=f'Bearer {token1}',
        )
        invite_code = create_res.json()['room']['invite_code']

        self.client.post(
            f'/api/rooms/{invite_code}/join/',
            HTTP_AUTHORIZATION=f'Bearer {token2}',
        )
        room = Room.objects.get(invite_code=invite_code)
        room.status = Room.Status.COMPLETED
        room.save(update_fields=['status'])

        reopen_res = self.client.post(
            f'/api/rooms/{invite_code}/join/',
            HTTP_AUTHORIZATION=f'Bearer {token1}',
        )
        self.assertEqual(reopen_res.status_code, 200)
        reopened = reopen_res.json()['room']
        self.assertEqual(reopened['status'], 'completed')
        self.assertEqual(
            [player['id'] for player in reopened['players']],
            [p1_id, p2_id],
        )

    def test_rps_public_room_state_hides_unrevealed_choices(self):
        token1, p1_id = _create_guest(self.client, 'Rock')
        token2, p2_id = _create_guest(self.client, 'Paper')
        create_res = self.client.post(
            '/api/rooms/',
            data=json.dumps({'game': 'rock-paper-scissors'}),
            content_type='application/json',
            HTTP_AUTHORIZATION=f'Bearer {token1}',
        )
        invite_code = create_res.json()['room']['invite_code']
        self.client.post(
            f'/api/rooms/{invite_code}/join/',
            HTTP_AUTHORIZATION=f'Bearer {token2}',
        )
        room = Room.objects.get(invite_code=invite_code)

        engine = game_registry.get(room.game_slug)
        state = engine.initial_state([p1_id, p2_id], best_of=3)
        state = engine.apply_move(state, p1_id, {'choice': 'rock'})
        room.game_state = state
        room.save(update_fields=['game_state'])

        detail = self.client.get(f'/api/rooms/{invite_code}/')
        public_state = detail.json()['room']['game_state']
        self.assertEqual(public_state['submitted'], [p1_id])
        self.assertEqual(public_state['revealed_choices'], {})
        self.assertNotIn('choices', public_state)


@override_settings(
    CHANNEL_LAYERS={'default': {'BACKEND': 'channels.layers.InMemoryChannelLayer'}}
)
class RoomWebSocketTests(TransactionTestCase):
    async def asyncTearDown(self):
        from asgiref.sync import sync_to_async
        from django.db import connections

        await sync_to_async(connections.close_all)()
        await super().asyncTearDown()

    async def test_unauthorized_websocket_connections_rejected(self):
        token1, _ = await self._async_create_guest('Alice')
        token_outsider, _ = await self._async_create_guest('Outsider')

        create_res = await self._async_post(
            '/api/rooms/', {'game': 'tic-tac-toe'}, token=token1
        )
        invite_code = create_res.json()['room']['invite_code']
        app = URLRouter(websocket_urlpatterns)

        # Missing token
        comm_no_auth = WebsocketCommunicator(app, f'/ws/rooms/{invite_code}/')
        connected, code = await comm_no_auth.connect(timeout=10)
        self.assertFalse(connected)
        self.assertEqual(code, 4401)

        # Invalid token
        comm_bad_auth = WebsocketCommunicator(
            app, f'/ws/rooms/{invite_code}/?token=bogus'
        )
        connected, code = await comm_bad_auth.connect(timeout=10)
        self.assertFalse(connected)
        self.assertEqual(code, 4401)

        # Valid guest not in room
        comm_outsider = WebsocketCommunicator(
            app, f'/ws/rooms/{invite_code}/?token={token_outsider}'
        )
        connected, code = await comm_outsider.connect(timeout=10)
        self.assertFalse(connected)
        self.assertEqual(code, 4403)

    async def test_two_player_connect_ping_and_disconnect_notifications(self):
        token1, p1_id = await self._async_create_guest('Alice')
        token2, p2_id = await self._async_create_guest('Bob')

        create_res = await self._async_post(
            '/api/rooms/', {'game': 'tic-tac-toe'}, token=token1
        )
        invite_code = create_res.json()['room']['invite_code']
        await self._async_post(f'/api/rooms/{invite_code}/join/', {}, token=token2)

        app = URLRouter(websocket_urlpatterns)
        comm1 = WebsocketCommunicator(app, f'/ws/rooms/{invite_code}/?token={token1}')
        connected1, _ = await comm1.connect(timeout=25)
        self.assertTrue(connected1)

        comm2 = WebsocketCommunicator(app, f'/ws/rooms/{invite_code}/?token={token2}')
        connected2, _ = await comm2.connect(timeout=25)
        self.assertTrue(connected2)

        # Player 1 is notified when Player 2 connects and game starts
        msg = await comm1.receive_json_from(timeout=10)
        self.assertEqual(msg['type'], 'player.connected')
        self.assertEqual(msg['player']['id'], p2_id)

        started1 = await comm1.receive_json_from(timeout=10)
        started2 = await comm2.receive_json_from(timeout=10)
        self.assertEqual(started1['type'], 'game.started')
        self.assertEqual(started2['type'], 'game.started')
        self.assertEqual(started1['game_state']['marks'], {p1_id: 'X', p2_id: 'O'})

        # Ping/pong works
        await comm1.send_json_to({'type': 'ping'})
        pong = await comm1.receive_json_from(timeout=10)
        self.assertEqual(pong, {'type': 'pong'})

        # Arbitrary client messages are not broadcast to the other player
        await comm1.send_json_to({'type': 'chat', 'text': 'hello'})
        err = await comm1.receive_json_from(timeout=10)
        self.assertEqual(err['type'], 'error')
        self.assertTrue(await comm2.receive_nothing())

        # Player 2 disconnects -> Player 1 receives notification
        await comm2.disconnect(timeout=10)
        disc_msg = await comm1.receive_json_from(timeout=10)
        self.assertEqual(disc_msg['type'], 'player.disconnected')
        self.assertEqual(disc_msg['player']['id'], p2_id)
        self.assertNotEqual(disc_msg['player']['id'], p1_id)

        await comm1.disconnect(timeout=10)

    async def test_tic_tac_toe_moves_rematch_and_reconnection(self):
        token1, p1_id = await self._async_create_guest('Alice')
        token2, p2_id = await self._async_create_guest('Bob')

        create_res = await self._async_post(
            '/api/rooms/', {'game': 'tic-tac-toe'}, token=token1
        )
        invite_code = create_res.json()['room']['invite_code']
        await self._async_post(f'/api/rooms/{invite_code}/join/', {}, token=token2)

        app = URLRouter(websocket_urlpatterns)
        comm1 = WebsocketCommunicator(app, f'/ws/rooms/{invite_code}/?token={token1}')
        comm2 = WebsocketCommunicator(app, f'/ws/rooms/{invite_code}/?token={token2}')
        await comm1.connect(timeout=20)
        await comm2.connect(timeout=20)

        await comm1.receive_json_from(timeout=10)  # player.connected
        await comm1.receive_json_from(timeout=10)  # game.started
        await comm2.receive_json_from(timeout=10)  # game.started

        # Out-of-turn move rejected
        await comm2.send_json_to({'type': 'game.move', 'cell': 0})
        err = await comm2.receive_json_from(timeout=10)
        self.assertEqual(err['type'], 'error')
        self.assertEqual(err['error'], 'invalid_move')

        # Play P1(0), P2(3), P1(1), P2(4)
        for comm, cell in ((comm1, 0), (comm2, 3), (comm1, 1), (comm2, 4)):
            await comm.send_json_to({'type': 'game.move', 'cell': cell})
            ack1 = await comm1.receive_json_from(timeout=10)
            if ack1['type'] == 'move.accepted':
                ack1 = await comm1.receive_json_from(timeout=10)
            ack2 = await comm2.receive_json_from(timeout=10)
            if ack2['type'] == 'move.accepted':
                ack2 = await comm2.receive_json_from(timeout=10)
            u1 = ack1
            u2 = ack2
            self.assertEqual(u1['type'], 'game.updated')
            self.assertEqual(u2['game_state']['board'][cell], u1['game_state']['board'][cell])

        # P2 disconnects and reconnects mid-game -> state restored
        await comm2.disconnect(timeout=10)
        disc = await comm1.receive_json_from(timeout=10)
        self.assertEqual(disc['type'], 'player.disconnected')

        comm2_re = WebsocketCommunicator(app, f'/ws/rooms/{invite_code}/?token={token2}')
        ok, _ = await comm2_re.connect(timeout=20)
        self.assertTrue(ok)
        conn_notice = await comm1.receive_json_from(timeout=10)
        self.assertEqual(conn_notice['type'], 'player.connected')
        restored = await comm2_re.receive_json_from(timeout=10)
        self.assertEqual(restored['type'], 'game.state')
        self.assertEqual(restored['game_state']['move_count'], 4)

        # Winning move by P1 at cell 2
        await comm1.send_json_to({'type': 'game.move', 'cell': 2})
        u1 = await comm1.receive_json_from(timeout=10)
        if u1['type'] == 'move.accepted':
            u1 = await comm1.receive_json_from(timeout=10)
        u2 = await comm2_re.receive_json_from(timeout=10)
        if u2['type'] == 'move.accepted':
            u2 = await comm2_re.receive_json_from(timeout=10)
        comp1 = await comm1.receive_json_from(timeout=10)
        comp2 = await comm2_re.receive_json_from(timeout=10)
        self.assertEqual(comp1['type'], 'game.completed')
        self.assertEqual(comp2['game_state']['winner'], p1_id)

        # Rematch flow: P1 requests, P1 cannot self-accept, P2 declines, P1 requests, P2 accepts
        await comm1.send_json_to({'type': 'rematch.requested', 'round': 1})
        req1 = await comm1.receive_json_from(timeout=10)
        req2 = await comm2_re.receive_json_from(timeout=10)
        self.assertEqual(req1['type'], 'rematch.requested')
        self.assertEqual(req2['requested_by']['id'], p1_id)

        await comm1.send_json_to({'type': 'rematch.accepted', 'round': 1})
        self_err = await comm1.receive_json_from(timeout=10)
        self.assertEqual(self_err['error'], 'cannot_self_accept')

        await comm2_re.send_json_to({'type': 'rematch.declined', 'round': 1})
        dec1 = await comm1.receive_json_from(timeout=10)
        dec2 = await comm2_re.receive_json_from(timeout=10)
        self.assertEqual(dec1['type'], 'rematch.declined')
        self.assertEqual(dec2['declined_by']['id'], p2_id)

        await comm1.send_json_to({'type': 'rematch.requested', 'round': 1})
        await comm1.receive_json_from(timeout=10)
        await comm2_re.receive_json_from(timeout=10)

        await comm2_re.send_json_to({'type': 'rematch.accepted', 'round': 1})
        acc1 = await comm1.receive_json_from(timeout=10)
        acc2 = await comm2_re.receive_json_from(timeout=10)
        self.assertEqual(acc1['type'], 'rematch.accepted')
        self.assertEqual(acc2['game_state']['round'], 2)
        self.assertEqual(acc2['game_state']['board'], [None] * 9)

        # Stale move from round 1 rejected in round 2
        await comm1.send_json_to({'type': 'game.move', 'cell': 0, 'round': 1})
        stale_err = await comm1.receive_json_from(timeout=10)
        self.assertEqual(stale_err['error'], 'invalid_move')

        await comm1.disconnect(timeout=10)
        await comm2_re.disconnect(timeout=10)

    async def _async_create_guest(self, nickname: str) -> tuple[str, str]:
        res = await self._async_post('/api/players/guest/', {'nickname': nickname})
        data = res.json()
        return data['token'], data['player']['id']

    async def _async_post(self, path: str, body: dict, token: str | None = None):
        from asgiref.sync import sync_to_async

        def _do():
            kwargs = {
                'data': json.dumps(body),
                'content_type': 'application/json',
            }
            if token:
                kwargs['HTTP_AUTHORIZATION'] = f'Bearer {token}'
            return self.client.post(path, **kwargs)

        return await sync_to_async(_do)()
