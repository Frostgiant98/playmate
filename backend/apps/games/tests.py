from django.test import SimpleTestCase

from .connect_four import COLS, ROWS, ConnectFourEngine
from .rock_paper_scissors import RockPaperScissorsEngine
from .tic_tac_toe import WIN_LINES, TicTacToeEngine


class TicTacToeEngineTests(SimpleTestCase):
    def setUp(self):
        self.engine = TicTacToeEngine()
        self.p1 = 'player-1'
        self.p2 = 'player-2'

    def test_initial_board_and_player_assignments(self):
        state = self.engine.initial_state([self.p1, self.p2])
        self.assertEqual(state['board'], [None] * 9)
        self.assertEqual(state['marks'], {self.p1: 'X', self.p2: 'O'})
        self.assertEqual(state['turn'], self.p1)
        self.assertEqual(state['status'], 'active')
        self.assertEqual(state['round'], 1)
        self.assertEqual(state['move_count'], 0)

    def test_valid_move_and_turn_enforcement(self):
        state = self.engine.initial_state([self.p1, self.p2])
        self.assertFalse(self.engine.validate_move(state, self.p2, {'cell': 0}))
        self.assertFalse(self.engine.validate_move(state, 'outsider', {'cell': 0}))

        state = self.engine.apply_move(state, self.p1, {'cell': 4})
        self.assertEqual(state['board'][4], 'X')
        self.assertEqual(state['turn'], self.p2)
        self.assertEqual(state['move_count'], 1)
        self.assertEqual(state['last_move']['cell'], 4)

    def test_occupied_cell_and_invalid_coordinates_rejected(self):
        state = self.engine.initial_state([self.p1, self.p2])
        state = self.engine.apply_move(state, self.p1, {'cell': 0})

        self.assertFalse(self.engine.validate_move(state, self.p2, {'cell': 0}))
        for bad_cell in (-1, 9, '0', True, None, 1.5):
            self.assertFalse(
                self.engine.validate_move(state, self.p2, {'cell': bad_cell})
            )

    def test_win_detection_all_directions(self):
        for line in WIN_LINES:
            state = self.engine.initial_state([self.p1, self.p2])
            other_cells = [i for i in range(9) if i not in line]

            state = self.engine.apply_move(state, self.p1, {'cell': line[0]})
            state = self.engine.apply_move(state, self.p2, {'cell': other_cells[0]})
            state = self.engine.apply_move(state, self.p1, {'cell': line[1]})
            state = self.engine.apply_move(state, self.p2, {'cell': other_cells[1]})
            state = self.engine.apply_move(state, self.p1, {'cell': line[2]})

            self.assertEqual(state['status'], 'completed')
            self.assertEqual(state['winner'], self.p1)
            self.assertEqual(state['winning_line'], list(line))
            self.assertFalse(state['is_draw'])
            self.assertFalse(
                self.engine.validate_move(state, self.p2, {'cell': other_cells[2]})
            )

    def test_draw_detection(self):
        # X O X / X O O / O X X -> draw
        moves = [
            (self.p1, 0),
            (self.p2, 1),
            (self.p1, 2),
            (self.p2, 4),
            (self.p1, 3),
            (self.p2, 5),
            (self.p1, 7),
            (self.p2, 6),
            (self.p1, 8),
        ]
        state = self.engine.initial_state([self.p1, self.p2])
        for player, cell in moves:
            state = self.engine.apply_move(state, player, {'cell': cell})

        self.assertEqual(state['status'], 'completed')
        self.assertTrue(state['is_draw'])
        self.assertIsNone(state['winner'])

    def test_stale_round_and_duplicate_move_number_rejected(self):
        state = self.engine.initial_state([self.p1, self.p2], round_number=2)
        self.assertFalse(
            self.engine.validate_move(state, self.p1, {'cell': 0, 'round': 1})
        )
        self.assertFalse(
            self.engine.validate_move(state, self.p1, {'cell': 0, 'move_number': 5})
        )
        self.assertTrue(
            self.engine.validate_move(
                state, self.p1, {'cell': 0, 'round': 2, 'move_number': 0}
            )
        )

