import { sharedGameAudio } from '../../phaser/audio';
import { createManagedPhaserGame, type ManagedPhaserGame } from '../../phaser/createGame';
import { escapeHtml } from '../../utils/html';
import type { GameContext, GameModule } from '../types';
import {
  clearMoveTiming,
  createMoveTiming,
  markMoveTiming,
} from '../../services/inputPerformance';

interface ConnectFourState {
  round: number;
  status: 'active' | 'completed';
  board: Array<'red' | 'yellow' | null>;
  marks: Record<string, 'red' | 'yellow'>;
  players: [string, string];
  turn: string | null;
  winner: string | null;
  winning_line: number[] | null;
  is_draw: boolean;
  last_move: {
    row: number;
    column: number;
    index: number;
    mark: 'red' | 'yellow';
    player_id: string;
  } | null;
  move_count: number;
}

const C4_GEOMETRY = {
  width: 840,
  height: 580,
  columns: 7,
  rows: 6,
  left: 40,
  right: 800,
  top: 36,
  bottom: 540,
} as const;

const C4_COLUMN_WIDTH = (C4_GEOMETRY.right - C4_GEOMETRY.left) / C4_GEOMETRY.columns;
const C4_ROW_HEIGHT = (C4_GEOMETRY.bottom - C4_GEOMETRY.top) / C4_GEOMETRY.rows;
const c4ColumnCenter = (column: number): number => C4_GEOMETRY.left + C4_COLUMN_WIDTH * (column + 0.5);
const c4RowCenter = (row: number): number => C4_GEOMETRY.top + C4_ROW_HEIGHT * (row + 0.5);
const c4HitInsets = {
  top: `${(C4_GEOMETRY.top / C4_GEOMETRY.height) * 100}%`,
  right: `${((C4_GEOMETRY.width - C4_GEOMETRY.right) / C4_GEOMETRY.width) * 100}%`,
  bottom: `${((C4_GEOMETRY.height - C4_GEOMETRY.bottom) / C4_GEOMETRY.height) * 100}%`,
  left: `${(C4_GEOMETRY.left / C4_GEOMETRY.width) * 100}%`,
};

let rootEl: HTMLElement | null = null;
let latestContext: GameContext | null = null;
let managedGame: ManagedPhaserGame | null = null;
let sceneApi: {
  updateState: (context: GameContext) => void;
  setHoveredColumn: (column: number | null) => void;
} | null = null;
let creationPromise: Promise<void> | null = null;
let lastSoundSignature = '';
let lastTurnSoundSignature = '';
let optimisticColumn: number | null = null;
let optimisticMoveId: string | null = null;
const audio = sharedGameAudio;

function render(container: HTMLElement, context: GameContext): void {
  latestContext = context;
  let state = context.gameState as ConnectFourState | null | undefined;
  if (!state || !context.room) {
    container.innerHTML = '<section class="card"><p class="muted">Waiting for game to start…</p></section>';
    return;
  }

  if (context.actionError && optimisticMoveId) {
    clearMoveTiming(optimisticMoveId);
    optimisticMoveId = null;
    optimisticColumn = null;
  }

  if (optimisticColumn !== null) {
    if (
      state.last_move?.column === optimisticColumn
      && state.last_move.player_id === context.playerId
      && optimisticMoveId
    ) {
      markMoveTiming(optimisticMoveId, 'reconciledAt');
      clearMoveTiming(optimisticMoveId);
      optimisticMoveId = null;
      optimisticColumn = null;
    } else {
      let row = -1;
      for (let candidate = 5; candidate >= 0; candidate -= 1) {
        const index = candidate * 7 + optimisticColumn;
        if (state.board[index] === null) {
          if (row === -1) row = candidate;
          break;
        }
      }
      const mark = state.marks[context.playerId ?? ''] as 'red' | 'yellow' | undefined;
      if (row >= 0 && mark) {
        const index = row * 7 + optimisticColumn;
        if (state.board[index] === null) {
          const board = [...state.board];
          board[index] = mark;
          state = {
            ...state,
            board,
            last_move: {
              row,
              column: optimisticColumn,
              index,
              mark,
              player_id: context.playerId ?? '',
            },
            move_count: state.move_count + 1,
          };
        } else if (optimisticMoveId) {
          markMoveTiming(optimisticMoveId, 'reconciledAt');
          clearMoveTiming(optimisticMoveId);
          optimisticMoveId = null;
          optimisticColumn = null;
        }
      }
    }
  }

  if (rootEl !== container || !container.querySelector('#c4-status')) {
    rootEl = container;
    mountShell(container, context, state);
  }

  const renderedContext = { ...context, gameState: state };
  updateShell(container, renderedContext, state);
  sceneApi?.updateState(renderedContext);

  if (!managedGame && !creationPromise) {
    creationPromise = ensurePhaserGame(container, latestContext ?? context).finally(() => {
      creationPromise = null;
    });
  }
}

