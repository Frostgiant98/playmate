import Phaser from 'phaser';
import { createManagedPhaserGame, type ManagedPhaserGame } from '../../phaser/createGame';
import { sharedGameAudio } from '../../phaser/audio';
import type { GameContext, GameModule, LudoTurnSubmission } from '../types';
import { applyLocalMove, applyLocalRoll, cloneLudoState, legalMovesForDie, replayLocalTurn, secureDice, type LudoColour, type LudoMove, type LudoState } from './rules';

type Colour = LudoColour;

const COLORS: Record<Colour, number> = { red: 0xe95757, green: 0x34a875, yellow: 0xf3c344, blue: 0x4b86df };
const STARTS: Record<Colour, number> = { red: 0, green: 13, yellow: 26, blue: 39 };
const HOME_PATHS: Record<Colour, Array<[number, number]>> = {
  red: [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5]],
  green: [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7]],
  yellow: [[7, 13], [7, 12], [7, 11], [7, 10], [7, 9]],
  blue: [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7]],
};
const TRACK: Array<[number, number]> = [
  [6, 1], [6, 2], [6, 3], [6, 4], [6, 5], [5, 6], [4, 6], [3, 6], [2, 6], [1, 6], [0, 6], [0, 7], [0, 8],
  [1, 8], [2, 8], [3, 8], [4, 8], [5, 8], [6, 9], [6, 10], [6, 11], [6, 12], [6, 13], [6, 14], [7, 14], [8, 14],
  [8, 13], [8, 12], [8, 11], [8, 10], [8, 9], [9, 8], [10, 8], [11, 8], [12, 8], [13, 8], [14, 8], [14, 7], [14, 6],
  [13, 6], [12, 6], [11, 6], [10, 6], [9, 6], [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0], [7, 0], [6, 0],
];
const SAFE = new Set([0, 8, 13, 21, 26, 34, 39, 47]);
const YARDS: Record<Colour, Array<[number, number]>> = {
  red: [[2, 2], [2, 4], [4, 2], [4, 4]],
  green: [[2, 10], [2, 12], [4, 10], [4, 12]],
  yellow: [[10, 10], [10, 12], [12, 10], [12, 12]],
  blue: [[10, 2], [10, 4], [12, 2], [12, 4]],
};
const S = 900;
const CELL = S / 15;
const DARK = (): boolean => document.documentElement.dataset.theme === 'dark';

let root: HTMLElement | null = null;
let context: GameContext | null = null;
let managed: ManagedPhaserGame | null = null;
let creation: Promise<void> | null = null;
let scene: LudoScene | null = null;
let rolling = false;
let rollTimer = 0;
let rollFaceTimer = 0;
let movingToken: string | null = null;
let selectedDie = 0;
let mountGeneration = 0;
let rollFaces = [1, 4];
let localTurn: { baseVersion: number; turnId: number; state: LudoState; rolls: number[][]; moves: LudoMove[] } | null = null;
const audio = sharedGameAudio;

