"""Server-authoritative Ludo rules for Playmate.

Movement: progress 0..51 is the shared 52-square clockwise track, with progress
0 on that colour's start square. Progress 52..55 is the four-cell coloured home
column and 56 is the final home position. A token leaves its yard only on a six
and must land exactly on 56; overshoots are illegal.

Dice: single-die mode grants one move opportunity. In double-dice mode each die
is independently usable once, in either order, and the same token may use both.
A die with no legal move is skipped automatically. Any six or a pair of doubles
grants one bonus roll after all usable dice have been spent; six and doubles do
not stack, and there is no three-sixes penalty. Roll values are generated here.

Captures: landing on an unsafe shared-track square sends every opposing-player
token there to its yard. Start/star safe squares protect every token. Two or
more tokens of the same colour form a blockade which opponents may neither pass
nor land on. Tokens owned by the moving player are capture-proof. A player wins
when every token of every colour they own reaches progress 56.
"""

from copy import deepcopy
import secrets
from typing import Any

from .base import BaseGameEngine, GameMetadata


COLOURS = ('red', 'green', 'yellow', 'blue')
STARTS = {'red': 0, 'green': 13, 'yellow': 26, 'blue': 39}
OPPOSITE = {'red': 'yellow', 'yellow': 'red', 'green': 'blue', 'blue': 'green'}
SAFE_SQUARES = frozenset((0, 8, 13, 21, 26, 34, 39, 47))
TOKENS_PER_COLOUR = 4
HOME_PROGRESS = 56


