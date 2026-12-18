from django.conf import settings
from django.db import connection
from django.http import JsonResponse
from django.views.decorators.http import require_GET
import redis


@require_GET
def health_liveness(request):
    """Lightweight liveness probe confirming the Django process is up."""
    return JsonResponse(
        {
            'status': 'ok',
            'service': 'playmate-backend',
        }
    )


@require_GET
def health_readiness(request):
    """Readiness probe verifying PostgreSQL and Redis connectivity."""
    checks: dict[str, str] = {}
    healthy = True

    try:
        with connection.cursor() as cursor:
            cursor.execute('SELECT 1')
            cursor.fetchone()
        checks['database'] = 'ok'
    except Exception as exc:  # pragma: no cover - depends on external service
        healthy = False
        checks['database'] = f'error: {exc.__class__.__name__}'

    try:
        client = redis.from_url(settings.REDIS_URL, socket_connect_timeout=2)
        client.ping()
        client.close()
        checks['redis'] = 'ok'
    except Exception as exc:  # pragma: no cover - depends on external service
        healthy = False
        checks['redis'] = f'error: {exc.__class__.__name__}'

    return JsonResponse(
        {
            'status': 'ok' if healthy else 'degraded',
            'service': 'playmate-backend',
            'checks': checks,
        },
        status=200 if healthy else 503,
    )
