import { sharedGameAudio } from '../../phaser/audio';
import { tweenInScale } from '../../phaser/animations';
import { createManagedPhaserGame, type ManagedPhaserGame } from '../../phaser/createGame';
import { escapeHtml } from '../../utils/html';
import type { GameContext, GameModule } from '../types';
import {
  clearMoveTiming,
  createMoveTiming,
  markMoveTiming,
} from '../../services/inputPerformance';

interface TicTacToeState {
  round: number;
  status: 'active' | 'completed';
  board: Array<'X' | 'O' | null>;
  marks: Record<string, 'X' | 'O'>;
  players: [string, string];
  turn: string | null;
  winner: string | null;
  winning_line: number[] | null;
  is_draw: boolean;
  last_move: { cell: number; mark: 'X' | 'O'; player_id: string } | null;
  move_count: number;
}

let rootEl: HTMLElement | null = null;
let latestContext: GameContext | null = null;
let managedGame: ManagedPhaserGame | null = null;
let sceneApi: {
  updateState: (context: GameContext) => void;
} | null = null;
let creationPromise: Promise<void> | null = null;
let mountedSignature = '';
let shellSignature = '';
const audio = sharedGameAudio;
let lastSoundSignature = '';
let lastTurnSoundSignature = '';
let lastRound = 1;
let optimisticCell: number | null = null;
let optimisticMoveId: string | null = null;

function render(container: HTMLElement, context: GameContext): void {
  latestContext = context;
  let state = context.gameState as TicTacToeState | null | undefined;
  const room = context.room;

  if (!state || !room) {
    if (rootEl !== container || !container.querySelector('#ttt-status')) {
      rootEl = container;
      container.innerHTML = `
        <section class="card">
          <p class="muted">Waiting for game to start…</p>
        </section>
      `;
    }
    return;
  }

  if (context.actionError && optimisticMoveId) {
    optimisticCell = null;
    clearMoveTiming(optimisticMoveId);
    optimisticMoveId = null;
  }
  if (optimisticCell !== null) {
    const mark = state.marks[context.playerId ?? ''] as 'X' | 'O' | undefined;
    if (state.board[optimisticCell] === null) {
      const board = [...state.board];
      board[optimisticCell] = mark ?? null;
      state = {
        ...state,
        board,
        last_move: mark
          ? {
              cell: optimisticCell,
              mark,
              player_id: context.playerId ?? '',
            }
          : state.last_move,
        move_count: state.move_count + 1,
      };
    } else if (optimisticMoveId) {
      markMoveTiming(optimisticMoveId, 'reconciledAt');
      clearMoveTiming(optimisticMoveId);
      optimisticMoveId = null;
      optimisticCell = null;
    }
  }

  if (rootEl !== container) {
    rootEl = container;
    mountShell(container, context, state);
  }

  const renderedContext = { ...context, gameState: state };
  updateShell(container, renderedContext, state);
  sceneApi?.updateState(renderedContext);

  if (!managedGame && !creationPromise) {
    creationPromise = ensurePhaserGame(container, context).finally(() => {
      creationPromise = null;
    });
  }
}