function render(container: HTMLElement, next: GameContext): void {
  context = next;
  const authoritative = next.gameState as LudoState | null | undefined;
  if (!authoritative || !next.room) {
    container.innerHTML = '<section class="card"><p class="muted">Waiting for Ludo to start…</p></section>';
    return;
  }
  if (localTurn && Number(authoritative.version ?? 0) !== localTurn.baseVersion) {
    localTurn = null;
    movingToken = null;
    scene?.cancelMove();
  }
  let state = localTurn?.state ?? authoritative;
  if (next.pendingLudoTurn && Number(authoritative.version ?? 0) === next.pendingLudoTurn.expected_version) {
    try {
      state = replayLocalTurn(authoritative, next.pendingLudoTurn.player_id, next.pendingLudoTurn.rolls, next.pendingLudoTurn.moves as LudoMove[]);
    } catch {
      state = authoritative;
    }
  }
  if (root !== container || !container.querySelector('.ludo-card')) {
    root = container;
    container.innerHTML = `
      <section class="card ludo-card">
        <div class="ludo-toolbar"><div><span class="eyebrow">PLAYMATE · LUDO</span><strong id="ludo-mode-label"></strong></div><button id="ludo-mute" type="button" class="ludo-mute" aria-label="Mute sounds" aria-pressed="false">♫</button></div>
        <div id="ludo-player-rail" class="ludo-player-rail"></div>
        <div id="ludo-board" class="ludo-board" role="img" aria-label="Ludo board. Select one of the highlighted legal tokens to move."></div>
        <div class="ludo-control-panel">
          <div id="ludo-dice" class="ludo-dice"></div>
          <div class="ludo-actions"><p id="ludo-status" aria-live="polite"></p><button id="ludo-roll" class="btn" type="button">Roll</button></div>
        </div>
        <p id="ludo-error" class="error-text" hidden></p>
      </section>`;
    container.querySelector<HTMLButtonElement>('#ludo-mute')?.addEventListener('click', (event) => {
      const button = event.currentTarget as HTMLButtonElement;
      const muted = !audio.isMuted;
      button.setAttribute('aria-pressed', String(muted));
      button.setAttribute('aria-label', muted ? 'Unmute sounds' : 'Mute sounds');
      audio.setMuted(muted);
      if (!muted) audio.activate();
      button.textContent = muted ? '♪̸' : '♫';
    });
    container.querySelector<HTMLButtonElement>('#ludo-roll')?.addEventListener('click', beginRoll);
  }
  renderState(container, next, state);
  if (!managed && !creation) {
    const generation = mountGeneration;
    const sceneInstance = new LudoScene();
    scene = sceneInstance;
    creation = createManagedPhaserGame({ parent: container.querySelector<HTMLElement>('#ludo-board')!, width: S, height: S, scene: sceneInstance, backgroundColor: DARK() ? '#182638' : '#edf2f8' })
      .then((created) => {
        if (generation !== mountGeneration) { created.destroy(); return; }
        managed = created;
        if (root && context) render(root, context);
      })
      .finally(() => { creation = null; });
  } else {
    scene?.setContext(next, state.legal_moves, state);
  }
}

