from django.urls import path

from .views import create_room, join_room, room_detail

app_name = 'rooms'

urlpatterns = [
    path('', create_room, name='create-room'),
    path('<str:invite_code>/', room_detail, name='room-detail'),
    path('<str:invite_code>/join/', join_room, name='join-room'),
]
