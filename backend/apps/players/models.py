import hashlib
import secrets
import uuid

from django.db import models

_ADJECTIVES = (
    'Brisk',
    'Clever',
    'Daring',
    'Gentle',
    'Happy',
    'Lucky',
    'Nimble',
    'Quick',
    'Sharp',
    'Sunny',
)
_NOUNS = (
    'Badger',
    'Falcon',
    'Fox',
    'Lynx',
    'Otter',
    'Panda',
    'Puffin',
    'Robin',
    'Tiger',
    'Wolf',
)


def generate_guest_token() -> str:
    """Return a cryptographically secure, URL-safe guest token."""
    return secrets.token_urlsafe(32)


def hash_guest_token(raw_token: str) -> str:
    """Return the SHA-256 hex digest of a raw guest token."""
    return hashlib.sha256(raw_token.encode('utf-8')).hexdigest()


def generate_default_nickname() -> str:
    """Generate a friendly default nickname when none is supplied."""
    adj = secrets.choice(_ADJECTIVES)
    noun = secrets.choice(_NOUNS)
    suffix = secrets.randbelow(900) + 100
    return f'{adj}{noun}{suffix}'


def sanitize_nickname(raw_nickname: object) -> str | None:
    """Normalize an optional nickname; return None if blank or not a string."""
    if not isinstance(raw_nickname, str):
        return None
    cleaned = ' '.join(raw_nickname.strip().split())
    if not cleaned:
        return None
    return cleaned[:32]


class GuestPlayer(models.Model):
    """Anonymous guest player identified solely by a hashed bearer token."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    token_hash = models.CharField(max_length=64, unique=True, db_index=True)
    nickname = models.CharField(max_length=32)
    created_at = models.DateTimeField(auto_now_add=True)
    last_seen_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-created_at']

    def __str__(self) -> str:
        return f'{self.nickname} ({self.id})'

    def to_dict(self) -> dict:
        return {
            'id': str(self.id),
            'nickname': self.nickname,
            'created_at': self.created_at.isoformat(),
        }