function mountShell(
  container: HTMLElement,
  context: GameContext,
  state: ConnectFourState,
): void {
  const room = context.room!;
  const playerId = context.playerId ?? '';
  const p1 = room.players.find((player) => player.slot === 1);
  const p2 = room.players.find((player) => player.slot === 2);

  container.innerHTML = `
    <section class="c4-card">
      <div class="c4-toolbar">
        <div class="c4-game-mark"><span aria-hidden="true">●</span><span>FOUR IN A ROW</span><span id="c4-round-badge" class="c4-round">ROUND ${state.round}</span></div>
        <button id="c4-mute-btn" type="button" class="c4-mute-btn" aria-label="${audio.isMuted ? 'Unmute sounds' : 'Mute sounds'}" aria-pressed="${audio.isMuted}">
          ${audio.isMuted ? '♪̸' : '♪'}
        </button>
      </div>
      <div class="c4-players">
        ${renderPlayerCard(p1, state, playerId)}
        ${renderPlayerCard(p2, state, playerId)}
      </div>
      <p id="c4-status" class="c4-status" aria-live="polite"></p>
      <p id="c4-action-error" class="error-text" hidden></p>
      <div class="c4-phaser-wrap" aria-label="Connect Four board">
        <div id="c4-phaser-host" class="c4-phaser-host"></div>
        <div id="c4-column-grid" class="c4-column-grid" role="grid" aria-label="Choose a column">
          ${Array.from({ length: 7 }, (_, column) => `
            <button type="button" class="c4-column-button" data-column="${column}" aria-label="Drop disc in column ${column + 1}"></button>
          `).join('')}
        </div>
      </div>
      <div id="c4-rematch-area"></div>
    </section>
  `;

  const columnGrid = container.querySelector<HTMLElement>('#c4-column-grid');
  columnGrid?.style.setProperty('--c4-hit-top', c4HitInsets.top);
  columnGrid?.style.setProperty('--c4-hit-right', c4HitInsets.right);
  columnGrid?.style.setProperty('--c4-hit-bottom', c4HitInsets.bottom);
  columnGrid?.style.setProperty('--c4-hit-left', c4HitInsets.left);

  container.querySelector<HTMLButtonElement>('#c4-mute-btn')?.addEventListener('click', (event) => {
    const button = event.currentTarget as HTMLButtonElement;
    const muted = !audio.isMuted;
    audio.setMuted(muted);
    button.setAttribute('aria-pressed', String(muted));
    button.setAttribute('aria-label', muted ? 'Unmute sounds' : 'Mute sounds');
    button.textContent = muted ? '♪̸' : '♪';
    if (!muted) {
      audio.activate();
      audio.play('button');
    }
  });

  container.querySelectorAll<HTMLButtonElement>('[data-column]').forEach((button) => {
    button.addEventListener('pointerenter', () => {
      const column = Number(button.dataset.column);
      if (Number.isInteger(column)) selectColumn(container, column);
    });
    button.addEventListener('pointerdown', () => {
      const column = Number(button.dataset.column);
      if (!Number.isInteger(column)) return;
      selectColumn(container, column);
    });
    button.addEventListener('pointerleave', () => {
      if (optimisticColumn === null) sceneApi?.setHoveredColumn(null);
    });
    button.addEventListener('click', () => {
      const column = Number(button.dataset.column);
      if (!Number.isInteger(column)) return;
      submitColumn(container, column);
    });
  });
}

