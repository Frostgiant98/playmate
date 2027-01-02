export type LudoColour = 'red' | 'green' | 'yellow' | 'blue';
export interface LudoMove {
  roll_index: number;
  die_index: number;
  colour: LudoColour;
  token: number;
}
export interface LudoState {
  round: number;
  status: 'active' | 'completed';
  players: string[];
  player_count: number;
  owners: Record<LudoColour, string>;
  player_colours: Record<string, LudoColour[]>;
  configuration: { player_count: number; two_player_mode: string; host_colour: LudoColour; dice_mode: 'single' | 'double'; capture_reward?: 'continue' | 'qualify' };
  turn: string;
  turn_index: number;
  turn_id: number;
  version: number;
  turn_started_at_ms?: number;
  tokens: Record<LudoColour, number[]>;
  dice_values: number[];
  dice_used: boolean[];
  roll_count: number;
  last_roll: { id: number; player_id: string; values: number[]; total: number } | null;
  extra_turn_pending: boolean;
  winner: string | null;
  last_move: { player_id: string; colour: LudoColour; token: number; die_index: number; steps: number; from: number; to: number; captures: Array<{ colour: LudoColour; token: number }>; qualified_capture?: boolean } | null;
  last_turn?: { player_id: string; turn_id: number; rolls: number[][]; moves: NonNullable<LudoState['last_move']>[] };
  move_count: number;
  legal_moves: Array<{ colour: LudoColour; token: number; die_index: number }>;
  can_roll: boolean;
  completed_tokens?: Record<string, number>;
  safe_squares: number[];
}

export const COLOURS: LudoColour[] = ['red', 'green', 'yellow', 'blue'];
const STARTS: Record<LudoColour, number> = { red: 0, green: 13, yellow: 26, blue: 39 };
const SAFE = new Set([0, 8, 13, 21, 26, 34, 39, 47]);
const HOME = 56;
const QUALIFIED = 57;

export function cloneLudoState(state: LudoState): LudoState {
  return {
    ...state,
    players: [...state.players],
    owners: { ...state.owners },
    player_colours: Object.fromEntries(Object.entries(state.player_colours).map(([id, colours]) => [id, [...colours]])),
    configuration: { ...state.configuration },
    tokens: Object.fromEntries(COLOURS.map((colour) => [colour, [...state.tokens[colour]]])) as Record<LudoColour, number[]>,
    dice_values: [...state.dice_values],
    dice_used: [...state.dice_used],
    last_roll: state.last_roll ? { ...state.last_roll, values: [...state.last_roll.values] } : null,
    last_move: state.last_move ? { ...state.last_move, captures: [...state.last_move.captures] } : null,
    last_turn: state.last_turn ? { ...state.last_turn, rolls: state.last_turn.rolls.map((roll) => [...roll]), moves: [...state.last_turn.moves] } : undefined,
    legal_moves: [...state.legal_moves],
    safe_squares: [...state.safe_squares],
  };
}

export function legalMovesForDie(state: LudoState, playerId: string, die: number, dieIndex: number): Array<{ colour: LudoColour; token: number; die_index: number }> {
  const moves: Array<{ colour: LudoColour; token: number; die_index: number }> = [];
  for (const colour of state.player_colours[playerId] ?? []) {
    state.tokens[colour].forEach((progress, token) => {
      const destination = progress < 0 ? 0 : progress + die;
      if ((progress < 0 && die !== 6) || destination > HOME) return;
      if (progress >= 0 && crossesBlockade(state, playerId, colour, progress, destination)) return;
      moves.push({ colour, token, die_index: dieIndex });
    });
  }
  return moves;
}

export function availableMoves(state: LudoState, playerId: string, rollIndex: number): LudoMove[] {
  const out: LudoMove[] = [];
  state.dice_values.forEach((die, dieIndex) => {
    if (state.dice_used[dieIndex]) return;
    for (const move of legalMovesForDie(state, playerId, die, dieIndex)) {
      out.push({ ...move, roll_index: rollIndex });
    }
  });
  return out;
}

export function applyLocalRoll(state: LudoState, playerId: string, values: number[]): LudoState {
  if (state.status !== 'active' || state.turn !== playerId || state.dice_values.length) throw new Error('This roll is not available.');
  const count = state.configuration.dice_mode === 'single' ? 1 : 2;
  if (values.length !== count || values.some((value) => !Number.isInteger(value) || value < 1 || value > 6)) throw new Error('The dice result is invalid.');
  const next = cloneLudoState(state);
  next.roll_count = (next.roll_count ?? 0) + 1;
  next.dice_values = [...values];
  next.dice_used = values.map(() => false);
  next.last_roll = { id: next.roll_count, player_id: playerId, values: [...values], total: values.reduce((a, b) => a + b, 0) };
  next.extra_turn_pending = (count === 1 && values[0] === 6) || (count === 2 && values[0] === 6 && values[1] === 6);
  for (let index = 0; index < values.length; index += 1) {
    if (!legalMovesForDie(next, playerId, values[index], index).length) next.dice_used[index] = true;
  }
  settle(next);
  next.legal_moves = availableMoves(next, next.turn, 0);
  next.can_roll = next.status === 'active' && next.turn === playerId && next.dice_values.length === 0;
  return next;
}

