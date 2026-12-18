import json

from django.test import TestCase

from .models import GuestPlayer, hash_guest_token


class GuestIdentityTests(TestCase):
    def test_create_guest_with_default_nickname_and_hashed_token(self):
        response = self.client.post(
            '/api/players/guest/',
            data=json.dumps({}),
            content_type='application/json',
        )
        self.assertEqual(response.status_code, 201)
        data = response.json()

        raw_token = data['token']
        self.assertTrue(len(raw_token) >= 32)
        self.assertTrue(data['player']['nickname'])

        guest = GuestPlayer.objects.get(id=data['player']['id'])
        self.assertEqual(guest.token_hash, hash_guest_token(raw_token))
        self.assertNotEqual(guest.token_hash, raw_token)

    def test_create_guest_with_custom_nickname(self):
        response = self.client.post(
            '/api/players/guest/',
            data=json.dumps({'nickname': '  Ada   Lovelace  '}),
            content_type='application/json',
        )
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()['player']['nickname'], 'Ada Lovelace')

    def test_retrieve_guest_with_valid_token(self):
        create_res = self.client.post(
            '/api/players/guest/',
            data=json.dumps({'nickname': 'PlayerOne'}),
            content_type='application/json',
        )
        token = create_res.json()['token']
        player_id = create_res.json()['player']['id']

        retrieve_res = self.client.post(
            '/api/players/guest/',
            data=json.dumps({}),
            content_type='application/json',
            HTTP_AUTHORIZATION=f'Bearer {token}',
        )
        self.assertEqual(retrieve_res.status_code, 200)
        self.assertEqual(retrieve_res.json()['player']['id'], player_id)
        self.assertNotIn('token', retrieve_res.json())

    def test_invalid_guest_token_rejected(self):
        response = self.client.post(
            '/api/players/guest/',
            data=json.dumps({}),
            content_type='application/json',
            HTTP_AUTHORIZATION='Bearer not-a-real-token',
        )
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.json()['error'], 'invalid_token')
