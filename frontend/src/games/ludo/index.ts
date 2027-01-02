import Phaser from 'phaser';
import { createManagedPhaserGame, type ManagedPhaserGame } from '../../phaser/createGame';
import type { GameContext, GameModule } from '../types';

type Colour = 'red' | 'green' | 'yellow' | 'blue';
interface LudoState {
  round: number;
  status: 'active' | 'completed';
  players: string[];
  player_count: number;
  owners: Record<Colour, string>;
  player_colours: Record<string, Colour[]>;
  configuration: { player_count: number; two_player_mode: string; host_colour: Colour; dice_mode: 'single' | 'double' };
  turn: string;
  turn_index: number;
  tokens: Record<Colour, number[]>;
  dice_values: number[];
  dice_used: boolean[];
  last_roll: { id: number; player_id: string; values: number[]; total: number } | null;
  extra_turn_pending: boolean;
  winner: string | null;
  last_move: { player_id: string; colour: Colour; token: number; die_index: number; steps: number; from: number; to: number; captures: Array<{ colour: Colour; token: number }> } | null;
  move_count: number;
  legal_moves: Array<{ colour: Colour; token: number; die_index: number }>;
  can_roll: boolean;
  safe_squares: number[];
}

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
let submittedRollCount = 0;
let rollTimer = 0;
let rollFaceTimer = 0;
let movingToken: string | null = null;
let deferredContext: GameContext | null = null;
let selectedDie = 0;
let mountGeneration = 0;
let rollFaces = [1, 4];

function render(container: HTMLElement, next: GameContext): void {
  context = next;
  const state = next.gameState as LudoState | null | undefined;
  if (!state || !next.room) {
    container.innerHTML = '<section class="card"><p class="muted">Waiting for Ludo to start…</p></section>';
    return;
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
      const muted = button.getAttribute('aria-pressed') !== 'true';
      button.setAttribute('aria-pressed', String(muted));
      button.setAttribute('aria-label', muted ? 'Unmute sounds' : 'Mute sounds');
      button.textContent = muted ? '♪̸' : '♫';
    });
    container.querySelector<HTMLButtonElement>('#ludo-roll')?.addEventListener('click', beginRoll);
  }
  if (movingToken) {
    const latest = next.gameState as LudoState;
    if (latest.last_move && `${latest.last_move.colour}:${latest.last_move.token}` === movingToken) {
      deferredContext = next;
      return;
    }
    if (next.actionError) {
      scene?.cancelMove();
      movingToken = null;
    }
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
        if (root && context) renderState(root, context, context.gameState as LudoState);
      })
      .finally(() => { creation = null; });
  } else {
    scene?.setContext(next);
  }
}