function mountShell(
  container: HTMLElement,
  context: GameContext,
  state: TicTacToeState,
): void {
  const room = context.room!;
  const playerId = context.playerId ?? '';
  const p1 = room.players.find((player) => player.slot === 1);
  const p2 = room.players.find((player) => player.slot === 2);

  container.innerHTML = `
    <section class="card ttt-phaser-card stack">
      <div class="ttt-toolbar">
        <button id="ttt-mute-btn" type="button" class="ttt-mute-btn" aria-label="${audio.isMuted ? 'Unmute sounds' : 'Mute sounds'}" aria-pressed="${audio.isMuted}">
          ${audio.isMuted ? 'Sound off' : 'Sound on'}
        </button>
      </div>
      <div class="ttt-players">
        ${renderPlayerCard(p1, state, playerId, state.turn === p1?.id)}
        ${renderPlayerCard(p2, state, playerId, state.turn === p2?.id)}
      </div>
      <div class="row-between">
        <p id="ttt-status" class="status-banner" style="flex:1"></p>
        <span id="ttt-round" class="badge">Round ${state.round}</span>
      </div>
      <p id="ttt-action-error" class="error-text" hidden></p>
      <div class="ttt-phaser-wrap" aria-label="Tic Tac Toe board">
        <div id="ttt-phaser-host" class="ttt-phaser-host"></div>
        <div id="ttt-accessible-grid" class="ttt-accessible-grid" role="grid" aria-label="Tic Tac Toe board">
          ${Array.from({ length: 9 }, (_, cell) => `
            <button type="button" class="ttt-accessible-cell" data-cell="${cell}" aria-label="Cell ${cell + 1}" tabindex="0"></button>
          `).join('')}
        </div>
      </div>
      <div id="ttt-rematch-area"></div>
    </section>
  `;

  container.querySelector<HTMLButtonElement>('#ttt-mute-btn')?.addEventListener('click', (event) => {
    const button = event.currentTarget as HTMLButtonElement;
    const muted = !audio.isMuted;
    audio.setMuted(muted);
    button.textContent = muted ? 'Sound off' : 'Sound on';
    button.setAttribute('aria-label', muted ? 'Unmute sounds' : 'Mute sounds');
    button.setAttribute('aria-pressed', String(muted));
    if (!muted) {
      audio.activate();
      audio.play('button');
    }
  });

  container.querySelectorAll<HTMLButtonElement>('[data-cell]').forEach((button) => {
    button.addEventListener('click', () => {
      const cell = Number(button.dataset.cell);
      if (Number.isInteger(cell)) {
        const context = latestContext;
        const state = context?.gameState as TicTacToeState | null | undefined;
        if (
          !context
          || !state
          || state.status !== 'active'
          || state.turn !== context.playerId
          || state.board[cell] !== null
          || optimisticMoveId
        ) return;
        audio.activate();
        audio.play('accepted');
        const inputReceivedAt = performance.now();
        optimisticCell = cell;
        button.dataset.optimistic = state.marks[context.playerId ?? ''] ?? 'X';
        button.classList.add('ttt-optimistic-cell');
        const visibleFeedbackAt = performance.now();
        const moveId = context.sendMove?.({ cell });
        if (!moveId) {
          optimisticCell = null;
          delete button.dataset.optimistic;
          button.classList.remove('ttt-optimistic-cell');
          return;
        }
        optimisticMoveId = moveId;
        createMoveTiming(moveId);
        markMoveTiming(moveId, 'visibleFeedbackAt');
        markMoveTiming(moveId, 'sentAt');
        (window as Window & {
          __playmateInputMetrics?: Record<string, number>;
        }).__playmateInputMetrics = {
          inputReceivedAt,
          visibleFeedbackAt,
          sentAt: performance.now(),
        };
      }
    });
  });
}

function renderPlayerCard(
  player: { id: string; nickname: string } | undefined,
  state: TicTacToeState,
  currentPlayerId: string,
  active: boolean,
): string {
  if (!player) {
    return '<div class="ttt-player"><span class="muted">Waiting for player…</span></div>';
  }
  const mark = state.marks[player.id] ?? '?';
  let result = '';
  if (state.status === 'completed') {
    if (state.is_draw) result = '<span class="badge">Draw</span>';
    else if (state.winner === player.id) result = '<span class="badge badge-ok">Winner</span>';
    else result = '<span class="badge">Lost</span>';
  }
  return `
    <div class="ttt-player ${active ? 'ttt-player-active' : ''}">
      <span class="ttt-badge ${mark === 'X' ? 'ttt-badge-x' : 'ttt-badge-o'}">${mark}</span>
      <span>
        <strong>${escapeHtml(player.nickname)}</strong>
        ${player.id === currentPlayerId ? '<span class="muted"> (You)</span>' : ''}
      </span>
      ${result}
    </div>
  `;
}