function renderPlayerCard(
  player: { id: string; nickname: string } | undefined,
  state: ConnectFourState,
  currentPlayerId: string,
): string {
  if (!player) return '<div class="c4-player"><span class="muted">Waiting…</span></div>';
  const mark = state.marks[player.id];
  const active = state.status === 'active' && state.turn === player.id;
  let result = '';
  if (state.status === 'completed') {
    if (state.is_draw) result = '<span class="badge">Draw</span>';
    else if (state.winner === player.id) result = '<span class="badge badge-ok">Winner</span>';
    else result = '<span class="badge">Lost</span>';
  }
  return `
    <div class="c4-player c4-seat-${mark} ${active ? 'c4-player-active' : ''}">
      <span class="c4-player-disc c4-disc-${mark}"></span>
      <span>
        <strong>${escapeHtml(player.nickname)}</strong>
        ${player.id === currentPlayerId ? '<span class="muted"> (You)</span>' : ''}
        <small class="c4-presence">Ready</small>
      </span>
      ${result}
    </div>
  `;
}

function updateShell(
  container: HTMLElement,
  context: GameContext,
  state: ConnectFourState,
): void {
  const room = context.room!;
  const playerId = context.playerId ?? '';
  const p1 = room.players.find((player) => player.slot === 1);
  const p2 = room.players.find((player) => player.slot === 2);
  const status = container.querySelector<HTMLElement>('#c4-status');
  const roundBadge = container.querySelector<HTMLElement>('#c4-round-badge');
  const actionError = container.querySelector<HTMLElement>('#c4-action-error');

  if (roundBadge) roundBadge.textContent = `ROUND ${state.round}`;
  if (actionError) {
    actionError.textContent = context.actionError ?? '';
    actionError.hidden = !context.actionError;
  }

  let statusText = '';
  let statusClass = '';
  if (state.status === 'active') {
    if (context.connectionStatus !== 'connected') {
      statusText = 'Reconnecting to match…';
      statusClass = 'status-warn';
    } else if (state.turn === playerId) {
      statusText = context.pendingMoveIds?.length ? 'Move being placed…' : `Your turn — choose a column`;
      statusClass = 'status-turn';
    } else {
      const opponent = state.turn === p1?.id ? p1 : p2;
      statusText = `${opponent?.nickname ?? 'Opponent'}'s turn`;
    }
  } else if (state.is_draw) {
    statusText = 'Draw — the board is full!';
    statusClass = 'status-draw';
  } else if (state.winner === playerId) {
    statusText = 'Victory — four connected!';
    statusClass = 'status-victory';
  } else {
    const winner = room.players.find((player) => player.id === state.winner);
    statusText = `${winner?.nickname ?? 'Opponent'} wins — four connected`;
    statusClass = 'status-defeat';
  }

  if (status) {
    status.textContent = statusText;
    status.className = `c4-status${statusClass ? ` ${statusClass}` : ''}`;
  }

  const isMyTurn =
    state.status === 'active'
    && state.turn === playerId
    && context.connectionStatus === 'connected'
    && !context.pendingMoveIds?.length
    && optimisticColumn === null;

  container.querySelectorAll<HTMLButtonElement>('[data-column]').forEach((button) => {
    const column = Number(button.dataset.column);
    button.disabled = !isMyTurn || isColumnFull(state, column);
  });

  container.querySelectorAll<HTMLElement>('.c4-player').forEach((card, index) => {
    const player = index === 0 ? p1 : p2;
    card.classList.toggle('c4-player-active', state.turn === player?.id);
    const connected = player ? (player.id === playerId
      ? context.connectionStatus === 'connected'
      : context.connectedPlayerIds?.has(player.id) ?? true) : false;
    card.classList.toggle('c4-player-away', Boolean(player && !connected));
    const presence = card.querySelector<HTMLElement>('.c4-presence');
    if (presence) presence.textContent = player ? (connected ? 'Ready' : 'Reconnecting') : 'Waiting';
  });

  if (!isMyTurn) {
    sceneApi?.setHoveredColumn(null);
    container.querySelectorAll<HTMLButtonElement>('.c4-column-selected').forEach((button) => {
      button.classList.remove('c4-column-selected');
    });
  }

  renderRematch(container, context, state);
  playStateSound(context, state);
}