function renderState(container: HTMLElement, next: GameContext, state: LudoState): void {
  const room = next.room!;
  const playerId = next.playerId ?? '';
  const player = room.players.find((item) => item.id === state.turn);
  const isTurn = state.turn === playerId;
  const pending = Boolean(next.pendingLudoTurn);
  if (state.legal_moves.length && !state.legal_moves.some((move) => move.die_index === selectedDie)) {
    selectedDie = state.legal_moves[0].die_index;
  }
  const selectedMoves = isTurn && !pending
    ? state.legal_moves.filter((move) => move.die_index === selectedDie)
    : [];
  const playerRail = container.querySelector<HTMLElement>('#ludo-player-rail');
  if (playerRail) {
    playerRail.innerHTML = room.players.map((seat) => {
      const colours = state.player_colours[seat.id] ?? [];
      const active = seat.id === state.turn && state.status === 'active';
      return `<div class="ludo-player-chip ${active ? 'is-active' : ''} ${seat.id === playerId ? 'is-self' : ''}"><span class="ludo-player-name">${escape(seat.nickname)}</span><span class="ludo-player-colours">${colours.map((colour) => `<i class="ludo-colour-dot ${colour}" aria-label="${colour}"></i>`).join('')}</span></div>`;
    }).join('');
  }
  const mode = state.configuration.two_player_mode === 'diagonal' && state.player_count === 2
    ? 'Diagonal · 8 tokens each'
    : `${state.player_count} players · 4 tokens each`;
  const reward = state.configuration.capture_reward === 'qualify' ? 'Qualify captures' : 'Continue after capture';
  const modeLabel = container.querySelector<HTMLElement>('#ludo-mode-label');
  if (modeLabel) modeLabel.textContent = `${mode} · ${state.configuration.dice_mode === 'double' ? 'Double dice' : 'Single die'} · ${reward}`;

  const dice = container.querySelector<HTMLElement>('#ludo-dice');
  if (dice) {
    const count = state.configuration.dice_mode === 'double' ? 2 : 1;
    const values = state.last_roll?.values ?? [];
    dice.innerHTML = Array.from({ length: count }, (_, index) => {
      const value = rolling ? rollFaces[index] ?? 1 : values[index];
      const isUsed = Boolean(state.dice_used[index]);
      const selectable = state.dice_values.length > 0 && !isUsed && isTurn && !pending && !rolling && !movingToken && !scene?.isReplayingTurn();
      return renderDie(value, index, isUsed, index === selectedDie, !selectable);
    }).join('') + (count === 2 && values.length ? `<span class="ludo-dice-total" aria-label="Total ${(rolling ? rollFaces : values)[0] + (rolling ? rollFaces : values)[1]}">${(rolling ? rollFaces : values)[0] + (rolling ? rollFaces : values)[1]}</span>` : '');
    dice.querySelectorAll<HTMLButtonElement>('[data-die]').forEach((button) => button.addEventListener('click', () => {
      selectedDie = Number(button.dataset.die ?? 0);
      renderState(container, context!, state);
    }));
  }

  const status = container.querySelector<HTMLElement>('#ludo-status');
  const error = container.querySelector<HTMLElement>('#ludo-error');
  const rollButton = container.querySelector<HTMLButtonElement>('#ludo-roll');
  const muteButton = container.querySelector<HTMLButtonElement>('#ludo-mute');
  if (muteButton) {
    muteButton.setAttribute('aria-pressed', String(audio.isMuted));
    muteButton.setAttribute('aria-label', audio.isMuted ? 'Unmute sounds' : 'Mute sounds');
    muteButton.textContent = audio.isMuted ? '♪̸' : '♫';
  }
  if (status) {
    if (state.status === 'completed') {
      status.textContent = state.winner === playerId ? 'You brought every token home!' : `${player?.nickname ?? 'A player'} wins!`;
    } else if (pending) {
      status.textContent = next.connectionStatus === 'connected' ? 'Turn complete · syncing with opponent…' : 'Turn saved · reconnecting to sync…';
    } else if (scene?.isReplayingTurn()) {
      status.textContent = 'Opponent turn · replaying moves';
    } else if (movingToken) {
      status.textContent = 'Moving token…';
    } else if (rolling) {
      status.textContent = 'Rolling…';
    } else if (state.dice_values.length && state.legal_moves.length) {
      status.textContent = isTurn ? `Choose a token for die ${selectedDie + 1}` : `${player?.nickname ?? 'Opponent'} is choosing a token`;
    } else if (isTurn && localTurn && state.turn === playerId) {
      status.textContent = state.last_roll && !state.dice_values.length ? 'Bonus roll ready' : 'Your turn · roll the dice';
    } else if (isTurn) {
      status.textContent = 'Your turn · roll the dice';
    } else {
      status.textContent = `${player?.nickname ?? 'Opponent'} is taking a turn`;
    }
  }
  if (rollButton) {
    const canRoll = isTurn && state.status === 'active' && state.dice_values.length === 0 && !pending && !rolling && !movingToken && !scene?.isReplayingTurn();
    rollButton.disabled = !canRoll;
    rollButton.textContent = rolling ? 'Rolling…' : isTurn && localTurn?.state.turn === playerId && localTurn.rolls.length ? 'Bonus roll' : isTurn ? 'Roll dice' : 'Wait';
  }
  if (error) {
    error.textContent = next.actionError ?? '';
    error.hidden = !next.actionError;
  }
  scene?.setContext(next, selectedMoves, state);
}

