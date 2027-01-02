from unittest.mock import patch

from django.test import SimpleTestCase

from .ludo import LudoEngine


class LudoEngineTests(SimpleTestCase):
    def setUp(self):
        self.engine = LudoEngine()
        self.p1, self.p2, self.p3, self.p4 = 'p1', 'p2', 'p3', 'p4'

    def test_player_modes_and_colour_assignments(self):
        single = self.engine.initial_state([self.p1, self.p2], {'two_player_mode': 'single', 'host_colour': 'green'})
        self.assertEqual(single['player_colours'][self.p1], ['green'])
        self.assertEqual(single['player_colours'][self.p2], ['blue'])
        diagonal = self.engine.initial_state([self.p1, self.p2], {'two_player_mode': 'diagonal', 'host_colour': 'red'})
        self.assertEqual(diagonal['player_colours'][self.p1], ['red', 'yellow'])
        self.assertEqual(diagonal['player_colours'][self.p2], ['green', 'blue'])
        three = self.engine.initial_state([self.p1, self.p2, self.p3])
        four = self.engine.initial_state([self.p1, self.p2, self.p3, self.p4])
        self.assertEqual([three['owners'][c] for c in ('red', 'green', 'yellow', 'blue')], [self.p1, self.p2, self.p3, ''])
        self.assertEqual(set(four['owners'].values()), {self.p1, self.p2, self.p3, self.p4})

    def test_single_die_six_leaves_yard_and_grants_extra_turn(self):
        state = self.engine.initial_state([self.p1, self.p2])
        with patch('apps.games.ludo.secrets.randbelow', return_value=5):
            state = self.engine.apply_move(state, self.p1, {'action': 'roll'})
        self.assertEqual(state['dice_values'], [6])
        self.assertEqual(len(self.engine.public_state(state)['legal_moves']), 4)
        state = self.engine.apply_move(state, self.p1, {'action': 'move', 'colour': 'red', 'token': 0, 'die_index': 0})
        self.assertEqual(state['tokens']['red'][0], 0)
        self.assertEqual(state['turn'], self.p1)
        self.assertEqual(state['dice_values'], [])

    def test_no_legal_move_passes_turn_and_non_six_does_not_exit_yard(self):
        state = self.engine.initial_state([self.p1, self.p2])
        with patch('apps.games.ludo.secrets.randbelow', return_value=2):
            state = self.engine.apply_move(state, self.p1, {'action': 'roll'})
        self.assertEqual(state['turn'], self.p2)
        self.assertEqual(state['tokens']['red'], [-1] * 4)
        self.assertFalse(state['dice_values'])

    def test_server_roll_is_six_sided_and_client_cannot_choose_result(self):
        for expected in range(1, 7):
            state = self.engine.initial_state([self.p1, self.p2])
            with patch('apps.games.ludo.secrets.randbelow', return_value=expected - 1):
                state = self.engine.apply_move(state, self.p1, {'action': 'roll', 'values': [99]})
            self.assertEqual(state['last_roll']['values'], [expected])

    def test_double_dice_can_be_used_independently_and_doubles_bonus(self):
        state = self.engine.initial_state([self.p1, self.p2], {'dice_mode': 'double'})
        state['tokens']['red'][0] = 1
        with patch('apps.games.ludo.secrets.randbelow', side_effect=[1, 3]):
            state = self.engine.apply_move(state, self.p1, {'action': 'roll'})
        self.assertEqual(state['dice_values'], [2, 4])
        state = self.engine.apply_move(state, self.p1, {'action': 'move', 'colour': 'red', 'token': 0, 'die_index': 0})
        self.assertEqual(state['tokens']['red'][0], 3)
        state = self.engine.apply_move(state, self.p1, {'action': 'move', 'colour': 'red', 'token': 0, 'die_index': 1})
        self.assertEqual(state['tokens']['red'][0], 7)
        self.assertEqual(state['turn'], self.p2)

        state = self.engine.initial_state([self.p1, self.p2], {'dice_mode': 'double'})
        state['tokens']['red'][0] = 3
        with patch('apps.games.ludo.secrets.randbelow', side_effect=[5, 5]):
            state = self.engine.apply_move(state, self.p1, {'action': 'roll'})
        self.assertEqual(state['dice_values'], [6, 6])
        self.assertTrue(state['extra_turn_pending'])
        state = self.engine.apply_move(state, self.p1, {'action': 'move', 'colour': 'red', 'token': 0, 'die_index': 0})
        state = self.engine.apply_move(state, self.p1, {'action': 'move', 'colour': 'red', 'token': 0, 'die_index': 1})
        self.assertEqual(state['turn'], self.p1)
        self.assertTrue(state['can_roll'] if 'can_roll' in state else not state['dice_values'])

    def test_double_single_six_does_not_grant_bonus(self):
        state = self.engine.initial_state([self.p1, self.p2], {'dice_mode': 'double'})
        state['tokens']['red'][0] = 3
        with patch('apps.games.ludo.secrets.randbelow', side_effect=[5, 1]):
            state = self.engine.apply_move(state, self.p1, {'action': 'roll'})
        self.assertEqual(state['dice_values'], [6, 2])
        self.assertFalse(state['extra_turn_pending'])
        state = self.engine.apply_move(state, self.p1, {'action': 'move', 'colour': 'red', 'token': 0, 'die_index': 0})
        state = self.engine.apply_move(state, self.p1, {'action': 'move', 'colour': 'red', 'token': 0, 'die_index': 1})
        self.assertEqual(state['turn'], self.p2)

    def test_double_bonus_requires_two_sixes(self):
        for values in ([6, 2], [6, 4], [2, 6], [4, 6], [3, 5], [5, 3]):
            with self.subTest(values=values):
                state = self.engine.initial_state([self.p1, self.p2], {'dice_mode': 'double'})
                state['tokens']['red'][0] = 0
                with patch('apps.games.ludo.secrets.randbelow', side_effect=[value - 1 for value in values]):
                    state = self.engine.apply_move(state, self.p1, {'action': 'roll'})
                self.assertFalse(state['extra_turn_pending'])

        state = self.engine.initial_state([self.p1, self.p2], {'dice_mode': 'double'})
        state['tokens']['red'][0] = 0
        with patch('apps.games.ludo.secrets.randbelow', side_effect=[5, 5]):
            state = self.engine.apply_move(state, self.p1, {'action': 'roll'})
        self.assertTrue(state['extra_turn_pending'])

    def test_completed_turn_replays_and_versions_authoritative_state(self):
        state = self.engine.initial_state([self.p1, self.p2])
        state['tokens']['red'][0] = 0
        result, moves = self.engine.apply_completed_turn(
            state, self.p1, [[2]],
            [{'roll_index': 0, 'die_index': 0, 'colour': 'red', 'token': 0}],
        )
        self.assertEqual(result['tokens']['red'][0], 2)
        self.assertEqual(result['turn'], self.p2)
        self.assertEqual(result['version'], 1)
        self.assertEqual(len(moves), 1)

    def test_completed_turn_skips_roll_with_no_legal_moves(self):
        state = self.engine.initial_state([self.p1, self.p2])
        result, moves = self.engine.apply_completed_turn(state, self.p1, [[2]], [])
        self.assertEqual(result['turn'], self.p2)
        self.assertEqual(moves, [])

    def test_completed_turn_requires_all_usable_dice_and_bonus_roll(self):
        state = self.engine.initial_state([self.p1, self.p2])
        with self.assertRaises(ValueError):
            self.engine.apply_completed_turn(state, self.p1, [[6]], [])
        result, _ = self.engine.apply_completed_turn(
            state, self.p1, [[6], [2]],
            [
                {'roll_index': 0, 'die_index': 0, 'colour': 'red', 'token': 0},
                {'roll_index': 1, 'die_index': 0, 'colour': 'red', 'token': 0},
            ],
        )
        self.assertEqual(result['turn'], self.p2)
        self.assertEqual(result['tokens']['red'][0], 2)

    def test_qualify_capture_returns_opponent_and_counts_capturer_home(self):
        state = self.engine.initial_state([self.p1, self.p2], {'capture_reward': 'qualify'})
        state['tokens']['red'][0] = 0
        state['tokens']['green'][0] = 45
        state['dice_values'] = [6]
        state['dice_used'] = [False]
        state = self.engine.apply_move(state, self.p1, {'action': 'move', 'colour': 'red', 'token': 0, 'die_index': 0})
        self.assertEqual(state['tokens']['red'][0], 57)
        self.assertEqual(state['tokens']['green'][0], -1)
        self.assertEqual(self.engine.public_state(state)['completed_tokens'][self.p1], 1)

    def test_qualify_capture_can_complete_the_win_condition(self):
        state = self.engine.initial_state([self.p1, self.p2], {'capture_reward': 'qualify'})
        state['tokens']['red'] = [0, 56, 56, 56]
        state['tokens']['green'][0] = 45
        state['dice_values'] = [6]
        state['dice_used'] = [False]
        state = self.engine.apply_move(state, self.p1, {'action': 'move', 'colour': 'red', 'token': 0, 'die_index': 0})
        self.assertEqual(state['status'], 'completed')
        self.assertEqual(state['winner'], self.p1)

    def test_captures_unsafe_tokens_and_safe_squares_protect(self):
        state = self.engine.initial_state([self.p1, self.p2, self.p3, self.p4])
        state['tokens']['red'][0] = 0
        state['tokens']['green'][0] = 45  # Both tokens are on shared square 6.
        state['dice_values'] = [6]
        state['dice_used'] = [False]
        state = self.engine.apply_move(state, self.p1, {'action': 'move', 'colour': 'red', 'token': 0, 'die_index': 0})
        self.assertEqual(state['tokens']['green'][0], -1)
        self.assertEqual(state['last_move']['captures'], [{'colour': 'green', 'token': 0}])

        state = self.engine.initial_state([self.p1, self.p2, self.p3, self.p4])
        state['tokens']['red'][0] = 6
        state['tokens']['green'][0] = 34  # Shared safe square 8.
        state['dice_values'] = [2]
        state['dice_used'] = [False]
        state = self.engine.apply_move(state, self.p1, {'action': 'move', 'colour': 'red', 'token': 0, 'die_index': 0})
        self.assertEqual(state['tokens']['green'][0], 34)

    def test_opponent_blockade_cannot_be_crossed(self):
        state = self.engine.initial_state([self.p1, self.p2, self.p3, self.p4])
        state['tokens']['red'][0] = 4
        state['tokens']['green'][0] = 45
        state['tokens']['green'][1] = 45
        state['dice_values'] = [4]
        state['dice_used'] = [False]
        self.assertFalse(self.engine.validate_move(state, self.p1, {'action': 'move', 'colour': 'red', 'token': 0, 'die_index': 0}))

    def test_home_column_entry_and_exact_finish(self):
        state = self.engine.initial_state([self.p1, self.p2])
        state['tokens']['red'][0] = 50
        state['dice_values'] = [1]
        state['dice_used'] = [False]
        state = self.engine.apply_move(state, self.p1, {'action': 'move', 'colour': 'red', 'token': 0, 'die_index': 0})
        self.assertEqual(state['tokens']['red'][0], 51)
        state['turn'] = self.p1
        state['turn_index'] = 0
        state['dice_values'] = [5]
        state['dice_used'] = [False]
        state = self.engine.apply_move(state, self.p1, {'action': 'move', 'colour': 'red', 'token': 0, 'die_index': 0})
        self.assertEqual(state['tokens']['red'][0], 56)

    def test_last_shared_track_square_is_captureable_before_home_column(self):
        state = self.engine.initial_state([self.p1, self.p2, self.p3, self.p4])
        state['tokens']['red'][0] = 50
        state['tokens']['green'][0] = 38  # Both positions map to shared square 51.
        state['dice_values'] = [1]
        state['dice_used'] = [False]
        state = self.engine.apply_move(state, self.p1, {'action': 'move', 'colour': 'red', 'token': 0, 'die_index': 0})
        self.assertEqual(state['tokens']['red'][0], 51)
        self.assertEqual(state['tokens']['green'][0], -1)

    def test_exact_home_entry_and_eight_token_diagonal_victory(self):
        state = self.engine.initial_state([self.p1, self.p2])
        state['tokens']['red'] = [56, 56, 56, 55]
        state['dice_values'] = [1]
        state['dice_used'] = [False]
        state = self.engine.apply_move(state, self.p1, {'action': 'move', 'colour': 'red', 'token': 3, 'die_index': 0})
        self.assertEqual(state['status'], 'completed')
        self.assertEqual(state['winner'], self.p1)

        diagonal = self.engine.initial_state([self.p1, self.p2], {'two_player_mode': 'diagonal'})
        diagonal['tokens']['red'] = [56, 56, 56, 56]
        diagonal['tokens']['yellow'] = [56, 56, 56, 55]
        diagonal['dice_values'] = [1]
        diagonal['dice_used'] = [False]
        diagonal = self.engine.apply_move(diagonal, self.p1, {'action': 'move', 'colour': 'yellow', 'token': 3, 'die_index': 0})
        self.assertEqual(diagonal['status'], 'completed')
        self.assertEqual(diagonal['winner'], self.p1)

    def test_invalid_moves_rejected(self):
        state = self.engine.initial_state([self.p1, self.p2])
        self.assertFalse(self.engine.validate_move(state, self.p2, {'action': 'roll'}))
        self.assertFalse(self.engine.validate_move(state, self.p1, {'action': 'move', 'colour': 'red', 'token': 0, 'die_index': 0}))
        with patch('apps.games.ludo.secrets.randbelow', return_value=5):
            state = self.engine.apply_move(state, self.p1, {'action': 'roll'})
        self.assertFalse(self.engine.validate_move(state, self.p1, {'action': 'roll'}))
        self.assertFalse(self.engine.validate_move(state, self.p2, {'action': 'move', 'colour': 'red', 'token': 0, 'die_index': 0}))