function updateShell(
  container: HTMLElement,
  context: GameContext,
  state: TicTacToeState,
): void {
  const room = context.room!;
  const playerId = context.playerId ?? '';
  const p1 = room.players.find((player) => player.slot === 1);
  const p2 = room.players.find((player) => player.slot === 2);
  const status = container.querySelector<HTMLElement>('#ttt-status');
  const round = container.querySelector<HTMLElement>('#ttt-round');
  const actionError = container.querySelector<HTMLElement>('#ttt-action-error');
  const rematchArea = container.querySelector<HTMLElement>('#ttt-rematch-area');
  const connected = context.connectionStatus === 'connected';

  const myMark = state.marks[playerId] ?? '?';
  let statusText = '';
  let statusReady = false;
  let statusTone = '';
  if (state.status === 'active') {
    if (!connected) {
      statusText = 'Reconnecting to match…';
      statusTone = 'status-warn';
    } else if (state.turn === playerId) {
      statusText = `Your turn (${myMark})`;
      statusReady = true;
      statusTone = 'status-turn';
    } else {
      const turnPlayer = state.turn === p1?.id ? p1 : p2;
      const opponentMark = state.marks[state.turn ?? ''] ?? '';
      statusText = `${turnPlayer?.nickname ?? 'Opponent'}'s turn (${opponentMark})`;
    }
  } else if (state.is_draw) {
    statusText = 'Draw — well played!';
    statusTone = 'status-draw';
  } else if (state.winner === playerId) {
    statusText = 'Victory — you won!';
    statusReady = true;
    statusTone = 'status-victory';
  } else {
    const winner = room.players.find((player) => player.id === state.winner);
    statusText = `${winner?.nickname ?? 'Opponent'} wins — good match!`;
    statusTone = 'status-defeat';
  }

  if (status) {
    status.textContent = statusText;
    status.className = `status-banner${statusReady ? ' status-ready' : ''}${statusTone ? ` ${statusTone}` : ''}`;
  }
  if (round) round.textContent = `Round ${state.round}`;
  if (state.round > lastRound) {
    audio.activate();
    audio.play('rematch');
  }
  lastRound = state.round;
  if (actionError) {
    actionError.textContent = context.actionError ?? '';
    actionError.hidden = !context.actionError;
  }

  const isMyTurn = state.status === 'active' && state.turn === playerId && connected;
  container.querySelectorAll<HTMLButtonElement>('[data-cell]').forEach((button) => {
    const cell = Number(button.dataset.cell);
    const occupied = state.board[cell] !== null;
    button.disabled = !isMyTurn || occupied;
    if (optimisticCell === cell) {
      button.dataset.optimistic =
        state.marks[playerId] ?? 'X';
      button.classList.add('ttt-optimistic-cell');
    } else {
      delete button.dataset.optimistic;
      button.classList.remove('ttt-optimistic-cell');
    }
  });

  renderRematchArea(rematchArea, context, state);
  updatePlayerCards(container, context, state);
  playStateSound(context, state);

  const signature = `${state.round}:${state.move_count}:${state.status}:${state.winner ?? ''}:${state.is_draw}`;
  if (mountedSignature !== signature) {
    mountedSignature = signature;
  }
  const shell = `${statusText}:${context.pendingRematch}:${context.actionError ?? ''}:${room.rematch?.requested_by ?? ''}`;
  if (shell !== shellSignature) shellSignature = shell;
}

function updatePlayerCards(
  container: HTMLElement,
  context: GameContext,
  state: TicTacToeState,
): void {
  const room = context.room!;
  const cards = container.querySelectorAll<HTMLElement>('.ttt-player');
  const slots = [
    room.players.find((player) => player.slot === 1),
    room.players.find((player) => player.slot === 2),
  ];
  cards.forEach((card, index) => {
    const player = slots[index];
    card.classList.toggle('ttt-player-active', state.turn === player?.id);
  });
}

function renderRematchArea(
  area: HTMLElement | null,
  context: GameContext,
  state: TicTacToeState,
): void {
  if (!area) return;
  if (state.status !== 'completed') {
    area.innerHTML = '';
    return;
  }

  const room = context.room!;
  const playerId = context.playerId ?? '';
  const requester = room.rematch?.requested_by ?? null;
  const connected = context.connectionStatus === 'connected';
  const disabled = !connected || Boolean(context.pendingRematch);

  if (!requester) {
    area.innerHTML = `
      <div class="actions">
        <button id="ttt-rematch-req" type="button" class="btn" ${disabled ? 'disabled' : ''}>Request Rematch</button>
      </div>
    `;
  } else if (requester === playerId) {
    area.innerHTML = '<p class="muted">Rematch requested. Waiting for opponent…</p>';
  } else {
    area.innerHTML = `
      <div class="stack">
        <p><strong>${escapeHtml(context.rematchNotice ?? 'Opponent wants a rematch!')}</strong></p>
        <div class="actions">
          <button id="ttt-rematch-accept" type="button" class="btn" ${disabled ? 'disabled' : ''}>Accept Rematch</button>
          <button id="ttt-rematch-decline" type="button" class="btn btn-secondary" ${disabled ? 'disabled' : ''}>Decline</button>
        </div>
      </div>
    `;
  }

  area.querySelector<HTMLButtonElement>('#ttt-rematch-req')?.addEventListener('click', () => {
    audio.activate();
    audio.play('rematch');
    latestContext?.requestRematch?.();
  });
  area.querySelector<HTMLButtonElement>('#ttt-rematch-accept')?.addEventListener('click', () => {
    audio.activate();
    audio.play('rematch');
    latestContext?.acceptRematch?.();
  });
  area.querySelector<HTMLButtonElement>('#ttt-rematch-decline')?.addEventListener('click', () => {
    latestContext?.declineRematch?.();
  });
}