function renderDie(value: number | undefined, index: number, used: boolean, selected: boolean, disabled: boolean): string {
  const pips: Record<number, number[]> = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
  const label = value ? `Die ${index + 1}: ${value}` : `Die ${index + 1} not rolled`;
  const dots = Array.from({ length: 9 }, (_, cell) => `<i class="ludo-pip ${pips[value ?? 0]?.includes(cell) ? 'is-on' : ''}"></i>`).join('');
  return `<button type="button" class="ludo-die-face ${used ? 'is-used' : ''} ${selected && !disabled ? 'is-selected' : ''}" data-die="${index}" aria-label="${label}" ${disabled ? 'disabled' : ''}><span class="ludo-die-grid">${dots}</span></button>`;
}

function beginRoll(): void {
  if (!context || !root || rolling || context.pendingLudoTurn) return;
  const playerId = context.playerId ?? '';
  const authoritative = context.gameState as LudoState;
  const state = localTurn?.state ?? authoritative;
  if (state.turn !== playerId || !state.can_roll) return;
  if (!localTurn) {
    localTurn = {
      baseVersion: Number(authoritative.version ?? 0),
      turnId: Number(authoritative.turn_id ?? 1),
      state: cloneLudoState(authoritative),
      rolls: [],
      moves: [],
    };
  }
  const values = secureDice(state.configuration.dice_mode);
  localTurn.rolls.push(values);
  localTurn.state = applyLocalRoll(localTurn.state, playerId, values);
  selectedDie = 0;
  rolling = true;
  rollFaces = secureDice(state.configuration.dice_mode);
  audio.activate();
  audio.play('roll');
  renderState(root, context, localTurn.state);
  rollFaceTimer = window.setInterval(() => {
    if (!context || !root || !localTurn) return;
    rollFaces = secureDice(localTurn.state.configuration.dice_mode);
    renderState(root, context, localTurn.state);
  }, 72);
  const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 35 : 500;
  rollTimer = window.setTimeout(() => {
    clearInterval(rollFaceTimer);
    rolling = false;
    audio.play('result');
    if (!context || !root || !localTurn) return;
    const rolled = localTurn.state;
    if (rolled.extra_turn_pending && rolled.dice_values.length === 0) audio.play('turn');
    if (rolled.status === 'active' && rolled.turn !== playerId) {
      submitCompletedTurn();
      return;
    }
    if (rolled.status === 'completed') {
      submitCompletedTurn();
      return;
    }
    if (root) renderState(root, context, rolled);
  }, duration);
}

function performLocalMove(move: LudoMove): void {
  if (!context || !root || !localTurn || movingToken || context.pendingLudoTurn) return;
  const playerId = context.playerId ?? '';
  const state = localTurn.state;
  const from = state.tokens[move.colour][move.token];
  let next: LudoState;
  try {
    next = applyLocalMove(state, playerId, move);
  } catch (error) {
    context.submitLudoTurn && audio.play('invalid');
    return;
  }
  localTurn.moves.push({ ...move });
  localTurn.state = next;
  movingToken = `${move.colour}:${move.token}`;
  audio.activate();
  audio.play('move');
  if (next.last_move?.captures.length) audio.play('capture');
  if (next.last_move?.to === 56 || next.last_move?.qualified_capture) audio.play('home');
  if (next.status === 'completed') audio.play('win');
  if (next.turn === playerId && next.dice_values.length === 0 && next.status === 'active') audio.play('turn');
  const to = next.last_move?.qualified_capture ? 57 : next.last_move?.to ?? 0;
  scene?.animateTokenMove(move.colour, move.token, from, to, () => {
    movingToken = null;
    if (!context || !root || !localTurn) return;
    renderState(root, context, localTurn.state);
    if (localTurn.state.status === 'completed' || (localTurn.state.turn !== playerId && !localTurn.state.dice_values.length)) {
      submitCompletedTurn();
      return;
    }
    autoUseSingleRemainingMove();
  });
}

