import json

from django.http import JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_POST

from .auth import authenticate_guest_token, extract_guest_token_from_request
from .models import (
    GuestPlayer,
    generate_default_nickname,
    generate_guest_token,
    hash_guest_token,
    sanitize_nickname,
)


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
def guest_identity(request):
    """Create a new guest identity or retrieve an existing one by token."""
    payload, error_response = _parse_json_body(request)
    if error_response is not None:
        return error_response

    raw_token = extract_guest_token_from_request(request)
    if not raw_token and isinstance(payload.get('token'), str):
        raw_token = payload['token'].strip() or None

    nickname = sanitize_nickname(payload.get('nickname'))

    if raw_token:
        player = authenticate_guest_token(raw_token)
        if player is None:
            return JsonResponse(
                {
                    'error': 'invalid_token',
                    'detail': 'The provided guest token is invalid.',
                },
                status=401,
            )

        if nickname and nickname != player.nickname:
            player.nickname = nickname
            player.save(update_fields=['nickname', 'last_seen_at'])

        return JsonResponse({'player': player.to_dict()}, status=200)

    new_token = generate_guest_token()
    player = GuestPlayer.objects.create(
        token_hash=hash_guest_token(new_token),
        nickname=nickname or generate_default_nickname(),
    )
    return JsonResponse(
        {
            'token': new_token,
            'player': player.to_dict(),
        },
        status=201,
    )
