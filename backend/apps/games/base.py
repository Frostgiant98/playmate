from dataclasses import dataclass
from typing import Any, Literal

GameMode = Literal['realtime', 'turn-based']


@dataclass(frozen=True)
class GameMetadata:
    slug: str
    name: str
    description: str
    mode: GameMode
    min_players: int = 2
    max_players: int = 2


class BaseGameEngine:
    """Contract for server-authoritative game rules and state validation."""

    metadata: GameMetadata

    def initial_state(self, players: list[str]) -> dict[str, Any]:
        """Return the initial serialized state for the supplied player list."""
        raise NotImplementedError

    def validate_move(self, state: dict[str, Any], player_id: str, move: dict[str, Any]) -> bool:
        """Return True if the proposed move is legal for the given player and state."""
        raise NotImplementedError

    def apply_move(self, state: dict[str, Any], player_id: str, move: dict[str, Any]) -> dict[str, Any]:
        """Apply a validated move and return the updated game state."""
        raise NotImplementedError