function playStateSound(context: GameContext, state: TicTacToeState): void {
  const turnSignature = `${state.round}:${state.turn}:${state.status}`;
  if (state.status === 'active' && turnSignature !== lastTurnSoundSignature) {
    if (lastTurnSoundSignature && state.round !== Number(lastTurnSoundSignature.split(':')[0])) audio.play('game_start');
    else audio.play('turn');
    lastTurnSoundSignature = turnSignature;
  }
  if (!state.last_move && state.status !== 'completed') return;
  const signature = `${state.round}:${state.move_count}:${state.status}:${state.winner ?? ''}:${state.is_draw}`;
  if (lastSoundSignature === signature) return;
  lastSoundSignature = signature;

  if (state.status === 'completed') {
    audio.play(
      state.is_draw
        ? 'draw'
        : state.winner === context.playerId
          ? 'win'
          : 'lose',
    );
  } else if (state.last_move && state.last_move.player_id !== context.playerId) {
    audio.play(
      'opponent_move',
    );
  }
}

async function ensurePhaserGame(
  container: HTMLElement,
  context: GameContext,
): Promise<void> {
  const host = container.querySelector<HTMLElement>('#ttt-phaser-host');
  if (!host) return;

  const PhaserModule = await import('phaser');
  const Phaser = PhaserModule.default;
  let contextRef: GameContext = context;

  class TicTacToeScene extends Phaser.Scene {
    private signature = '';
    private celebrationSignature = '';
    private pieces: Phaser.GameObjects.Container[] = [];
    private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    constructor() {
      super({ key: 'TicTacToeScene' });
    }

    create(): void {
      this.add.rectangle(270, 270, 540, 540, 0x171a23).setOrigin(0.5);
      this.updateState(contextRef);
    }

    updateState(nextContext: GameContext): void {
      contextRef = nextContext;
      const state = nextContext.gameState as TicTacToeState | null | undefined;
      if (!state) return;

      const signature = `${state.round}:${state.move_count}:${state.status}:${state.winner ?? ''}:${state.is_draw}:${nextContext.connectionStatus ?? ''}`;
      if (signature === this.signature) return;
      this.signature = signature;

      this.children.getAll().forEach((object) => object.destroy());
      this.pieces = [];

      this.add.rectangle(270, 270, 540, 540, 0x171a23).setOrigin(0.5);
      this.add.rectangle(270, 270, 480, 480, 0x1d2130, 1)
        .setOrigin(0.5)
        .setStrokeStyle(3, 0x30364a);

      const winning = new Set(state.winning_line ?? []);
      const lastCell = state.last_move?.cell ?? -1;
      const isMyTurn =
        state.status === 'active'
        && state.turn === nextContext.playerId
        && nextContext.connectionStatus === 'connected';

      for (let index = 0; index < 9; index += 1) {
        const row = Math.floor(index / 3);
        const col = index % 3;
        const x = 120 + col * 150;
        const y = 120 + row * 150;
        const cellMark = state.board[index];

        const fill = winning.has(index)
          ? 0x18372a
          : lastCell === index
            ? 0x252a3d
            : 0x11141d;
        const cell = this.add.rectangle(x, y, 138, 138, fill, 1)
          .setOrigin(0.5)
          .setStrokeStyle(winning.has(index) ? 4 : lastCell === index ? 3 : 2, winning.has(index) ? 0x4ade80 : lastCell === index ? 0xf59e0b : 0x343a4d);

        if (isMyTurn && cellMark === null) {
          cell.setInteractive({ useHandCursor: true });
          cell.on('pointerover', () => {
            if (!this.reducedMotion) {
              this.tweens.add({ targets: cell, scale: 0.96, duration: 100, ease: 'Cubic.Out' });
            }
          });
          cell.on('pointerout', () => {
            if (!this.reducedMotion) {
              this.tweens.add({ targets: cell, scale: 1, duration: 100, ease: 'Cubic.Out' });
            }
          });
          cell.on('pointerdown', () => {
            if (!this.reducedMotion) cell.setScale(0.92);
          });
          cell.on('pointerup', () => {
            if (!this.reducedMotion) cell.setScale(1);
            const state = nextContext.gameState as TicTacToeState | null | undefined;
            if (
              !state
              || state.status !== 'active'
              || state.turn !== nextContext.playerId
              || state.board[index] !== null
              || optimisticMoveId
            ) return;
            audio.activate();
            audio.play('accepted');
            optimisticCell = index;
            const moveId = nextContext.sendMove?.({ cell: index });
            if (!moveId) {
              optimisticCell = null;
              return;
            }
            optimisticMoveId = moveId;
            createMoveTiming(moveId);
            markMoveTiming(moveId, 'visibleFeedbackAt');
            markMoveTiming(moveId, 'sentAt');
          });
        }

        if (cellMark) {
          const piece = this.add.container(x, y).setAlpha(0);
          if (cellMark === 'X') {
            const xMark = this.add.graphics();
            xMark.lineStyle(14, 0x818cf8, 1);
            xMark.beginPath();
            xMark.moveTo(-42, -42);
            xMark.lineTo(42, 42);
            xMark.moveTo(42, -42);
            xMark.lineTo(-42, 42);
            xMark.closePath();
            xMark.strokePath();
            piece.add(xMark);
          } else {
            const oMark = this.add.graphics();
            oMark.lineStyle(14, 0x4ade80, 1);
            oMark.strokeCircle(0, 0, 43);
            piece.add(oMark);
          }
          this.pieces.push(piece);
          if (state.last_move?.cell === index && !this.reducedMotion) {
            tweenInScale(this, piece);
          } else {
            piece.setAlpha(1).setScale(1);
          }
        }
      }

      if (state.status === 'completed' && state.winning_line && state.winning_line.length === 3) {
        this.drawWinningLine(state.winning_line);
        const celebrationSignature = `${state.round}:${state.move_count}:${state.status}:${state.winner ?? ''}:${state.is_draw}`;
        if (celebrationSignature !== this.celebrationSignature) {
          this.celebrationSignature = celebrationSignature;
          if (state.winner === nextContext.playerId) {
            this.createVictoryCelebration();
          } else if (state.is_draw) {
            this.createDrawCelebration();
          }
        }
      }
    }

    private drawWinningLine(line: number[]): void {
      const points = line.map((index) => ({
        x: 120 + (index % 3) * 150,
        y: 120 + Math.floor(index / 3) * 150,
      }));
      const graphics = this.add.graphics();
      graphics.setAlpha(0);
      graphics.lineStyle(12, 0xfbbf24, 1);
      graphics.beginPath();
      graphics.moveTo(points[0].x, points[0].y);
      graphics.lineTo(points[2].x, points[2].y);
      graphics.closePath();
      graphics.strokePath();
      if (this.reducedMotion) {
        graphics.setAlpha(1).setScale(1);
        return;
      }
      this.tweens.add({
        targets: graphics,
        alpha: 1,
        scaleX: { from: 0.2, to: 1 },
        scaleY: { from: 0.2, to: 1 },
        duration: 700,
        ease: 'Cubic.Out',
      });
    }

    private createVictoryCelebration(): void {
      if (this.reducedMotion) return;
      const colours = [0x818cf8, 0x4ade80, 0xfbbf24, 0xf472b6];
      for (let index = 0; index < 18; index += 1) {
        const confetti = this.add.rectangle(
          270 + (Math.random() - 0.5) * 180,
          390,
          8,
          16,
          colours[index % colours.length],
          0.95,
        ).setAngle(Math.random() * 180);
        this.tweens.add({
          targets: confetti,
          y: 150 + Math.random() * 180,
          x: confetti.x + (Math.random() - 0.5) * 260,
          angle: confetti.angle + 540,
          alpha: 0,
          duration: 900 + Math.random() * 500,
          ease: 'Cubic.Out',
          onComplete: () => confetti.destroy(),
        });
      }
    }

    private createDrawCelebration(): void {
      if (this.reducedMotion) return;
      const pulse = this.add.circle(270, 270, 220, 0x94a3b8, 0.08);
      this.tweens.add({
        targets: pulse,
        scale: 1.08,
        alpha: 0,
        duration: 700,
        ease: 'Cubic.Out',
        onComplete: () => pulse.destroy(),
      });
    }
  }

  const result = await createManagedPhaserGame({
    parent: host,
    width: 540,
    height: 540,
    scene: TicTacToeScene,
    backgroundColor: '#171a23',
  });

  if (rootEl !== container) {
    result.destroy();
    return;
  }
  managedGame = result;
  sceneApi = {
    updateState: (nextContext) => {
      const scene = result.game.scene.getScene('TicTacToeScene') as TicTacToeScene | undefined;
      scene?.updateState(nextContext);
    },
  };
  sceneApi.updateState(contextRef);
}

const ticTacToeModule: GameModule = {
  manifest: {
    slug: 'tic-tac-toe',
    name: 'Tic Tac Toe',
    description: 'Classic 3x3 grid duel.',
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
    mountedSignature = '';
    shellSignature = '';
    lastSoundSignature = '';
    lastTurnSoundSignature = '';
    lastRound = 1;
    audio.destroy();
    rootEl = null;
    latestContext = null;
  },
};

export default ticTacToeModule;
