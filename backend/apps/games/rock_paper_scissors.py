from copy import deepcopy
from typing import Any

from .base import BaseGameEngine, GameMetadata


CHOICES = ('rock', 'paper', 'scissors')
BEATS = {
    'rock': 'scissors',
    'paper': 'rock',
    'scissors': 'paper',
}


class RockPaperScissorsEngine(BaseGameEngine):
    metadata = GameMetadata(
        slug='rock-paper-scissors',
        name='Rock Paper Scissors',
        description='Fast simultaneous best-of-rounds showdown.',
        mode='realtime',
    )

    def initial_state(
        self,
        players: list[str],
        round_number: int = 1,
        best_of: int = 3,
    ) -> dict[str, Any]:
        if len(players) != 2:
            raise ValueError('Rock Paper Scissors requires exactly two players.')
        if best_of not in (3, 5):
            raise ValueError('Match format must be best-of-3 or best-of-5.')

        p1, p2 = players
        return {
            'round': round_number,
            'status': 'active',
            'best_of': best_of,
            'target_score': (best_of // 2) + 1,
            'phase': 'choosing',
            'choices': {},
            'revealed_choices': {},
            'scores': {p1: 0, p2: 0},
            'round_winner': None,
            'round_result': None,
            'match_winner': None,
            'history': [],
            'move_count': 0,
        }

    def public_state(self, state: dict[str, Any]) -> dict[str, Any]:
        public = deepcopy(state)
        choices = public.pop('choices', {})
        public.pop('revealed_choices', None)
        public['submitted'] = sorted(str(player_id) for player_id in choices)
        if state.get('phase') == 'revealed':
            public['revealed_choices'] = deepcopy(state.get('revealed_choices', {}))
        else:
            public['revealed_choices'] = {}
        return public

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
        action = self._validate_or_raise(state, player_id, move)

        next_state = deepcopy(state)
        if action == 'next_round':
            next_state['phase'] = 'choosing'
            next_state['choices'] = {}
            next_state['revealed_choices'] = {}
            next_state['round_winner'] = None
            next_state['round_result'] = None
            next_state['round'] = int(next_state.get('round', 1)) + 1
            next_state['move_count'] = 0
            return next_state

        choice = action
        choices = next_state.setdefault('choices', {})
        choices[player_id] = choice
        next_state['move_count'] = len(choices)

        if len(choices) != 2:
            return next_state

        players = list(next_state['scores'].keys())
        p1, p2 = players
        c1 = choices[p1]
        c2 = choices[p2]
        revealed = {p1: c1, p2: c2}
        next_state['revealed_choices'] = revealed
        next_state['choices'] = {}
        next_state['phase'] = 'revealed'

        if c1 == c2:
            round_winner = None
            round_result = 'draw'
        elif BEATS[c1] == c2:
            round_winner = p1
            round_result = 'p1'
        else:
            round_winner = p2
            round_result = 'p2'

        next_state['round_winner'] = round_winner
        next_state['round_result'] = round_result
        if round_winner is not None:
            scores = next_state.setdefault('scores', {})
            scores[round_winner] = int(scores.get(round_winner, 0)) + 1

        next_state['history'].append({
            'round': int(next_state.get('round', 1)),
            'choices': revealed,
            'round_winner': round_winner,
            'result': round_result,
        })

        target = int(next_state['target_score'])
        if round_winner is not None:
            scores = next_state['scores']
            if scores[round_winner] >= target:
                next_state['status'] = 'completed'
                next_state['match_winner'] = round_winner

        next_state['move_count'] = 2
        return next_state

    def _validate_or_raise(
        self, state: dict[str, Any], player_id: str, move: dict[str, Any]
    ) -> str:
        if not isinstance(state, dict):
            raise ValueError('Game state is unavailable.')
        if state.get('status') != 'active':
            raise ValueError('Match is already complete.')
        if not isinstance(move, dict):
            raise ValueError('Move must be an object.')
        if player_id not in state.get('scores', {}):
            raise ValueError('Player is not part of this match.')

        if 'round' in move and move['round'] != state.get('round'):
            raise ValueError('Stale move from another round.')

        if move.get('action') == 'next_round':
            if state.get('phase') != 'revealed':
                raise ValueError('This round is not ready to advance.')
            return 'next_round'

        choice = move.get('choice')
        if choice not in CHOICES:
            raise ValueError('Choice must be rock, paper or scissors.')
        if state.get('phase') != 'choosing':
            raise ValueError('This round has already been revealed.')
        if player_id in state.get('choices', {}):
            raise ValueError('Choice already submitted.')
        return choice