function autoUseSingleRemainingMove(): void {
  if (!context || !root || !localTurn || movingToken || context.pendingLudoTurn) return;
  const state = localTurn.state;
  if (state.configuration.dice_mode !== 'double' || !state.dice_values.length) return;
  const availableDice = state.dice_values.map((_, index) => index).filter((index) => !state.dice_used[index]);
  if (availableDice.length !== 1) return;
  const dieIndex = availableDice[0];
  const options = legalMovesForDie(state, context.playerId ?? '', state.dice_values[dieIndex], dieIndex);
  if (options.length === 1) {
    performLocalMove({ ...options[0], roll_index: localTurn.rolls.length - 1 });
  }
}

function submitCompletedTurn(): void {
  if (!context || !localTurn || context.pendingLudoTurn) return;
  const active = localTurn;
  const roomId = context.inviteCode ?? '';
  const playerId = context.playerId ?? '';
  const event: LudoTurnSubmission = {
    event_id: secureEventId(),
    game: 'ludo',
    room_id: roomId,
    player_id: playerId,
    expected_version: active.baseVersion,
    turn_id: active.turnId,
    rolls: active.rolls.map((roll) => [...roll]),
    moves: active.moves.map((move) => ({ ...move })),
  };
  localTurn = null;
  if (!context.submitLudoTurn?.(event)) {
    localTurn = active;
    if (root) renderState(root, context, active.state);
  }
}

function secureEventId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
function escape(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
}

class LudoScene extends Phaser.Scene {
  private latest: GameContext | null = null;
  private selectedMoves: Array<{ colour: Colour; token: number; die_index: number }> = [];
  private moveGhost: Phaser.GameObjects.Arc | null = null;
  private moveComplete: (() => void) | null = null;
  private lastDrawKey = '';
  private lastOutcomeKey = '';
  private replayingTurn = false;
  private tokenHitTargets: Array<{ x: number; y: number; colour: Colour; token: number }> = [];
  private themeObserver: MutationObserver | null = null;
  private canvasPointerHandler = (event: PointerEvent) => {
    const bounds = this.game.canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    this.onBoardTap((event.clientX - bounds.left) * S / bounds.width, (event.clientY - bounds.top) * S / bounds.height);
  };

  constructor() { super({ key: 'LudoScene' }); }

  isReplayingTurn(): boolean { return this.replayingTurn; }

