from django.urls import path

from .views import list_games

app_name = 'games'

urlpatterns = [
    path('', list_games, name='list-games'),
]
