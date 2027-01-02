from datetime import timedelta
import json

from django.db import transaction
from django.http import JsonResponse
from django.utils import timezone
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_GET, require_POST

from apps.games.registry import registry as game_registry
from apps.players.auth import require_guest_player

from .models import Room, RoomSeat, generate_invite_code, get_room_ttl_seconds


def _parse_json_body(request) -> tuple[dict | None, JsonResponse | None]:
    if not request.body:
        return {}, None
    try:
        data = json.loads(request.body.decode('utf-8'))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return None, JsonResponse(
            {'error': 'invalid_json', 'detail': 'Request body must be valid JSON.'},
            status=400,
        )
    if not isinstance(data, dict):
        return None, JsonResponse(
            {'error': 'invalid_payload', 'detail': 'JSON body must be an object.'},
            status=400,
        )
    return data, None


@csrf_exempt
@require_POST
def create_room(request):
    """Create a new two-player game room for an authenticated guest."""
    player, auth_error = require_guest_player(request)
    if auth_error is not None:
        return auth_error

    payload, body_error = _parse_json_body(request)
    if body_error is not None:
        return body_error

    raw_game = payload.get('game') or payload.get('game_slug')
    if not isinstance(raw_game, str) or not raw_game.strip():
        return JsonResponse(
            {'error': 'missing_game', 'detail': 'A valid game slug is required.'},
            status=400,
        )

    game_slug = raw_game.strip()
    if game_registry.get(game_slug) is None:
        return JsonResponse(
            {'error': 'unknown_game', 'detail': f'Unknown game "{game_slug}".'},
            status=400,
        )

    now = timezone.now()
    invite_code = generate_invite_code()
    while Room.objects.filter(invite_code=invite_code).exists():
        invite_code = generate_invite_code()

    with transaction.atomic():
        room = Room.objects.create(
            invite_code=invite_code,
            game_slug=game_slug,
            creator=player,
            player_one=player,
            status=Room.Status.WAITING,
            last_activity_at=now,
            expires_at=now + timedelta(seconds=get_room_ttl_seconds()),
        )
        if game_slug == 'ludo':
            RoomSeat.objects.create(room=room, player=player, slot=1)
        room_data = room.to_dict()
    return JsonResponse({'room': room_data}, status=201)


@require_GET
def room_detail(request, invite_code: str):
    """Retrieve public metadata for an existing, non-expired room."""
    room = (
        Room.objects.select_related('player_one', 'player_two')
        .filter(invite_code=invite_code)
        .first()
    )
    if room is None:
        return JsonResponse(
            {'error': 'room_not_found', 'detail': 'Game room not found.'},
            status=404,
        )

    if room.mark_expired_if_needed():
        return JsonResponse(
            {'error': 'room_expired', 'detail': 'This room invitation has expired.'},
            status=410,
        )

    return JsonResponse({'room': room.to_dict()}, status=200)


@csrf_exempt
@require_POST
def join_room(request, invite_code: str):
    """Join an available room slot as an authenticated guest."""
    player, auth_error = require_guest_player(request)
    if auth_error is not None:
        return auth_error

    with transaction.atomic():
        room = (
            Room.objects.select_for_update()
            .filter(invite_code=invite_code)
            .first()
        )
        if room is None:
            return JsonResponse(
                {'error': 'room_not_found', 'detail': 'Game room not found.'},
                status=404,
            )

        if room.mark_expired_if_needed():
            return JsonResponse(
                {'error': 'room_expired', 'detail': 'This room invitation has expired.'},
                status=410,
            )

        now = timezone.now()
        if room.has_player(player.id):
            room.last_activity_at = now
            room.save(update_fields=['last_activity_at'])
            return JsonResponse({'room': room.to_dict()}, status=200)

        if room.status == Room.Status.COMPLETED:
            return JsonResponse(
                {'error': 'room_completed', 'detail': 'This game room has already ended.'},
                status=409,
            )

        if room.game_slug == 'ludo' and room.status != Room.Status.WAITING:
            return JsonResponse(
                {'error': 'room_started', 'detail': 'This Ludo match has already started.'},
                status=409,
            )

        if room.game_slug == 'ludo':
            seats = list(room.ludo_seats.order_by('slot').values_list('slot', flat=True))
            if len(seats) >= 4:
                return JsonResponse(
                    {'error': 'room_full', 'detail': 'All four Ludo positions are occupied.'},
                    status=409,
                )
            slot = next(index for index in range(1, 5) if index not in seats)
            RoomSeat.objects.create(room=room, player=player, slot=slot)
            fields = []
            if room.player_two_id is None:
                room.player_two = player
                fields.append('player_two')
            # Ludo remains in the waiting room until its host starts it.
            room.status = Room.Status.WAITING
            fields.append('status')
        else:
            if room.player_two_id is not None:
                return JsonResponse(
                    {'error': 'room_full', 'detail': 'This room already has two players.'},
                    status=409,
                )
            room.player_two = player
            room.status = Room.Status.ACTIVE
            fields = ['player_two', 'status']
        room.last_activity_at = now
        room.expires_at = now + timedelta(seconds=get_room_ttl_seconds())
        fields.extend(['last_activity_at', 'expires_at'])
        room.save(update_fields=fields)

    return JsonResponse({'room': room.to_dict()}, status=200)
