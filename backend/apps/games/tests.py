from django.test import SimpleTestCase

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
