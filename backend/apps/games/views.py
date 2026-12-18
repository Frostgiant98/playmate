from django.http import JsonResponse
from django.views.decorators.http import require_GET

from .registry import registry


@require_GET
def list_games(request):
    """Return the catalogue of registered games."""
    return JsonResponse({'games': registry.list_metadata()})