function isColumnFull(state: ConnectFourState, column: number): boolean {
  return state.board[column] !== null;
}

function selectColumn(container: HTMLElement, column: number): void {
  const context = latestContext;
  const state = context?.gameState as ConnectFourState | null | undefined;
  if (!context || !state || !canDropInColumn(context, state, column)) {
    sceneApi?.setHoveredColumn(null);
    return;
  }
  container.querySelectorAll<HTMLButtonElement>('[data-column]').forEach((button) => {
    button.classList.toggle('c4-column-selected', Number(button.dataset.column) === column);
  });
  sceneApi?.setHoveredColumn(column);
}

function submitColumn(container: HTMLElement, column: number): void {
  const context = latestContext;
  const state = context?.gameState as ConnectFourState | null | undefined;
  if (!context || !state || !canDropInColumn(context, state, column)) {
    container.querySelectorAll<HTMLButtonElement>('[data-column]').forEach((button) => {
      button.classList.remove('c4-column-selected');
    });
    return;
  }

  const playerId = context.playerId ?? '';
  const mark = state.marks[playerId];
  if (!mark) return;
  let row = C4_GEOMETRY.rows - 1;
  while (row >= 0 && state.board[row * C4_GEOMETRY.columns + column] !== null) row -= 1;
  if (row < 0) return;

  const index = row * C4_GEOMETRY.columns + column;
  const board = [...state.board];
  board[index] = mark;
  const optimisticState: ConnectFourState = {
    ...state,
    board,
    last_move: { row, column, index, mark, player_id: playerId },
    move_count: state.move_count + 1,
  };
  const localPendingId = `local-c4-${Date.now()}`;
  optimisticColumn = column;
  optimisticMoveId = localPendingId;
  sceneApi?.setHoveredColumn(null);

  const optimisticContext: GameContext = {
    ...context,
    gameState: optimisticState,
    pendingMoveIds: [...(context.pendingMoveIds ?? []), localPendingId],
    actionError: null,
  };
  container.querySelectorAll<HTMLButtonElement>('.c4-column-selected').forEach((button) => {
    button.classList.remove('c4-column-selected');
  });
  latestContext = optimisticContext;
  updateShell(container, optimisticContext, optimisticState);
  sceneApi?.updateState(optimisticContext);
  audio.activate();
  audio.play('move');
  const moveId = latestContext?.sendMove?.({ column });
  if (!moveId) {
    if (optimisticMoveId === localPendingId) {
      latestContext = context;
      optimisticColumn = null;
      optimisticMoveId = null;
      render(container, latestContext ?? context);
    }
    return;
  }
  if (optimisticMoveId !== localPendingId) return;
  optimisticMoveId = moveId;
  createMoveTiming(moveId);
  markMoveTiming(moveId, 'visibleFeedbackAt');
  markMoveTiming(moveId, 'sentAt');
}

function canDropInColumn(context: GameContext, state: ConnectFourState, column: number): boolean {
  return Number.isInteger(column)
    && column >= 0
    && column < C4_GEOMETRY.columns
    && state.status === 'active'
    && state.turn === context.playerId
    && context.connectionStatus === 'connected'
    && !context.pendingMoveIds?.length
    && optimisticColumn === null
    && !isColumnFull(state, column);
}

