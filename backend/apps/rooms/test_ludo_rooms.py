import json

from channels.routing import URLRouter
from channels.testing import WebsocketCommunicator
from django.test import TestCase, TransactionTestCase, override_settings

from apps.rooms.models import Room
from apps.rooms.routing import websocket_urlpatterns


def create_guest(client, nickname):
    response = client.post('/api/players/guest/', data=json.dumps({'nickname': nickname}), content_type='application/json')
    return response.json()['token'], response.json()['player']['id']


class LudoWaitingRoomTests(TestCase):
    def test_four_positions_two_to_four_players_and_no_late_join(self):
        guests = [create_guest(self.client, f'Player {index}') for index in range(5)]
        token, host_id = guests[0]
        response = self.client.post('/api/rooms/', data=json.dumps({'game': 'ludo'}), content_type='application/json', HTTP_AUTHORIZATION=f'Bearer {token}')
        room = response.json()['room']
        self.assertEqual(room['game'], 'ludo')
        self.assertEqual(room['players'][0]['id'], host_id)
        self.assertEqual(room['players'][0]['slot'], 1)
        self.assertEqual(room['max_players'], 4)
        code = room['invite_code']
        for index in range(1, 4):
            token, _ = guests[index]
            joined = self.client.post(f'/api/rooms/{code}/join/', HTTP_AUTHORIZATION=f'Bearer {token}')
            self.assertEqual(joined.status_code, 200)
            self.assertEqual(joined.json()['room']['status'], Room.Status.WAITING)
        detail = self.client.get(f'/api/rooms/{code}/').json()['room']
        self.assertEqual([player['slot'] for player in detail['players']], [1, 2, 3, 4])
        fifth_token, _ = guests[4]
        full = self.client.post(f'/api/rooms/{code}/join/', HTTP_AUTHORIZATION=f'Bearer {fifth_token}')
        self.assertEqual(full.status_code, 409)


@override_settings(CHANNEL_LAYERS={'default': {'BACKEND': 'channels.layers.InMemoryChannelLayer'}})
class LudoStartWebSocketTests(TransactionTestCase):
    async def asyncTearDown(self):
        from asgiref.sync import sync_to_async
        from django.db import connections
        await sync_to_async(connections.close_all)()
        await super().asyncTearDown()

    async def async_guest(self, nickname):
        response = await self.async_post('/api/players/guest/', {'nickname': nickname})
        payload = response.json()
        return payload['token'], payload['player']['id']

    async def async_post(self, path, body, token=None):
        from asgiref.sync import sync_to_async
        def do_post():
            kwargs = {'data': json.dumps(body), 'content_type': 'application/json'}
            if token:
                kwargs['HTTP_AUTHORIZATION'] = f'Bearer {token}'
            return self.client.post(path, **kwargs)
        return await sync_to_async(do_post)()

    async def test_host_starts_two_player_diagonal_double_dice_match(self):
        token1, p1 = await self.async_guest('Host')
        token2, p2 = await self.async_guest('Guest')
        created = await self.async_post('/api/rooms/', {'game': 'ludo'}, token1)
        code = created.json()['room']['invite_code']
        app = URLRouter(websocket_urlpatterns)
        host = WebsocketCommunicator(app, f'/ws/rooms/{code}/?token={token1}')
        self.assertTrue((await host.connect())[0])
        await host.send_json_to({'type': 'game.start', 'configuration': {}})
        not_enough = await host.receive_json_from(timeout=5)
        self.assertEqual(not_enough['error'], 'not_enough_players')
        joined = await self.async_post(f'/api/rooms/{code}/join/', {}, token2)
        self.assertEqual(joined.json()['room']['player_count'], 2)
        self.assertEqual(joined.json()['room']['status'], 'waiting')
        guest = WebsocketCommunicator(app, f'/ws/rooms/{code}/?token={token2}')
        self.assertTrue((await guest.connect())[0])
        connected = await host.receive_json_from(timeout=5)
        self.assertEqual(connected['type'], 'player.connected')
        await guest.send_json_to({'type': 'game.start', 'configuration': {}})
        not_host = await guest.receive_json_from(timeout=5)
        self.assertEqual(not_host['error'], 'host_only')
        await host.send_json_to({'type': 'game.start', 'configuration': {'two_player_mode': 'diagonal', 'host_colour': 'red', 'dice_mode': 'double'}})
        host_started = await host.receive_json_from(timeout=5)
        guest_started = await guest.receive_json_from(timeout=5)
        self.assertEqual(host_started['type'], 'game.started')
        self.assertEqual(guest_started['type'], 'game.started')
        state = host_started['game_state']
        self.assertEqual(state['player_colours'][p1], ['red', 'yellow'])
        self.assertEqual(state['player_colours'][p2], ['green', 'blue'])
        self.assertEqual(state['configuration']['dice_mode'], 'double')
        await host.disconnect()
        await guest.disconnect()
