from django.urls import path

from .views import guest_identity

app_name = 'players'

urlpatterns = [
    path('guest/', guest_identity, name='guest-identity'),
]