function renderState(container: HTMLElement, next: GameContext, state: LudoState): void {
  const room = next.room!;
  const playerId = next.playerId ?? '';
  const player = room.players.find((item) => item.id === state.turn);
  const isTurn = state.turn === playerId;
  const waitingDice = state.dice_values.length === 0;
  if (state.legal_moves.length && !state.legal_moves.some((move) => move.die_index === selectedDie)) {
    selectedDie = state.legal_moves[0].die_index;
  }
  const currentMoves = isTurn ? state.legal_moves.filter((move) => move.die_index === selectedDie) : [];
  const playerRail = container.querySelector<HTMLElement>('#ludo-player-rail');
  if (playerRail) {
    playerRail.innerHTML = Array.from({ length: 4 }, (_, index) => {
      const seat = room.players.find((item) => item.slot === index + 1);
      const colours = seat ? (state.player_colours[seat.id] ?? []) : [];
      const active = seat?.id === state.turn && state.status === 'active';
      return `<div class="ludo-player-chip ${active ? 'is-active' : ''} ${seat?.id === playerId ? 'is-self' : ''}"><span class="ludo-player-name">${seat ? escape(seat.nickname) : 'Open'}</span><span class="ludo-player-colours">${colours.length ? colours.map((colour) => `<i class="ludo-colour-dot ${colour}"></i>`).join('') : 'Available'}</span></div>`;
    }).join('');
  }
  const mode = state.configuration.two_player_mode === 'diagonal' && state.player_count === 2 ? 'Diagonal · 8 tokens each' : `${state.player_count} players · 4 tokens each`;
  const modeLabel = container.querySelector<HTMLElement>('#ludo-mode-label');
  if (modeLabel) modeLabel.textContent = `${mode} · ${state.configuration.dice_mode === 'double' ? 'Double dice' : 'Single die'}`;
  const dice = container.querySelector<HTMLElement>('#ludo-dice');
  if (dice) {
    if (state.last_roll) {
      const values = state.last_roll.values;
      dice.innerHTML = `${values.map((value, index) => `<button type="button" class="ludo-die ${state.dice_used[index] ? 'is-used' : ''} ${selectedDie === index && !state.dice_used[index] ? 'is-selected' : ''}" data-die="${index}" ${!state.dice_values.length || state.dice_used[index] || rolling || !isTurn ? 'disabled' : ''} aria-label="Die ${index + 1}: ${value}">${rolling ? rollFaces[index] ?? 1 : value}</button>`).join('')}${values.length === 2 ? `<strong class="ludo-dice-total">= ${values.reduce((sum, value) => sum + value, 0)}</strong>` : ''}`;
    } else {
      const count = state.configuration.dice_mode === 'double' ? 2 : 1;
      dice.innerHTML = Array.from({ length: count }, (_, index) => `<span class="ludo-die ludo-die-placeholder">${rolling ? rollFaces[index] : '–'}</span>`).join('');
    }
    dice.querySelectorAll<HTMLButtonElement>('[data-die]').forEach((button) => button.addEventListener('click', () => {
      selectedDie = Number(button.dataset.die ?? 0);
      renderState(container, context!, context!.gameState as LudoState);
    }));
  }
  const status = container.querySelector<HTMLElement>('#ludo-status');
  const error = container.querySelector<HTMLElement>('#ludo-error');
  const rollButton = container.querySelector<HTMLButtonElement>('#ludo-roll');
  if (state.status === 'completed') {
    if (status) status.textContent = state.winner === playerId ? 'You brought every token home!' : `${player?.nickname ?? 'A player'} wins!`;
    if (rollButton) { rollButton.disabled = true; rollButton.textContent = 'Match complete'; }
  } else {
    if (status) {
      if (rolling) status.textContent = 'Rolling…';
      else if (state.last_roll?.id === submittedRollCount && !state.dice_values.length) status.textContent = 'No legal move · turn passed';
      else if (state.dice_values.length && state.legal_moves.length) status.textContent = isTurn ? `Choose a token · ${state.configuration.dice_mode === 'double' ? 'select either die' : 'your roll is ready'}` : `${player?.nickname ?? 'Opponent'} is choosing a token`;
      else if (isTurn) status.textContent = state.extra_turn_pending ? 'Bonus roll ready' : 'Your turn · roll the dice';
      else status.textContent = `${player?.nickname ?? 'Opponent'} is rolling`;
    }
    if (rollButton) {
      rollButton.disabled = !isTurn || !waitingDice || rolling || !next.sendMove || state.status !== 'active';
      rollButton.textContent = rolling ? 'Rolling…' : isTurn ? (state.extra_turn_pending ? 'Bonus roll' : 'Roll dice') : 'Wait';
    }
  }
  if (error) { error.textContent = next.actionError ?? ''; error.hidden = !next.actionError; }
  scene?.setContext(next, currentMoves);
}

