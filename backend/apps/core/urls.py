from django.urls import path

from .views import health_liveness, health_readiness

app_name = 'core'

urlpatterns = [
    path('health/', health_liveness, name='health-liveness'),
    path('health/ready/', health_readiness, name='health-readiness'),
]
