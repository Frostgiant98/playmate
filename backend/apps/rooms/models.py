from datetime import timedelta
import os
import secrets
import uuid

from django.db import models
from django.db.models import F, Q
from django.utils import timezone

from apps.games.registry import registry as game_registry


def get_room_ttl_seconds() -> int:
    raw = os.getenv('PLAYMATE_ROOM_TTL_SECONDS', '86400')
    try:
        ttl = int(raw)
        return max(ttl, 60)
    except ValueError:
        return 86400


def generate_invite_code() -> str:
    """Return an unpredictable URL-safe invitation code."""
    return secrets.token_urlsafe(12)


def default_room_expiration():
    return timezone.now() + timedelta(seconds=get_room_ttl_seconds())


class Room(models.Model):
    """Invite-based match room; Ludo uses the related four-seat table."""

    class Status(models.TextChoices):
        WAITING = 'waiting', 'Waiting'
        ACTIVE = 'active', 'Active'
        COMPLETED = 'completed', 'Completed'
        EXPIRED = 'expired', 'Expired'

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    invite_code = models.CharField(max_length=32, unique=True, db_index=True)
    game_slug = models.CharField(max_length=64, db_index=True)

    creator = models.ForeignKey(
        'players.GuestPlayer',
        on_delete=models.CASCADE,
        related_name='created_rooms',
    )
    player_one = models.ForeignKey(
        'players.GuestPlayer',
        on_delete=models.CASCADE,
        related_name='rooms_as_player_one',
    )
    player_two = models.ForeignKey(
        'players.GuestPlayer',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='rooms_as_player_two',
    )

    status = models.CharField(
        max_length=16,
        choices=Status.choices,
        default=Status.WAITING,
    )
    game_state = models.JSONField(default=dict, blank=True)
    rematch_requested_by = models.ForeignKey(
        'players.GuestPlayer',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='rematch_requests',
    )
    created_at = models.DateTimeField(auto_now_add=True)
    last_activity_at = models.DateTimeField(default=timezone.now)
    expires_at = models.DateTimeField(default=default_room_expiration)

    class Meta:
        ordering = ['-created_at']
        constraints = [
            models.CheckConstraint(
                condition=Q(player_two__isnull=True) | ~Q(player_two=F('player_one')),
                name='room_distinct_players',
            )
        ]

    def __str__(self) -> str:
        return f'{self.invite_code} ({self.game_slug}, {self.status})'

    def is_expired(self) -> bool:
        return self.status == self.Status.EXPIRED or timezone.now() >= self.expires_at

    def mark_expired_if_needed(self) -> bool:
        if not self.is_expired():
            return False
        if self.status != self.Status.EXPIRED:
            self.status = self.Status.EXPIRED
            self.save(update_fields=['status'])
        return True

    def has_player(self, player_id: uuid.UUID) -> bool:
        if self.game_slug == 'ludo':
            return self.ludo_seats.filter(player_id=player_id).exists() or self.player_one_id == player_id
        return player_id in {self.player_one_id, self.player_two_id}

    def to_dict(self) -> dict:
        if self.game_slug == 'ludo':
            seats = list(self.ludo_seats.select_related('player').order_by('slot'))
            players = [
                {
                    'id': str(seat.player_id),
                    'nickname': seat.player.nickname,
                    'slot': seat.slot,
                }
                for seat in seats
            ]
        else:
            players = [
                {
                    'id': str(self.player_one.id),
                    'nickname': self.player_one.nickname,
                    'slot': 1,
                }
            ]
            if self.player_two is not None:
                players.append(
                    {
                        'id': str(self.player_two.id),
                        'nickname': self.player_two.nickname,
                        'slot': 2,
                    }
                )

        engine = game_registry.get(self.game_slug)
        max_players = engine.metadata.max_players if engine is not None else 2

        game_state = self.game_state or None
        if game_state:
            public_state = getattr(engine, 'public_state', None)
            if callable(public_state):
                game_state = public_state(game_state)

        return {
            'invite_code': self.invite_code,
            'game': self.game_slug,
            'status': self.status,
            'players': players,
            'player_count': len(players),
            'max_players': max_players,
            'is_full': len(players) >= max_players or self.status != self.Status.WAITING,
            'host_id': str(self.creator_id),
            'game_state': game_state,
            'rematch': {
                'requested_by': (
                    str(self.rematch_requested_by_id)
                    if self.rematch_requested_by_id
                    else None
                ),
            },
            'created_at': self.created_at.isoformat(),
            'last_activity_at': self.last_activity_at.isoformat(),
            'expires_at': self.expires_at.isoformat(),
        }


class RoomSeat(models.Model):
    """Stable numbered Ludo seat that survives reconnects and refreshes."""

    room = models.ForeignKey(Room, on_delete=models.CASCADE, related_name='ludo_seats')
    player = models.ForeignKey(
        'players.GuestPlayer', on_delete=models.CASCADE, related_name='ludo_seats'
    )
    slot = models.PositiveSmallIntegerField()

    class Meta:
        ordering = ['slot']
        constraints = [
            models.UniqueConstraint(fields=['room', 'player'], name='unique_ludo_room_player'),
            models.UniqueConstraint(fields=['room', 'slot'], name='unique_ludo_room_slot'),
            models.CheckConstraint(condition=Q(slot__gte=1) & Q(slot__lte=4), name='ludo_slot_1_to_4'),
        ]


class RoomPresence(models.Model):
    """Database-backed WebSocket presence per room and player."""

    room = models.ForeignKey(
        Room,
        on_delete=models.CASCADE,
        related_name='presences',
    )
    player = models.ForeignKey(
        'players.GuestPlayer',
        on_delete=models.CASCADE,
        related_name='room_presences',
    )
    channel_name = models.CharField(max_length=255)
    connected_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=['room', 'player'],
                name='unique_room_player_presence',
            )
        ]


class LudoTurnEvent(models.Model):
    """Idempotent record of one validated or rejected completed Ludo turn."""

    room = models.ForeignKey(Room, on_delete=models.CASCADE, related_name='ludo_turn_events')
    player = models.ForeignKey(
        'players.GuestPlayer', on_delete=models.CASCADE, related_name='ludo_turn_events'
    )
    event_id = models.CharField(max_length=64)
    expected_version = models.PositiveIntegerField()
    turn_id = models.PositiveIntegerField()
    payload = models.JSONField(default=dict)
    accepted = models.BooleanField(default=False)
    error_detail = models.CharField(max_length=240, blank=True, default='')
    result_version = models.PositiveIntegerField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['created_at']
        constraints = [
            models.UniqueConstraint(fields=['room', 'event_id'], name='unique_ludo_turn_event'),
        ]
        indexes = [models.Index(fields=['room', 'player', 'created_at'], name='ludo_turn_rate_idx')]
