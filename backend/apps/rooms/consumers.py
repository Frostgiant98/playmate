from channels.generic.websocket import AsyncJsonWebsocketConsumer


class RoomConsumer(AsyncJsonWebsocketConsumer):
    """WebSocket consumer skeleton for 2-player game rooms."""

    async def connect(self):
        self.invite_code = self.scope['url_route']['kwargs']['invite_code']
        self.room_group_name = f'room_{self.invite_code}'

        await self.channel_layer.group_add(self.room_group_name, self.channel_name)
        await self.accept()

    async def disconnect(self, close_code):
        await self.channel_layer.group_discard(self.room_group_name, self.channel_name)

    async def receive_json(self, content, **kwargs):
        # Foundation ping/pong handler; game-specific messages will route through the game registry.
        if content.get('type') == 'ping':
            await self.send_json({'type': 'pong'})
