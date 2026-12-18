from datetime import timedelta
import json

from channels.routing import URLRouter
from channels.testing import WebsocketCommunicator
from django.test import TestCase, TransactionTestCase, override_settings
from django.utils import timezone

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
        connected1, _ = await comm1.connect(timeout=10)
        self.assertTrue(connected1)

        comm2 = WebsocketCommunicator(app, f'/ws/rooms/{invite_code}/?token={token2}')
        connected2, _ = await comm2.connect(timeout=10)
        self.assertTrue(connected2)

        # Player 1 is notified when Player 2 connects
        msg = await comm1.receive_json_from(timeout=10)
        self.assertEqual(msg['type'], 'player.connected')
        self.assertEqual(msg['player']['id'], p2_id)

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
