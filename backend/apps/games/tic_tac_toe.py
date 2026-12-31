from copy import deepcopy
from typing import Any

from .base import BaseGameEngine, GameMetadata

WIN_LINES: tuple[tuple[int, int, int], ...] = (
    (0, 1, 2),
    (3, 4, 5),
    (6, 7, 8),
    (0, 3, 6),
    (1, 4, 7),
    (2, 5, 8),
    (0, 4, 8),
    (2, 4, 6),
)


class TicTacToeEngine(BaseGameEngine):
    """Server-authoritative 3x3 Tic Tac Toe engine."""

    metadata = GameMetadata(
        slug='tic-tac-toe',
        name='Tic Tac Toe',
        description='Classic 3x3 grid duel.',
        mode='turn-based',
    )

    def initial_state(
        self, players: list[str], round_number: int = 1
    ) -> dict[str, Any]:
        if len(players) != 2:
            raise ValueError('Tic Tac Toe requires exactly two players.')

        p1, p2 = players[0], players[1]
        return {
            'round': round_number,
            'status': 'active',
            'board': [None] * 9,
            'marks': {p1: 'X', p2: 'O'},
            'players': [p1, p2],
            'turn': p1,
            'winner': None,
            'winning_line': None,
            'is_draw': False,
            'last_move': None,
            'move_count': 0,
        }

    def validate_move(
        self, state: dict[str, Any], player_id: str, move: dict[str, Any]
    ) -> bool:
        try:
            self._validate_or_raise(state, player_id, move)
            return True
        except ValueError:
            return False

    def apply_move(
        self, state: dict[str, Any], player_id: str, move: dict[str, Any]
    ) -> dict[str, Any]:
        cell = self._validate_or_raise(state, player_id, move)

        next_state = deepcopy(state)
        board: list[str | None] = next_state['board']
        mark: str = next_state['marks'][player_id]

        board[cell] = mark
        next_state['move_count'] = int(next_state.get('move_count', 0)) + 1
        next_state['last_move'] = {
            'cell': cell,
            'mark': mark,
            'player_id': player_id,
        }

        for a, b, c in WIN_LINES:
            if board[a] is not None and board[a] == board[b] == board[c]:
                next_state['status'] = 'completed'
                next_state['winner'] = player_id
                next_state['winning_line'] = [a, b, c]
                next_state['turn'] = None
                return next_state

        if all(cell_val is not None for cell_val in board):
            next_state['status'] = 'completed'
            next_state['is_draw'] = True
            next_state['winner'] = None
            next_state['turn'] = None
            return next_state

        p1, p2 = next_state['players']
        next_state['turn'] = p2 if player_id == p1 else p1
        return next_state

    def _validate_or_raise(
        self, state: dict[str, Any], player_id: str, move: dict[str, Any]
    ) -> int:
        if not isinstance(state, dict) or state.get('status') != 'active':
            raise ValueError('Game is not active.')

        if player_id not in state.get('marks', {}):
            raise ValueError('Player is not part of this game.')

        if state.get('turn') != player_id:
            raise ValueError('It is not your turn.')

        if not isinstance(move, dict):
            raise ValueError('Move must be an object.')

        if 'round' in move and move['round'] != state.get('round'):
            raise ValueError('Stale move from another round.')

        if 'move_number' in move and move['move_number'] != state.get('move_count'):
            raise ValueError('Duplicate or out-of-date move.')

        cell = move.get('cell')
        if isinstance(cell, bool) or not isinstance(cell, int) or not (0 <= cell <= 8):
            raise ValueError('Cell must be an integer between 0 and 8.')

        board = state.get('board')
        if not isinstance(board, list) or len(board) != 9:
            raise ValueError('Corrupted board state.')

        if board[cell] is not None:
            raise ValueError('Cell is already occupied.')

        return cell