class LudoEngine(BaseGameEngine):
    metadata = GameMetadata(
        slug='ludo',
        name='Ludo',
        description='Race your tokens home. Roll, move and capture across the board.',
        mode='turn-based',
        min_players=2,
        max_players=4,
    )

    def initial_state(
        self,
        players: list[str],
        configuration: dict[str, Any] | None = None,
        round_number: int = 1,
    ) -> dict[str, Any]:
        config = self._validate_configuration(players, configuration or {})
        owners = self._assign_colours(players, config)
        return {
            'round': round_number,
            'status': 'active',
            'players': list(players),
            'player_count': len(players),
            'owners': owners,
            'player_colours': {
                player: [colour for colour in COLOURS if owners[colour] == player]
                for player in players
            },
            'configuration': config,
            'turn': players[0],
            'turn_index': 0,
            'tokens': {colour: [-1] * TOKENS_PER_COLOUR for colour in COLOURS},
            'dice_values': [],
            'dice_used': [],
            'roll_count': 0,
            'last_roll': None,
            'extra_turn_pending': False,
            'winner': None,
            'last_move': None,
            'move_count': 0,
        }

    def validate_move(self, state: dict[str, Any], player_id: str, move: dict[str, Any]) -> bool:
        try:
            self._validate_or_raise(state, player_id, move)
            return True
        except (TypeError, ValueError, KeyError):
            return False

    def apply_move(self, state: dict[str, Any], player_id: str, move: dict[str, Any]) -> dict[str, Any]:
        action = self._validate_or_raise(state, player_id, move)
        result = deepcopy(state)
        result['move_count'] = int(result.get('move_count', 0)) + 1
        if action == 'roll':
            count = 1 if result['configuration']['dice_mode'] == 'single' else 2
            values = [secrets.randbelow(6) + 1 for _ in range(count)]
            result['roll_count'] += 1
            result['dice_values'] = values
            result['dice_used'] = [False] * count
            result['last_roll'] = {
                'id': result['roll_count'],
                'player_id': player_id,
                'values': values,
                'total': sum(values),
            }
            result['extra_turn_pending'] = 6 in values or (len(values) == 2 and values[0] == values[1])
            for index, die in enumerate(values):
                if not self._legal_moves_for_die(result, player_id, die, index):
                    result['dice_used'][index] = True
            self._settle_dice(result)
            return result

        colour = move['colour']
        token_index = int(move['token'])
        die_index = int(move['die_index'])
        value = result['dice_values'][die_index]
        token_progress = result['tokens'][colour][token_index]
        destination = 0 if token_progress == -1 else token_progress + value
        if token_progress != -1:
            result['tokens'][colour][token_index] = destination
        else:
            result['tokens'][colour][token_index] = destination

        capture: list[dict[str, Any]] = []
        if 0 <= destination <= 51:
            landing = self._track_index(colour, destination)
            if landing not in SAFE_SQUARES:
                for enemy_colour in COLOURS:
                    if result['owners'][enemy_colour] == player_id:
                        continue
                    for enemy_token, enemy_progress in enumerate(result['tokens'][enemy_colour]):
                        if 0 <= enemy_progress <= 50 and self._track_index(enemy_colour, enemy_progress) == landing:
                            result['tokens'][enemy_colour][enemy_token] = -1
                            capture.append({'colour': enemy_colour, 'token': enemy_token})

        result['dice_used'][die_index] = True
        result['last_move'] = {
            'player_id': player_id,
            'colour': colour,
            'token': token_index,
            'die_index': die_index,
            'steps': value,
            'from': token_progress,
            'to': destination,
            'captures': capture,
        }
        owned_colours = result['player_colours'][player_id]
        if all(position == HOME_PROGRESS for c in owned_colours for position in result['tokens'][c]):
            result['status'] = 'completed'
            result['winner'] = player_id
            result['dice_values'] = []
            result['dice_used'] = []
            return result

        for index, die in enumerate(result['dice_values']):
            if result['dice_used'][index]:
                continue
            if not self._legal_moves_for_die(result, player_id, die, index):
                result['dice_used'][index] = True
        self._settle_dice(result)
        return result

    def public_state(self, state: dict[str, Any]) -> dict[str, Any]:
        public = deepcopy(state)
        player_id = state.get('turn')
        legal_moves = []
        if state.get('status') == 'active' and player_id:
            for die_index, die in enumerate(state.get('dice_values', [])):
                if die_index < len(state.get('dice_used', [])) and not state['dice_used'][die_index]:
                    legal_moves.extend(self._legal_moves_for_die(state, player_id, die, die_index))
        public['legal_moves'] = legal_moves
        public['can_roll'] = state.get('status') == 'active' and not state.get('dice_values')
        public['safe_squares'] = sorted(SAFE_SQUARES)
        return public

    def _validate_or_raise(self, state: dict[str, Any], player_id: str, move: dict[str, Any]) -> str:
        if not isinstance(state, dict) or state.get('status') != 'active':
            raise ValueError('Game is not active.')
        if player_id not in state.get('players', []):
            raise ValueError('Player is not part of this game.')
        if state.get('turn') != player_id:
            raise ValueError('It is not your turn.')
        if not isinstance(move, dict):
            raise ValueError('Move must be an object.')
        if 'round' in move and move['round'] != state.get('round'):
            raise ValueError('Stale move from another round.')
        if 'move_number' in move and move['move_number'] != state.get('move_count'):
            raise ValueError('Duplicate or out-of-date move.')
        action = move.get('action')
        if action == 'roll':
            if state.get('dice_values'):
                raise ValueError('Use or skip the current dice before rolling again.')
            return 'roll'
        if action != 'move':
            raise ValueError('Action must be roll or move.')
        values = state.get('dice_values', [])
        used = state.get('dice_used', [])
        die_index = move.get('die_index')
        colour = move.get('colour')
        token = move.get('token')
        if isinstance(die_index, bool) or not isinstance(die_index, int) or not 0 <= die_index < len(values):
            raise ValueError('Choose an available die.')
        if used[die_index]:
            raise ValueError('That die has already been used.')
        if not isinstance(colour, str) or colour not in state.get('player_colours', {}).get(player_id, []):
            raise ValueError('That colour does not belong to you.')
        if isinstance(token, bool) or not isinstance(token, int) or not 0 <= token < TOKENS_PER_COLOUR:
            raise ValueError('Choose one of your four tokens.')
        if not any(item['colour'] == colour and item['token'] == token
                   for item in self._legal_moves_for_die(state, player_id, values[die_index], die_index)):
            raise ValueError('That token cannot use the selected die.')
        return 'move'

    def _legal_moves_for_die(self, state: dict[str, Any], player_id: str, die: int, die_index: int) -> list[dict[str, int | str]]:
        moves = []
        for colour in state['player_colours'][player_id]:
            for token, progress in enumerate(state['tokens'][colour]):
                destination = 0 if progress == -1 else progress + die
                if progress == -1 and die != 6:
                    continue
                if destination > HOME_PROGRESS:
                    continue
                if progress >= 0 and self._crosses_opponent_blockade(state, player_id, colour, progress, destination):
                    continue
                moves.append({'colour': colour, 'token': token, 'die_index': die_index})
        return moves

    def _crosses_opponent_blockade(self, state: dict[str, Any], player_id: str, colour: str, start: int, end: int) -> bool:
        if start > 51:
            return False
        for progress in range(start + 1, min(end, 51) + 1):
            square = self._track_index(colour, progress)
            for other_colour in COLOURS:
                if state['owners'][other_colour] == player_id:
                    continue
                blockers = sum(
                    1 for position in state['tokens'][other_colour]
                    if 0 <= position <= 51 and self._track_index(other_colour, position) == square
                )
                if blockers >= 2:
                    return True
        destination = min(end, 51)
        if end <= 51:
            square = self._track_index(colour, destination)
            for other_colour in COLOURS:
                if state['owners'][other_colour] == player_id:
                    continue
                blockers = sum(
                    1 for position in state['tokens'][other_colour]
                    if 0 <= position <= 51 and self._track_index(other_colour, position) == square
                )
                if blockers >= 2:
                    return True
        return False

    def _settle_dice(self, state: dict[str, Any]) -> None:
        if not state.get('dice_values') or not all(state.get('dice_used', [])):
            return
        state['dice_values'] = []
        state['dice_used'] = []
        if state.get('extra_turn_pending'):
            state['extra_turn_pending'] = False
            return
        players = state['players']
        state['turn_index'] = (int(state['turn_index']) + 1) % len(players)
        state['turn'] = players[state['turn_index']]

    @staticmethod
    def _track_index(colour: str, progress: int) -> int:
        return (STARTS[colour] + progress) % 52

    @staticmethod
    def _validate_configuration(players: list[str], config: dict[str, Any]) -> dict[str, Any]:
        count = len(players)
        if count not in (2, 3, 4) or len(set(players)) != count:
            raise ValueError('Ludo requires two, three or four distinct players.')
        mode = config.get('two_player_mode', 'single')
        dice = config.get('dice_mode', 'single')
        host_colour = config.get('host_colour', 'red')
        if mode not in ('single', 'diagonal'):
            raise ValueError('Two-player mode must be single or diagonal.')
        if dice not in ('single', 'double'):
            raise ValueError('Dice mode must be single or double.')
        if host_colour not in COLOURS:
            raise ValueError('Host colour must be red, green, yellow or blue.')
        if count != 2 and mode != 'single':
            raise ValueError('Diagonal-colour mode is only available to two players.')
        return {
            'player_count': count,
            'two_player_mode': mode if count == 2 else 'single',
            'host_colour': host_colour,
            'dice_mode': dice,
        }

    @staticmethod
    def _assign_colours(players: list[str], config: dict[str, Any]) -> dict[str, str]:
        if len(players) == 2:
            host = config['host_colour']
            if config['two_player_mode'] == 'diagonal':
                pair = OPPOSITE[host]
                remaining = [colour for colour in COLOURS if colour not in (host, pair)]
                return {host: players[0], pair: players[0], remaining[0]: players[1], remaining[1]: players[1]}
            return {host: players[0], OPPOSITE[host]: players[1],
                    **{colour: '' for colour in COLOURS if colour not in (host, OPPOSITE[host])}}
        owners = {colour: '' for colour in COLOURS}
        for index, player in enumerate(players):
            owners[COLOURS[index]] = player
        return owners