function beginRoll(): void {
  if (!context || rolling) return;
  const state = context.gameState as LudoState;
  if (!state.can_roll || state.turn !== context.playerId) return;
  submittedRollCount = state.last_roll?.id ? state.last_roll.id + 1 : 1;
  rolling = true;
  rollFaces = [Math.floor(Math.random() * 6) + 1, Math.floor(Math.random() * 6) + 1];
  selectedDie = 0;
  if (root) renderState(root, context, state);
  rollFaceTimer = window.setInterval(() => {
    rollFaces = [Math.floor(Math.random() * 6) + 1, Math.floor(Math.random() * 6) + 1];
    if (context && root) renderState(root, context, context.gameState as LudoState);
  }, 72);
  const moveId = context.sendMove?.({ action: 'roll' });
  if (!moveId) {
    clearInterval(rollFaceTimer);
    rolling = false;
    if (context && root) renderState(root, context, context.gameState as LudoState);
    return;
  }
  rollTimer = window.setTimeout(() => {
    clearInterval(rollFaceTimer);
    rolling = false;
    if (context && root) renderState(root, context, context.gameState as LudoState);
  }, window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 40 : 500);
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
  private tokenHitTargets: Array<{ x: number; y: number; colour: Colour; token: number }> = [];
  private themeObserver: MutationObserver | null = null;
  private canvasPointerHandler = (event: PointerEvent) => {
    const bounds = this.game.canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    this.onBoardTap((event.clientX - bounds.left) * S / bounds.width, (event.clientY - bounds.top) * S / bounds.height);
  };

  constructor() { super({ key: 'LudoScene' }); }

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

  setContext(next: GameContext, selectedMoves: Array<{ colour: Colour; token: number; die_index: number }> = []): void {
    this.latest = next;
    this.selectedMoves = selectedMoves;
    const state = next.gameState as LudoState;
    if (!this.sys || !this.scene || !this.scene.isActive()) return;
    const key = `${state.round}:${state.move_count}:${state.turn}:${JSON.stringify(state.tokens)}:${JSON.stringify(state.legal_moves)}:${DARK()}`;
    if (this.lastDrawKey === key) return;
    const hadBoard = Boolean(this.lastDrawKey);
    this.lastDrawKey = key;
    this.children.removeAll(true);
    this.drawBoard();
    this.drawTokens(state);
    if (hadBoard) this.animateOutcome(state);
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
    if (!this.latest || !this.selectedMoves.length || movingToken) return;
    const match = this.tokenHitTargets
      .filter((target) => this.selectedMoves.some((move) => move.colour === target.colour && move.token === target.token))
      .map((target) => ({ target, distance: Math.hypot(target.x - x, target.y - y) }))
      .filter((item) => item.distance <= CELL * 0.62)
      .sort((left, right) => left.distance - right.distance)[0]?.target;
    if (!match) return;
    const state = this.latest.gameState as LudoState;
    const move = this.selectedMoves.find((item) => item.colour === match.colour && item.token === match.token)!;
    const value = state.dice_values[move.die_index];
    const from = state.tokens[move.colour][move.token];
    const to = from === -1 ? 0 : from + value;
    const moveId = this.latest.sendMove?.({ action: 'move', colour: move.colour, token: move.token, die_index: move.die_index });
    if (!moveId) return;
    movingToken = `${move.colour}:${move.token}`;
    this.animateTokenMove(move.colour, move.token, from, to, () => {
      movingToken = null;
      if (deferredContext) {
        const latest = deferredContext;
        deferredContext = null;
        render(root!, latest);
      }
    });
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

  private animateOutcome(state: LudoState): void {
    const move = state.last_move;
    if (!move) return;
    const outcomeKey = `${state.round}:${state.move_count}`;
    if (outcomeKey === this.lastOutcomeKey) return;
    this.lastOutcomeKey = outcomeKey;
    const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 240;
    if (move.captures.length && move.to <= 51) {
      const landing = TRACK[(STARTS[move.colour] + move.to) % 52];
      const [startX, startY] = this.cellCenter(landing[0], landing[1]);
      move.captures.forEach((captured, index) => {
        const [endX, endY] = this.cellCenter(...YARDS[captured.colour][captured.token]);
        const ghost = this.add.circle(startX + index * 3, startY, CELL * 0.23, COLORS[captured.colour]).setStrokeStyle(4, 0xffffff).setDepth(1001);
        this.tweens.add({ targets: ghost, x: endX, y: endY, alpha: 0, duration, ease: 'Sine.easeIn', onComplete: () => ghost.destroy() });
      });
    }
    if (move.to === 56) {
      const [x, y] = this.cellCenter(7, 7);
      const halo = this.add.circle(x, y, CELL * 0.2, COLORS[move.colour], 0.15).setStrokeStyle(7, COLORS[move.colour]).setDepth(1000);
      this.tweens.add({ targets: halo, scale: 2.5, alpha: 0, duration, onComplete: () => halo.destroy() });
    }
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
    deferredContext = null;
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
