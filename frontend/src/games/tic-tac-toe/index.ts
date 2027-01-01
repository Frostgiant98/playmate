import { GameAudio } from '../../phaser/audio';
import { tweenInScale } from '../../phaser/animations';
import { createManagedPhaserGame, type ManagedPhaserGame } from '../../phaser/createGame';
import { escapeHtml } from '../../utils/html';
import type { GameContext, GameModule } from '../types';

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
const audio = new GameAudio();
let lastSoundSignature = '';

function render(container: HTMLElement, context: GameContext): void {
  latestContext = context;
  const state = context.gameState as TicTacToeState | null | undefined;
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

  if (rootEl !== container) {
    rootEl = container;
    mountShell(container, context, state);
  }

  updateShell(container, context, state);
  sceneApi?.updateState(context);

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

  container.querySelectorAll<HTMLButtonElement>('[data-cell]').forEach((button) => {
    button.addEventListener('click', () => {
      const cell = Number(button.dataset.cell);
      if (Number.isInteger(cell)) {
        latestContext?.sendMove?.({ cell });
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
  if (state.status === 'active') {
    if (!connected) {
      statusText = 'Reconnecting to match…';
    } else if (state.turn === playerId) {
      statusText = `Your turn (${myMark})`;
      statusReady = true;
    } else {
      const turnPlayer = state.turn === p1?.id ? p1 : p2;
      const opponentMark = state.marks[state.turn ?? ''] ?? '';
      statusText = `${turnPlayer?.nickname ?? 'Opponent'}'s turn (${opponentMark})`;
    }
  } else if (state.is_draw) {
    statusText = "It's a draw!";
  } else if (state.winner === playerId) {
    statusText = 'You win!';
    statusReady = true;
  } else {
    const winner = room.players.find((player) => player.id === state.winner);
    statusText = `${winner?.nickname ?? 'Opponent'} wins!`;
  }

  if (status) {
    status.textContent = statusText;
    status.className = `status-banner${statusReady ? ' status-ready' : ''}`;
  }
  if (round) round.textContent = `Round ${state.round}`;
  if (actionError) {
    actionError.textContent = context.actionError ?? '';
    actionError.hidden = !context.actionError;
  }

  const isMyTurn = state.status === 'active' && state.turn === playerId && connected;
  container.querySelectorAll<HTMLButtonElement>('[data-cell]').forEach((button) => {
    const cell = Number(button.dataset.cell);
    const occupied = state.board[cell] !== null;
    button.disabled = !isMyTurn || occupied;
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
    latestContext?.requestRematch?.();
  });
  area.querySelector<HTMLButtonElement>('#ttt-rematch-accept')?.addEventListener('click', () => {
    latestContext?.acceptRematch?.();
  });
  area.querySelector<HTMLButtonElement>('#ttt-rematch-decline')?.addEventListener('click', () => {
    latestContext?.declineRematch?.();
  });
}

function playStateSound(_context: GameContext, state: TicTacToeState): void {
  if (!state.last_move && state.status !== 'completed') return;
  const signature = `${state.round}:${state.move_count}:${state.status}:${state.winner ?? ''}:${state.is_draw}`;
  if (lastSoundSignature === signature) return;
  lastSoundSignature = signature;

  if (state.status === 'completed') {
    audio.play(state.is_draw ? 'draw' : 'win');
  } else if (state.last_move) {
    audio.play('move');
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
    private pieces: Phaser.GameObjects.Container[] = [];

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
          cell.on('pointerdown', () => nextContext.sendMove?.({ cell: index }));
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
          if (state.last_move?.cell === index) {
            tweenInScale(this, piece);
          } else {
            piece.setAlpha(1).setScale(1);
          }
        }
      }

      if (state.status === 'completed' && state.winning_line && state.winning_line.length === 3) {
        this.drawWinningLine(state.winning_line);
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
      this.tweens.add({
        targets: graphics,
        alpha: 1,
        scaleX: { from: 0.2, to: 1 },
        scaleY: { from: 0.2, to: 1 },
        duration: 700,
        ease: 'Cubic.Out',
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
    audio.destroy();
    rootEl = null;
    latestContext = null;
  },
};

export default ticTacToeModule;