class ConnectFourEngineTests(SimpleTestCase):
    def setUp(self):
        self.engine = ConnectFourEngine()
        self.p1 = 'player-1'
        self.p2 = 'player-2'

    def test_initial_board_and_assignments(self):
        state = self.engine.initial_state([self.p1, self.p2])
        self.assertEqual(len(state['board']), 42)
        self.assertEqual(state['marks'], {self.p1: 'red', self.p2: 'yellow'})
        self.assertEqual(state['turn'], self.p1)
        self.assertEqual(state['move_count'], 0)

    def test_horizontal_vertical_and_diagonal_wins(self):
        horizontal = self.engine.initial_state([self.p1, self.p2])
        horizontal['board'][35:39] = ['red', 'red', 'red', None]
        horizontal['turn'] = self.p1
        horizontal = self.engine.apply_move(horizontal, self.p1, {'column': 3})
        self.assertEqual(horizontal['status'], 'completed')
        self.assertEqual(horizontal['winner'], self.p1)
        self.assertEqual(len(horizontal['winning_line']), 4)

        vertical = self.engine.initial_state([self.p1, self.p2])
        vertical['board'][35] = 'red'
        vertical['board'][28] = 'red'
        vertical['board'][21] = 'red'
        vertical['turn'] = self.p1
        vertical = self.engine.apply_move(vertical, self.p1, {'column': 0})
        self.assertEqual(vertical['status'], 'completed')
        self.assertEqual(set(vertical['winning_line']), {35, 28, 21, 14})

        diagonal_down_right = self.engine.initial_state([self.p1, self.p2])
        for player, column in (
            (self.p1, 0), (self.p2, 1), (self.p1, 1),
            (self.p2, 2), (self.p1, 6), (self.p2, 2),
            (self.p1, 2), (self.p2, 3), (self.p1, 6),
            (self.p2, 3), (self.p1, 6), (self.p2, 3),
            (self.p1, 3),
        ):
            diagonal_down_right = self.engine.apply_move(
                diagonal_down_right, player, {'column': column}
            )
        self.assertEqual(diagonal_down_right['status'], 'completed')
        self.assertEqual(diagonal_down_right['winner'], self.p1)

        diagonal_down_left = self.engine.initial_state([self.p1, self.p2])
        for player, column in (
            (self.p1, 6), (self.p2, 5), (self.p1, 5),
            (self.p2, 4), (self.p1, 0), (self.p2, 4),
            (self.p1, 4), (self.p2, 3), (self.p1, 0),
            (self.p2, 3), (self.p1, 0), (self.p2, 3),
            (self.p1, 3),
        ):
            diagonal_down_left = self.engine.apply_move(
                diagonal_down_left, player, {'column': column}
            )
        self.assertEqual(diagonal_down_left['status'], 'completed')
        self.assertEqual(diagonal_down_left['winner'], self.p1)

    def test_full_column_turn_duplicate_and_stale_moves_rejected(self):
        state = self.engine.initial_state([self.p1, self.p2])
        for row in range(ROWS):
            state['board'][row * COLS] = 'red' if row % 2 == 0 else 'yellow'
        self.assertFalse(
            self.engine.validate_move(state, self.p1, {'column': 0})
        )
        self.assertFalse(
            self.engine.validate_move(state, self.p2, {'column': 1})
        )
        self.assertFalse(
            self.engine.validate_move(
                state, self.p1, {'column': 1, 'round': 2}
            )
        )
        self.assertFalse(
            self.engine.validate_move(
                state, self.p1, {'column': True}
            )
        )
        state = self.engine.apply_move(state, self.p1, {'column': 1})
        self.assertFalse(
            self.engine.validate_move(
                state, self.p1, {'column': 1, 'move_number': 99}
            )
        )

    def test_full_board_draw(self):
        board = [
            'yellow', 'yellow', 'yellow', 'red', 'yellow', 'yellow', 'red',
            'red', 'red', 'yellow', 'red', 'yellow', 'yellow', 'yellow',
            'yellow', 'yellow', 'yellow', 'red', 'red', 'yellow', 'red',
            'red', 'yellow', 'red', 'yellow', 'red', 'red', 'yellow',
            'red', 'yellow', 'red', 'red', 'red', 'yellow', 'yellow',
            'red', 'red', None, 'yellow', 'yellow', 'red', 'red',
        ]
        state = self.engine.initial_state([self.p1, self.p2])
        state['board'] = board
        state['turn'] = self.p1
        state['move_count'] = 41
        state = self.engine.apply_move(
            state, self.p1, {'column': 2, 'move_number': 41}
        )
        self.assertEqual(state['status'], 'completed')
        self.assertTrue(state['is_draw'])
        self.assertIsNone(state['winner'])


