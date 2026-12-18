from urllib.parse import parse_qs

from django.http import HttpRequest, JsonResponse
from django.utils import timezone

from .models import GuestPlayer, hash_guest_token


def extract_guest_token_from_request(request: HttpRequest) -> str | None:
    """Extract a guest token from Authorization Bearer or X-Guest-Token headers."""
    auth_header = request.headers.get('Authorization', '').strip()
    if auth_header.lower().startswith('bearer '):
        token = auth_header[7:].strip()
        if token:
            return token

    header_token = request.headers.get('X-Guest-Token', '').strip()
    return header_token or None


def extract_guest_token_from_scope(scope: dict) -> str | None:
    """Extract a guest token from ASGI WebSocket headers or query string."""
    headers = {
        key.decode('latin-1').lower(): value.decode('latin-1')
        for key, value in scope.get('headers', [])
    }

    auth_header = headers.get('authorization', '').strip()
    if auth_header.lower().startswith('bearer '):
        token = auth_header[7:].strip()
        if token:
            return token

    header_token = headers.get('x-guest-token', '').strip()
    if header_token:
        return header_token

    query_string = scope.get('query_string', b'').decode('utf-8', errors='ignore')
    query_params = parse_qs(query_string)
    tokens = query_params.get('token')
    if tokens and tokens[0].strip():
        return tokens[0].strip()

    return None


def authenticate_guest_token(raw_token: str | None) -> GuestPlayer | None:
    """Validate a raw guest token against stored SHA-256 hashes."""
    if not raw_token or len(raw_token) > 512:
        return None

    token_hash = hash_guest_token(raw_token)
    player = GuestPlayer.objects.filter(token_hash=token_hash).first()
    if player is None:
        return None

    GuestPlayer.objects.filter(pk=player.pk).update(last_seen_at=timezone.now())
    return player


def require_guest_player(
    request: HttpRequest,
) -> tuple[GuestPlayer | None, JsonResponse | None]:
    """Authenticate an HTTP request and return (player, error_response)."""
    raw_token = extract_guest_token_from_request(request)
    if not raw_token:
        return None, JsonResponse(
            {
                'error': 'authentication_required',
                'detail': 'A valid guest token is required.',
            },
            status=401,
        )

    player = authenticate_guest_token(raw_token)
    if player is None:
        return None, JsonResponse(
            {
                'error': 'invalid_token',
                'detail': 'The provided guest token is invalid.',
            },
            status=401,
        )

    return player, None
