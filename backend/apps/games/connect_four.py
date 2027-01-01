from copy import deepcopy
from typing import Any

from .base import BaseGameEngine, GameMetadata


ROWS = 6
COLS = 7


class ConnectFourEngine(BaseGameEngine):
    metadata = GameMetadata(
        slug='connect-four',
        name='Connect Four',
        description='Drop discs to align four in a row.',
        mode='turn-based',
    )

    def initial_state(
        self,
        players: list[str],
        round_number: int = 1,
    ) -> dict[str, Any]:
        if len(players) != 2:
            raise ValueError('Connect Four requires exactly two players.')
        p1, p2 = players
        return {
            'round': round_number,
            'status': 'active',
            'board': [None] * (ROWS * COLS),
            'marks': {p1: 'red', p2: 'yellow'},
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
        column = self._validate_or_raise(state, player_id, move)
        next_state = deepcopy(state)
        board: list[str | None] = next_state['board']

        row = -1
        for candidate_row in range(ROWS - 1, -1, -1):
            index = candidate_row * COLS + column
            if board[index] is None:
                row = candidate_row
                board[index] = next_state['marks'][player_id]
                break

        next_state['move_count'] = int(next_state.get('move_count', 0)) + 1
        index = row * COLS + column
        next_state['last_move'] = {
            'row': row,
            'column': column,
            'index': index,
            'mark': next_state['marks'][player_id],
            'player_id': player_id,
        }

        winning_line = self._find_winning_line(board)
        if winning_line is not None:
            next_state['status'] = 'completed'
            next_state['winner'] = player_id
            next_state['winning_line'] = winning_line
            next_state['turn'] = None
            return next_state

        if all(cell is not None for cell in board):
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

        column = move.get('column')
        if isinstance(column, bool) or not isinstance(column, int):
            raise ValueError('Column must be an integer from 0 to 6.')
        if not 0 <= column < COLS:
            raise ValueError('Column must be an integer from 0 to 6.')

        board = state.get('board')
        if not isinstance(board, list) or len(board) != ROWS * COLS:
            raise ValueError('Corrupted board state.')
        if board[column] is not None and all(
            board[row * COLS + column] is not None
            for row in range(ROWS)
        ):
            raise ValueError('Column is already full.')
        return column

    def _find_winning_line(
        self, board: list[str | None]
    ) -> list[int] | None:
        directions = ((0, 1), (1, 0), (1, 1), (1, -1))
        for row in range(ROWS):
            for col in range(COLS):
                index = row * COLS + col
                mark = board[index]
                if mark is None:
                    continue
                for row_step, col_step in directions:
                    line = []
                    for offset in range(4):
                        check_row = row + row_step * offset
                        check_col = col + col_step * offset
                        if not (0 <= check_row < ROWS and 0 <= check_col < COLS):
                            break
                        check_index = check_row * COLS + check_col
                        if board[check_index] != mark:
                            break
                        line.append(check_index)
                    if len(line) == 4:
                        return line
        return None