class RockPaperScissorsEngineTests(SimpleTestCase):
    def setUp(self):
        self.engine = RockPaperScissorsEngine()
        self.p1 = 'player-1'
        self.p2 = 'player-2'

    def test_all_choice_combinations_and_ties(self):
        combinations = (
            ('rock', 'rock', None),
            ('rock', 'paper', self.p2),
            ('rock', 'scissors', self.p1),
            ('paper', 'rock', self.p1),
            ('paper', 'paper', None),
            ('paper', 'scissors', self.p2),
            ('scissors', 'rock', self.p2),
            ('scissors', 'paper', self.p1),
            ('scissors', 'scissors', None),
        )
        for c1, c2, winner in combinations:
            state = self.engine.initial_state([self.p1, self.p2])
            state = self.engine.apply_move(state, self.p1, {'choice': c1})
            public = self.engine.public_state(state)
            self.assertEqual(public['submitted'], [self.p1])
            self.assertEqual(public['revealed_choices'], {})

            state = self.engine.apply_move(state, self.p2, {'choice': c2})
            public = self.engine.public_state(state)
            self.assertEqual(public['phase'], 'revealed')
            self.assertEqual(
                public['revealed_choices'],
                {self.p1: c1, self.p2: c2},
            )
            self.assertEqual(public['round_winner'], winner)

    def test_best_of_three_completion_and_ties(self):
        state = self.engine.initial_state([self.p1, self.p2], best_of=3)
        state = self.engine.apply_move(state, self.p1, {'choice': 'rock'})
        state = self.engine.apply_move(state, self.p2, {'choice': 'rock'})
        self.assertEqual(state['scores'], {self.p1: 0, self.p2: 0})
        self.assertEqual(state['round_result'], 'draw')
        state = self.engine.apply_move(state, self.p1, {'action': 'next_round'})

        state = self.engine.apply_move(state, self.p1, {'choice': 'rock'})
        state = self.engine.apply_move(state, self.p2, {'choice': 'scissors'})
        state = self.engine.apply_move(state, self.p1, {'action': 'next_round'})
        state = self.engine.apply_move(state, self.p1, {'choice': 'paper'})
        state = self.engine.apply_move(state, self.p2, {'choice': 'rock'})

        self.assertEqual(state['status'], 'completed')
        self.assertEqual(state['match_winner'], self.p1)
        self.assertEqual(state['scores'], {self.p1: 2, self.p2: 0})

    def test_best_of_five_requires_three_points(self):
        state = self.engine.initial_state([self.p1, self.p2], best_of=5)
        for _ in range(2):
            state = self.engine.apply_move(state, self.p1, {'choice': 'rock'})
            state = self.engine.apply_move(state, self.p2, {'choice': 'scissors'})
            self.assertNotEqual(state['status'], 'completed')
            state = self.engine.apply_move(state, self.p1, {'action': 'next_round'})

        state = self.engine.apply_move(state, self.p1, {'choice': 'rock'})
        state = self.engine.apply_move(state, self.p2, {'choice': 'scissors'})
        self.assertEqual(state['status'], 'completed')
        self.assertEqual(state['match_winner'], self.p1)
        self.assertEqual(state['scores'], {self.p1: 3, self.p2: 0})

    def test_duplicate_choice_and_stale_round_are_rejected(self):
        state = self.engine.initial_state([self.p1, self.p2])
        state = self.engine.apply_move(state, self.p1, {'choice': 'rock'})
        self.assertFalse(
            self.engine.validate_move(
                state, self.p1, {'choice': 'paper'}
            )
        )
        self.assertFalse(
            self.engine.validate_move(
                state, self.p2, {'choice': 'paper', 'round': 2}
            )
        )
        state = self.engine.apply_move(state, self.p2, {'choice': 'scissors'})
        self.assertFalse(
            self.engine.validate_move(
                state, self.p1, {'choice': 'rock'}
            )
        )
