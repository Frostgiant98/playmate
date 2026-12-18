from dataclasses import asdict

from .base import BaseGameEngine, GameMetadata


class _StubGameEngine(BaseGameEngine):
    """Placeholder engine until each game's full server-side rules are implemented."""

    def __init__(self, metadata: GameMetadata) -> None:
        self.metadata = metadata


INITIAL_GAMES: tuple[GameMetadata, ...] = (
    GameMetadata(
        slug='tic-tac-toe',
        name='Tic Tac Toe',
        description='Classic 3x3 grid duel.',
        mode='turn-based',
    ),
    GameMetadata(
        slug='rock-paper-scissors',
        name='Rock Paper Scissors',
        description='Fast simultaneous best-of-rounds showdown.',
        mode='realtime',
    ),
    GameMetadata(
        slug='connect-four',
        name='Connect Four',
        description='Drop discs to align four in a row.',
        mode='turn-based',
    ),
    GameMetadata(
        slug='dots-and-boxes',
        name='Dots and Boxes',
        description='Claim edges and complete more boxes than your opponent.',
        mode='turn-based',
    ),
)


class GameRegistry:
    """Central registry allowing new games to be added without architectural changes."""

    def __init__(self) -> None:
        self._engines: dict[str, BaseGameEngine] = {}

    def register(self, engine: BaseGameEngine) -> None:
        self._engines[engine.metadata.slug] = engine

    def get(self, slug: str) -> BaseGameEngine | None:
        return self._engines.get(slug)

    def list_metadata(self) -> list[dict]:
        return [asdict(engine.metadata) for engine in self._engines.values()]


registry = GameRegistry()
for _game_meta in INITIAL_GAMES:
    registry.register(_StubGameEngine(_game_meta))