function renderRematch(
  container: HTMLElement,
  context: GameContext,
  state: ConnectFourState,
): void {
  const area = container.querySelector<HTMLElement>('#c4-rematch-area');
  if (!area) return;
  if (state.status !== 'completed') {
    area.innerHTML = '';
    return;
  }

  const room = context.room!;
  const playerId = context.playerId ?? '';
  const requester = room.rematch?.requested_by ?? null;
  const connected = context.connectionStatus === 'connected';
  if (!requester) {
    area.innerHTML = `
      <div class="actions">
        <button id="c4-rematch-request" type="button" class="btn" ${connected ? '' : 'disabled'}>Request Rematch</button>
      </div>
    `;
    area.querySelector<HTMLButtonElement>('#c4-rematch-request')?.addEventListener('click', () => {
      latestContext?.requestRematch?.();
    });
  } else if (requester === playerId) {
    area.innerHTML = '<p class="muted">Rematch requested. Waiting for opponent…</p>';
  } else {
    area.innerHTML = `
      <div class="stack">
        <p><strong>${escapeHtml(context.rematchNotice ?? 'Opponent wants a rematch!')}</strong></p>
        <div class="actions">
          <button id="c4-rematch-accept" type="button" class="btn" ${connected ? '' : 'disabled'}>Accept Rematch</button>
          <button id="c4-rematch-decline" type="button" class="btn btn-secondary" ${connected ? '' : 'disabled'}>Decline</button>
        </div>
      </div>
    `;
    area.querySelector<HTMLButtonElement>('#c4-rematch-accept')?.addEventListener('click', () => {
      latestContext?.acceptRematch?.();
    });
    area.querySelector<HTMLButtonElement>('#c4-rematch-decline')?.addEventListener('click', () => {
      latestContext?.declineRematch?.();
    });
  }
}

function playStateSound(context: GameContext, state: ConnectFourState): void {
  const turnSignature = `${state.round}:${state.turn}:${state.status}`;
  if (state.status === 'active' && turnSignature !== lastTurnSoundSignature) {
    if (lastTurnSoundSignature && state.round !== Number(lastTurnSoundSignature.split(':')[0])) audio.play('game_start');
    else audio.play('turn');
    lastTurnSoundSignature = turnSignature;
  }
  if (!state.last_move && state.status !== 'completed') return;
  const signature = `${state.round}:${state.move_count}:${state.status}:${state.winner ?? ''}:${state.is_draw}`;
  if (signature === lastSoundSignature) return;
  lastSoundSignature = signature;

  if (state.status === 'completed') {
    audio.play(state.is_draw ? 'draw' : state.winner === context.playerId ? 'win' : 'lose');
  } else if (state.last_move) {
    if (state.last_move.player_id !== context.playerId) audio.play('opponent_move');
  }
}