export function applyLocalMove(state: LudoState, playerId: string, move: LudoMove): LudoState {
  if (move.roll_index < 0 || move.die_index < 0 || move.die_index >= state.dice_values.length || state.dice_used[move.die_index]) throw new Error('That die is no longer available.');
  if (!(state.player_colours[playerId] ?? []).includes(move.colour) || !legalMovesForDie(state, playerId, state.dice_values[move.die_index], move.die_index).some((candidate) => candidate.colour === move.colour && candidate.token === move.token)) throw new Error('That token cannot use the selected die.');
  const next = cloneLudoState(state);
  const from = next.tokens[move.colour][move.token];
  const to = from < 0 ? 0 : from + next.dice_values[move.die_index];
  next.tokens[move.colour][move.token] = to;
  const captures: Array<{ colour: LudoColour; token: number }> = [];
  if (to <= 51) {
    const square = trackIndex(move.colour, to);
    if (!SAFE.has(square)) {
      for (const colour of COLOURS) {
        if ((next.player_colours[playerId] ?? []).includes(colour)) continue;
        next.tokens[colour].forEach((enemyProgress, token) => {
          if (enemyProgress >= 0 && enemyProgress <= 51 && trackIndex(colour, enemyProgress) === square) {
            next.tokens[colour][token] = -1;
            captures.push({ colour, token });
          }
        });
      }
    }
  }
  const qualifiedCapture = captures.length > 0 && next.configuration.capture_reward === 'qualify';
  if (qualifiedCapture) next.tokens[move.colour][move.token] = QUALIFIED;
  const outcome = { player_id: playerId, colour: move.colour, token: move.token, die_index: move.die_index, steps: next.dice_values[move.die_index], from, to, captures, qualified_capture: qualifiedCapture };
  next.last_move = outcome;
  next.dice_used[move.die_index] = true;
  next.move_count += 1;
  if ((next.player_colours[playerId] ?? []).every((colour) => next.tokens[colour].every((position) => position >= HOME))) {
    next.status = 'completed';
    next.winner = playerId;
    next.dice_values = [];
    next.dice_used = [];
  } else {
    for (let index = 0; index < next.dice_values.length; index += 1) {
      if (!next.dice_used[index] && !legalMovesForDie(next, playerId, next.dice_values[index], index).length) next.dice_used[index] = true;
    }
    settle(next);
  }
  next.legal_moves = next.status === 'active' && next.dice_values.length ? availableMoves(next, next.turn, move.roll_index) : [];
  next.can_roll = next.status === 'active' && next.turn === playerId && next.dice_values.length === 0;
  return next;
}

export function replayLocalTurn(base: LudoState, playerId: string, rolls: number[][], moves: LudoMove[]): LudoState {
  let state = cloneLudoState(base);
  let moveIndex = 0;
  for (let rollIndex = 0; rollIndex < rolls.length; rollIndex += 1) {
    state = applyLocalRoll(state, playerId, rolls[rollIndex]);
    while (moveIndex < moves.length && moves[moveIndex].roll_index === rollIndex) {
      state = applyLocalMove(state, playerId, moves[moveIndex]);
      moveIndex += 1;
    }
  }
  return state;
}

export function secureDice(diceMode: 'single' | 'double'): number[] {
  const count = diceMode === 'single' ? 1 : 2;
  const result: number[] = [];
  const limit = Math.floor(0x1_0000_0000 / 6) * 6;
  while (result.length < count) {
    const values = new Uint32Array(count - result.length);
    crypto.getRandomValues(values);
    for (const value of values) {
      if (value < limit) result.push((value % 6) + 1);
    }
  }
  return result;
}

function settle(state: LudoState): void {
  if (!state.dice_values.length || !state.dice_used.every(Boolean)) return;
  state.dice_values = [];
  state.dice_used = [];
  if (state.extra_turn_pending) {
    state.extra_turn_pending = false;
    return;
  }
  state.turn_index = (state.turn_index + 1) % state.players.length;
  state.turn = state.players[state.turn_index];
}

function crossesBlockade(state: LudoState, playerId: string, colour: LudoColour, start: number, end: number): boolean {
  if (start > 51) return false;
  for (let progress = start + 1; progress <= Math.min(end, 51); progress += 1) {
    const square = trackIndex(colour, progress);
    for (const otherColour of COLOURS) {
      if ((state.player_colours[playerId] ?? []).includes(otherColour)) continue;
      const blockers = state.tokens[otherColour].filter((position) => position >= 0 && position <= 51 && trackIndex(otherColour, position) === square).length;
      if (blockers >= 2) return true;
    }
  }
  return false;
}

function trackIndex(colour: LudoColour, progress: number): number {
  return (STARTS[colour] + progress) % 52;
}