  create(): void {
    this.themeObserver = new MutationObserver(() => {
      if (this.latest) this.setContext(this.latest, this.selectedMoves);
    });
    this.themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.themeObserver?.disconnect();
      this.themeObserver = null;
      this.game.canvas.removeEventListener('pointerdown', this.canvasPointerHandler);
    });
    this.game.canvas.addEventListener('pointerdown', this.canvasPointerHandler);
    this.drawBoard();
    if (this.latest) this.drawTokens(this.latest.gameState as LudoState);
  }

  setContext(next: GameContext, selectedMoves: Array<{ colour: Colour; token: number; die_index: number }> = [], stateOverride?: LudoState): void {
    this.latest = next;
    this.selectedMoves = selectedMoves;
    const state = stateOverride ?? next.gameState as LudoState;
    if (!this.sys || !this.scene || !this.scene.isActive()) return;
    const key = `${state.round}:${state.version ?? 0}:${state.move_count}:${state.turn}:${JSON.stringify(state.tokens)}:${JSON.stringify(state.legal_moves)}:${DARK()}`;
    if (this.lastDrawKey === key) return;
    const hadBoard = Boolean(this.lastDrawKey);
    this.lastDrawKey = key;
    this.children.removeAll(true);
    this.drawBoard();
    this.drawTokens(state);
    if (hadBoard && state.last_turn?.player_id !== next.playerId) this.animateAcceptedTurn(state);
  }

  animateTokenMove(colour: Colour, token: number, from: number, to: number, done: () => void): void {
    this.cancelMove();
    const start = this.tokenPosition(colour, token, from);
    const end = this.tokenPosition(colour, token, to);
    const ghost = this.add.circle(start[0], start[1], CELL * 0.27, COLORS[colour]).setStrokeStyle(5, 0xffffff, 0.9).setDepth(1000);
    this.moveGhost = ghost;
    this.moveComplete = done;
    this.tweens.add({ targets: ghost, x: end[0], y: end[1], duration: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 260, ease: 'Sine.easeInOut', onComplete: () => {
      this.moveGhost = null;
      const callback = this.moveComplete;
      this.moveComplete = null;
      ghost.destroy();
      callback?.();
    } });
  }

  cancelMove(): void {
    if (this.moveGhost) this.moveGhost.destroy();
    this.moveGhost = null;
    this.tweens.killAll();
    const callback = this.moveComplete;
    this.moveComplete = null;
    callback?.();
  }

  private onBoardTap(x: number, y: number): void {
    if (!this.latest || !this.selectedMoves.length || movingToken || rolling || this.replayingTurn || this.latest.pendingLudoTurn || !localTurn) return;
    const match = this.tokenHitTargets
      .filter((target) => this.selectedMoves.some((move) => move.colour === target.colour && move.token === target.token))
      .map((target) => ({ target, distance: Math.hypot(target.x - x, target.y - y) }))
      .filter((item) => item.distance <= CELL * 0.62)
      .sort((left, right) => left.distance - right.distance)[0]?.target;
    if (!match) return;
    const move = this.selectedMoves.find((item) => item.colour === match.colour && item.token === match.token)!;
    performLocalMove({ ...move, roll_index: localTurn.rolls.length - 1 });
  }

  private animateAcceptedTurn(state: LudoState): void {
    const history = state.last_turn;
    if (!history?.moves.length) return;
    const key = `${state.version}:${history.player_id}:${history.turn_id}`;
    if (key === this.lastOutcomeKey) return;
    this.lastOutcomeKey = key;
    this.replayingTurn = true;
    const mode = state.configuration.dice_mode;
    const finalRoll = history.rolls[history.rolls.length - 1] ?? [];
    audio.play('roll');
    rolling = true;
    rollFaces = secureDice(mode);
    if (root && context) renderState(root, context, state);
    rollFaceTimer = window.setInterval(() => {
      rollFaces = secureDice(mode);
      if (root && context) renderState(root, context, state);
    }, 72);
    const runMove = (index: number) => {
      const move = history.moves[index];
      if (!move) {
        this.replayingTurn = false;
        if (state.status === 'completed') audio.play(state.winner === context?.playerId ? 'win' : 'lose');
        if (context && root) renderState(root, context, state);
        return;
      }
      const from = this.tokenPosition(move.colour, move.token, move.from);
      const to = this.tokenPosition(move.colour, move.token, move.qualified_capture ? 57 : move.to);
      const ghost = this.add.circle(from[0], from[1], CELL * 0.27, COLORS[move.colour]).setStrokeStyle(5, 0xffffff, 0.9).setDepth(1000);
      const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 200;
      if (move.captures.length && move.to <= 51) {
        const landing = TRACK[(STARTS[move.colour] + move.to) % 52];
        const [landingX, landingY] = this.cellCenter(landing[0], landing[1]);
        move.captures.forEach((captured, capturedIndex) => {
          const [yardX, yardY] = this.cellCenter(...YARDS[captured.colour][captured.token]);
          const capturedGhost = this.add.circle(landingX + capturedIndex * 3, landingY, CELL * 0.2, COLORS[captured.colour]).setStrokeStyle(3, 0xffffff).setDepth(1001);
          this.tweens.add({ targets: capturedGhost, x: yardX, y: yardY, alpha: 0, duration, ease: 'Sine.easeIn', onComplete: () => capturedGhost.destroy() });
        });
      }
      this.tweens.add({ targets: ghost, x: to[0], y: to[1], duration, ease: 'Sine.easeInOut', onComplete: () => {
        ghost.destroy();
        if (move.captures.length) audio.play('capture');
        if (move.to === 56 || move.qualified_capture) audio.play('home');
        runMove(index + 1);
      } });
    };
    rollTimer = window.setTimeout(() => {
      clearInterval(rollFaceTimer);
      rolling = false;
      rollFaces = finalRoll.length ? [...finalRoll] : rollFaces;
      audio.play('result');
      if (root && context) renderState(root, context, state);
      runMove(0);
    }, window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 35 : 500);
  }

  private drawBoard(): void {
    const dark = DARK();
    this.cameras.main.setBackgroundColor(dark ? '#172130' : '#edf2f8');
    const g = this.add.graphics();
    const yardFills: Record<Colour, number> = dark
      ? { red: 0x4c252c, green: 0x1b4436, yellow: 0x4c3b1d, blue: 0x203c61 }
      : { red: 0xf8dfe2, green: 0xdaf0e5, yellow: 0xf8efcf, blue: 0xdce9fb };
    for (const colour of ['red', 'green', 'yellow', 'blue'] as Colour[]) {
      const [x, y] = colour === 'red' ? [0, 0] : colour === 'green' ? [9, 0] : colour === 'yellow' ? [9, 9] : [0, 9];
      g.fillStyle(COLORS[colour], 1).fillRoundedRect(x * CELL + 5, y * CELL + 5, CELL * 6 - 10, CELL * 6 - 10, 34);
      g.fillStyle(yardFills[colour], 1).fillRoundedRect(x * CELL + CELL * 0.72, y * CELL + CELL * 0.72, CELL * 4.56, CELL * 4.56, 28);
      for (const [yardX, yardY] of YARDS[colour]) {
        const [cx, cy] = this.cellCenter(yardX, yardY);
        g.fillStyle(dark ? 0x111a28 : 0xffffff, 1).fillCircle(cx, cy, CELL * 0.34);
        g.lineStyle(3, COLORS[colour], 0.8).strokeCircle(cx, cy, CELL * 0.34);
      }
    }
    for (let i = 0; i < TRACK.length; i += 1) {
      const [r, c] = TRACK[i];
      const [cx, cy] = this.cellCenter(r, c);
      g.fillStyle(dark ? 0x263449 : 0xffffff, 1).fillRoundedRect(cx - CELL * 0.43, cy - CELL * 0.43, CELL * 0.86, CELL * 0.86, 8);
      g.lineStyle(2, dark ? 0x41516a : 0xd6deea, 1).strokeRoundedRect(cx - CELL * 0.43, cy - CELL * 0.43, CELL * 0.86, CELL * 0.86, 8);
      if (SAFE.has(i)) {
        this.add.text(cx, cy, '✦', { fontFamily: 'system-ui', fontSize: `${CELL * 0.34}px`, color: dark ? '#f4d37c' : '#8c7134' }).setOrigin(0.5).setDepth(1);
      }
    }
    for (const colour of ['red', 'green', 'yellow', 'blue'] as Colour[]) {
      for (const [index, [r, c]] of HOME_PATHS[colour].entries()) {
        const [cx, cy] = this.cellCenter(r, c);
        g.fillStyle(COLORS[colour], 0.23 + index * 0.1).fillRoundedRect(cx - CELL * 0.43, cy - CELL * 0.43, CELL * 0.86, CELL * 0.86, 8);
        g.lineStyle(2, COLORS[colour], 0.75).strokeRoundedRect(cx - CELL * 0.43, cy - CELL * 0.43, CELL * 0.86, CELL * 0.86, 8);
      }
    }
    const center = this.cellCenter(7, 7);
    g.fillStyle(dark ? 0x263449 : 0xffffff, 1).fillCircle(center[0], center[1], CELL * 1.05);
    g.lineStyle(4, dark ? 0x53647b : 0xc9d4e3, 1).strokeCircle(center[0], center[1], CELL * 1.05);
    this.drawTriangle(g, COLORS.red, [[6, 6], [6, 8], [7, 7]]);
    this.drawTriangle(g, COLORS.green, [[6, 8], [8, 8], [7, 7]]);
    this.drawTriangle(g, COLORS.yellow, [[8, 8], [8, 6], [7, 7]]);
    this.drawTriangle(g, COLORS.blue, [[8, 6], [6, 6], [7, 7]]);
    this.add.text(center[0], center[1], 'HOME', { fontFamily: 'system-ui', fontSize: '17px', fontStyle: 'bold', color: dark ? '#f7f9fc' : '#354052', backgroundColor: dark ? '#172130' : '#ffffff', padding: { x: 4, y: 2 } }).setOrigin(0.5).setDepth(2);
  }

  private drawTriangle(g: Phaser.GameObjects.Graphics, colour: number, cells: number[][]): void {
    const points = cells.map(([r, c]) => this.cellCenter(r, c));
    g.fillStyle(colour, 0.9).fillTriangle(points[0][0], points[0][1], points[1][0], points[1][1], points[2][0], points[2][1]);
  }

  private drawTokens(state: LudoState): void {
    this.tokenHitTargets = [];
    const selected = new Set(this.selectedMoves.map((move) => `${move.colour}:${move.token}`));
    const grouped = new Map<string, Array<{ colour: Colour; token: number; index: number }>>();
    for (const colour of ['red', 'green', 'yellow', 'blue'] as Colour[]) {
      state.tokens[colour].forEach((progress, token) => {
        const [x, y] = this.tokenPosition(colour, token, progress);
        const key = `${Math.round(x)}:${Math.round(y)}`;
        const group = grouped.get(key) ?? [];
        group.push({ colour, token, index: group.length });
        grouped.set(key, group);
      });
    }
    for (const group of grouped.values()) {
      group.forEach(({ colour, token, index }) => {
        const [baseX, baseY] = this.tokenPosition(colour, token, state.tokens[colour][token]);
        const offsets = [[0, 0], [-9, -9], [9, -9], [0, 10]];
        const [dx, dy] = offsets[index] ?? [0, 0];
        const x = baseX + dx; const y = baseY + dy;
        const isLegal = selected.has(`${colour}:${token}`);
        if (isLegal) this.add.circle(x, y, CELL * 0.34, 0x90dfb5, 0.25).setStrokeStyle(5, 0x40b879).setDepth(4);
        const tokenCircle = this.add.circle(x, y, CELL * 0.25, COLORS[colour]).setStrokeStyle(isLegal ? 5 : 3, isLegal ? 0xffffff : (DARK() ? 0xdde6f2 : 0xffffff)).setDepth(5);
        this.add.circle(x - 5, y - 5, CELL * 0.07, 0xffffff, 0.8).setDepth(6);
        tokenCircle.setInteractive(new Phaser.Geom.Circle(0, 0, CELL * 0.28), Phaser.Geom.Circle.Contains);
        this.tokenHitTargets.push({ x, y, colour, token });
      });
    }
  }

  private tokenPosition(colour: Colour, token: number, progress: number): [number, number] {
    let cell: [number, number];
    if (progress === -1) cell = YARDS[colour][token];
    else if (progress <= 51) cell = TRACK[(STARTS[colour] + progress) % 52];
    else if (progress < 56) cell = HOME_PATHS[colour][progress - 52];
    else cell = [7, 7];
    return this.cellCenter(cell[0], cell[1]);
  }

  private cellCenter(row: number, col: number): [number, number] {
    return [(col + 0.5) * CELL, (row + 0.5) * CELL];
  }
}

const game: GameModule = {
  manifest: { slug: 'ludo', name: 'Ludo', description: 'Race your tokens home, capture rivals and choose your dice.', mode: 'turn-based' },
  mount(container, next) { render(container, next); },
  update(next) { if (root) render(root, next); },
  unmount() {
    mountGeneration += 1;
    window.clearTimeout(rollTimer);
    window.clearInterval(rollFaceTimer);
    rolling = false;
    movingToken = null;
    managed?.destroy();
    managed = null;
    scene = null;
    creation = null;
    root = null;
    context = null;
    selectedDie = 0;
  },
};

export default game;