async function ensurePhaserGame(container: HTMLElement, context: GameContext): Promise<void> {
  const host = container.querySelector<HTMLElement>('#c4-phaser-host');
  if (!host) return;
  const PhaserModule = await import('phaser');
  const Phaser = PhaserModule.default;
  let contextRef = context;

  class ConnectFourScene extends Phaser.Scene {
    private signature = '';
    private lastAnimatedMoveKey = '';
    private hoveredColumn: number | null = null;
    private hoverMarker: Phaser.GameObjects.Rectangle | null = null;
    private get reducedMotion(): boolean { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; }

    constructor() {
      super({ key: 'ConnectFourScene' });
    }

    create(): void {
      this.updateState(contextRef);
    }

    updateState(nextContext: GameContext): void {
      contextRef = nextContext;
      const state = nextContext.gameState as ConnectFourState | null | undefined;
      if (!state) return;

      if (this.hoveredColumn !== null && !canDropInColumn(nextContext, state, this.hoveredColumn)) {
        this.clearColumnHighlight();
      }
      const signature = `${state.round}:${state.move_count}:${state.status}:${state.winner ?? ''}:${state.is_draw}:${JSON.stringify(state.winning_line)}:${document.documentElement.dataset.theme}`;
      if (signature === this.signature) return;
      this.signature = signature;
      this.hoveredColumn = null;
      this.hoverMarker = null;
      this.tweens.killAll();
      this.children.getAll().forEach((object) => object.destroy());

      const dark = document.documentElement.dataset.theme === 'dark';
      const frame = dark ? 0x142744 : 0x164b9a;
      const boardColor = dark ? 0x285da8 : 0x2875d2;
      const rim = dark ? 0x4d80c1 : 0x75b7f2;
      const hole = dark ? 0x101b2c : 0x174375;
      const winning = new Set(state.winning_line ?? []);

      this.add.rectangle(420, 290, 840, 580, dark ? 0x172130 : 0xe8f0fa);
      this.add.rectangle(420, 298, 792, 536, dark ? 0x0b1728 : 0xb8c8dc).setStrokeStyle(3, dark ? 0x263a55 : 0xc7d4e4);
      this.add.rectangle(420, 284, 780, 520, frame).setStrokeStyle(3, rim);
      this.add.rectangle(420, 280, 764, 504, boardColor);
      this.add.rectangle(420, 37, 752, 10, rim, 0.65);
      for (const x of [52, 788]) {
        this.add.circle(x, 50, 5, dark ? 0x86a9d3 : 0xc6e3ff).setStrokeStyle(2, dark ? 0x17365e : 0x2c68ad);
        this.add.circle(x, 530, 5, dark ? 0x86a9d3 : 0xc6e3ff).setStrokeStyle(2, dark ? 0x17365e : 0x2c68ad);
      }

      for (let row = 0; row < 6; row += 1) {
        for (let column = 0; column < 7; column += 1) {
          const index = row * 7 + column;
          const x = c4ColumnCenter(column);
          const y = c4RowCenter(row);
          const mark = state.board[index];
          const isWinning = winning.has(index);

          this.add.circle(x, y + 3, 37, dark ? 0x0b1728 : 0x1a4d8c);
          this.add.circle(x, y, 36, hole, 1)
            .setStrokeStyle(2, rim);
          this.add.circle(x, y, 30, dark ? 0x0d1a2a : 0x123a69, 0.52);

          if (mark) {
            const color = mark === 'red' ? (dark ? 0xf05c60 : 0xe94f52) : (dark ? 0xffd34f : 0xf5bf32);
            const rimColor = mark === 'red' ? 0xa92e39 : 0xb97c1e;
            const highlight = mark === 'red' ? 0xffaaa0 : 0xffed9a;
            const disc = this.add.container(x, c4RowCenter(-0.5));
            disc.add([
              this.add.circle(0, 0, 31, rimColor, 1).setStrokeStyle(2, highlight),
              this.add.circle(0, 0, 26, color, 1),
              this.add.ellipse(-7, -10, 22, 8, highlight, 0.64),
            ]);

            const moveKey = state.last_move
              ? `${state.round}:${state.move_count}:${state.last_move.index}:${state.last_move.player_id}`
              : '';
            if (!this.reducedMotion && state.last_move?.index === index && moveKey !== this.lastAnimatedMoveKey) {
              this.lastAnimatedMoveKey = moveKey;
              this.tweens.add({
                targets: disc,
                y,
                duration: 340,
                ease: 'Bounce.Out',
              });
            } else {
              disc.setY(y);
            }
            if (isWinning) {
              this.tweens.add({
                targets: disc,
                scale: { from: 1, to: 1.07 },
                yoyo: true,
                repeat: -1,
                duration: 780,
              });
            }
          }
        }
      }

      if (state.status === 'completed' && state.winning_line) {
        this.drawWinningLine(state.winning_line);
        if (state.winner) {
          this.createWinCelebration();
        } else if (state.is_draw) {
          this.createDrawCelebration();
        }
      }

    }

    setHoveredColumn(column: number | null): void {
      this.clearColumnHighlight();
      if (column === null) return;

      const context = contextRef;
      const state = context.gameState as ConnectFourState | null | undefined;
      if (!state || !canDropInColumn(context, state, column)) return;

      const mark = state.marks[context.playerId ?? ''];
      if (!mark) return;
      const dark = document.documentElement.dataset.theme === 'dark';
      const color = mark === 'red'
        ? (dark ? 0xf05c60 : 0xe94f52)
        : (dark ? 0xffd34f : 0xf5bf32);
      this.hoveredColumn = column;
      this.hoverMarker = this.add.rectangle(
        c4ColumnCenter(column),
        C4_GEOMETRY.top - 5,
        C4_COLUMN_WIDTH * 0.68,
        12,
        color,
      ).setStrokeStyle(2, color);
      this.hoverMarker.setDepth(10_000);
    }

    private clearColumnHighlight(): void {
      if (this.hoverMarker) {
        this.hoverMarker.destroy();
        this.hoverMarker = null;
      }
      this.hoveredColumn = null;
    }

    private drawWinningLine(line: number[]): void {
      if (this.reducedMotion) return;
      const points = line.map((index) => ({
        x: c4ColumnCenter(index % C4_GEOMETRY.columns),
        y: c4RowCenter(Math.floor(index / C4_GEOMETRY.columns)),
      }));
      const graphics = this.add.graphics();
      graphics.setAlpha(0).lineStyle(12, 0xffffff, 0.95);
      graphics.beginPath();
      graphics.moveTo(points[0].x, points[0].y);
      graphics.lineTo(points[3].x, points[3].y);
      graphics.strokePath();
      this.tweens.add({
        targets: graphics,
        alpha: 1,
        duration: 450,
        ease: 'Cubic.Out',
      });
    }

    private createWinCelebration(): void {
      if (this.reducedMotion) return;
      for (let index = 0; index < 16; index += 1) {
        const particle = this.add.rectangle(
          C4_GEOMETRY.width / 2 + (Math.random() - 0.5) * 500,
          520,
          9,
          14,
          [0xfacc15, 0xef4444, 0x93c5fd, 0xffffff][index % 4],
        );
        this.tweens.add({
          targets: particle,
          y: 120 + Math.random() * 220,
          x: particle.x + (Math.random() - 0.5) * 220,
          angle: 540,
          alpha: 0,
          duration: 850 + Math.random() * 400,
          onComplete: () => particle.destroy(),
        });
      }
    }

    private createDrawCelebration(): void {
      if (this.reducedMotion) return;
      const ring = this.add.circle(420, 290, 220, 0xffffff, 0.06);
      this.tweens.add({
        targets: ring,
        scale: 1.12,
        alpha: 0,
        duration: 700,
        onComplete: () => ring.destroy(),
      });
    }
  }

  const result = await createManagedPhaserGame({
    parent: host,
    width: C4_GEOMETRY.width,
    height: C4_GEOMETRY.height,
    scene: ConnectFourScene,
    backgroundColor: '#171a23',
  });

  if (rootEl !== container) {
    result.destroy();
    return;
  }
  managedGame = result;
  sceneApi = {
    updateState: (nextContext) => {
      const scene = result.game.scene.getScene('ConnectFourScene') as
        | ConnectFourScene
        | undefined;
      scene?.updateState(nextContext);
    },
    setHoveredColumn: (column) => {
      const scene = result.game.scene.getScene('ConnectFourScene') as
        | ConnectFourScene
        | undefined;
      scene?.setHoveredColumn(column);
    },
  };
  sceneApi.updateState(latestContext ?? context);
}

const connectFourModule: GameModule = {
  manifest: {
    slug: 'connect-four',
    name: 'Connect Four',
    description: 'Drop discs to align four in a row.',
    mode: 'turn-based',
  },
  mount(container: HTMLElement, context: GameContext): void {
    render(container, context);
  },
  update(context: GameContext): void {
    if (rootEl) render(rootEl, context);
  },
  unmount(): void {
    managedGame?.destroy();
    managedGame = null;
    sceneApi = null;
    creationPromise = null;
    lastSoundSignature = '';
    lastTurnSoundSignature = '';
    audio.destroy();
    rootEl = null;
    latestContext = null;
  },
};

export default connectFourModule;
