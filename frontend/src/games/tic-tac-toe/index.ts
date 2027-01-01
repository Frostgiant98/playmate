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

const SVG_X = `
  <svg class="ttt-mark ttt-x" viewBox="0 0 64 64" aria-hidden="true">
    <line x1="16" y1="16" x2="48" y2="48" />
    <line x1="48" y1="16" x2="16" y2="48" />
  </svg>
`;

const SVG_O = `
  <svg class="ttt-mark ttt-o" viewBox="0 0 64 64" aria-hidden="true">
    <circle cx="32" cy="32" r="18" />
  </svg>
`;

let rootEl: HTMLElement | null = null;
let latestContext: GameContext | null = null;

function render(container: HTMLElement, context: GameContext): void {
  latestContext = context;
  const state = context.gameState as TicTacToeState | null | undefined;
  const room = context.room;
  const playerId = context.playerId ?? '';

  if (!state || !room) {
    container.innerHTML = `
      <section class="card">
        <p class="muted">Waiting for game to start…</p>
      </section>
    `;
    return;
  }

  const p1 = room.players.find((p) => p.slot === 1);
  const p2 = room.players.find((p) => p.slot === 2);
  const myMark = state.marks[playerId] ?? '?';
  const isConnected = context.connectionStatus === 'connected';
  const isMyTurn = state.status === 'active' && state.turn === playerId && isConnected;

  const turnPlayer = room.players.find((p) => p.id === state.turn);
  let statusText = '';
  let statusClass = '';

  if (state.status === 'active') {
    if (!isConnected) {
      statusText = 'Reconnecting to match…';
    } else if (state.turn === playerId) {
      statusText = `Your turn (${myMark})`;
      statusClass = 'status-ready';
    } else {
      const oppMark = state.marks[state.turn ?? ''] ?? '';
      statusText = `${turnPlayer?.nickname ?? 'Opponent'}'s turn (${oppMark})`;
    }
  } else if (state.is_draw) {
    statusText = "It's a draw!";
  } else if (state.winner === playerId) {
    statusText = 'You win!';
    statusClass = 'status-ready';
  } else {
    const winnerPlayer = room.players.find((p) => p.id === state.winner);
    statusText = `${winnerPlayer?.nickname ?? 'Opponent'} wins!`;
  }

  const winningSet = new Set(state.winning_line ?? []);
  const lastCell = state.last_move?.cell ?? -1;

  const cellsHtml = state.board
    .map((cell, idx) => {
      const isOccupied = cell !== null;
      const isWinning = winningSet.has(idx);
      const isLast = idx === lastCell;
      const disabled = state.status !== 'active' || isOccupied || !isMyTurn;

      const classes = [
        'ttt-cell',
        isWinning ? 'ttt-cell-win' : '',
        isLast ? 'ttt-cell-last' : '',
      ]
        .filter(Boolean)
        .join(' ');

      const markSvg = cell === 'X' ? SVG_X : cell === 'O' ? SVG_O : '';
      const label = `Cell ${idx + 1}${cell ? `, ${cell}` : ''}`;

      return `
        <button
          type="button"
          class="${classes}"
          data-cell="${idx}"
          aria-label="${label}"
          ${disabled ? 'disabled' : ''}
        >
          ${markSvg}
        </button>
      `;
    })
    .join('');

  const rematchRequestedBy = room.rematch?.requested_by ?? null;
  const rematchDisabled = !isConnected || Boolean(context.pendingRematch);
  let rematchHtml = '';
  if (state.status === 'completed') {
    if (!rematchRequestedBy) {
      rematchHtml = `
        <div class="actions">
          <button id="ttt-rematch-req" type="button" class="btn" ${rematchDisabled ? 'disabled' : ''}>
            Request Rematch
          </button>
        </div>
      `;
    } else if (rematchRequestedBy === playerId) {
      rematchHtml = `<p class="muted">Rematch requested. Waiting for opponent…</p>`;
    } else {
      rematchHtml = `
        <div class="stack">
          <p><strong>${escapeHtml(context.rematchNotice ?? 'Opponent wants a rematch!')}</strong></p>
          <div class="actions">
            <button id="ttt-rematch-accept" type="button" class="btn" ${rematchDisabled ? 'disabled' : ''}>
              Accept Rematch
            </button>
            <button id="ttt-rematch-decline" type="button" class="btn btn-secondary" ${rematchDisabled ? 'disabled' : ''}>
              Decline
            </button>
          </div>
        </div>
      `;
    }
  }

  container.innerHTML = `
    <section class="card stack">
      <div class="ttt-players">
        <div class="ttt-player ${state.turn === p1?.id ? 'ttt-player-active' : ''}">
          <span class="ttt-badge ttt-badge-x">X</span>
          <span>
            <strong>${escapeHtml(p1?.nickname ?? 'Player 1')}</strong>
            ${p1?.id === playerId ? '<span class="muted"> (You)</span>' : ''}
          </span>
          ${state.status === 'completed' ? renderResultTag(state, p1?.id) : ''}
        </div>
        <div class="ttt-player ${state.turn === p2?.id ? 'ttt-player-active' : ''}">
          <span class="ttt-badge ttt-badge-o">O</span>
          <span>
            <strong>${escapeHtml(p2?.nickname ?? 'Player 2')}</strong>
            ${p2?.id === playerId ? '<span class="muted"> (You)</span>' : ''}
          </span>
          ${state.status === 'completed' ? renderResultTag(state, p2?.id) : ''}
        </div>
      </div>

      <div class="row-between">
        <p class="status-banner ${statusClass}" style="flex:1">${escapeHtml(statusText)}</p>
        <span class="badge">Round ${state.round}</span>
      </div>

      ${
        context.actionError
          ? `<p class="error-text">${escapeHtml(context.actionError)}</p>`
          : ''
      }

      <div class="ttt-board" role="grid" aria-label="Tic Tac Toe board">
        ${cellsHtml}
      </div>

      ${
        context.rematchNotice && !rematchRequestedBy
          ? `<p class="muted">${escapeHtml(context.rematchNotice)}</p>`
          : ''
      }
      ${rematchHtml}
    </section>
  `;

  container.querySelectorAll<HTMLButtonElement>('[data-cell]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.cell);
      if (!Number.isInteger(idx)) return;
      latestContext?.sendMove?.({ cell: idx });
    });
  });

  container
    .querySelector<HTMLButtonElement>('#ttt-rematch-req')
    ?.addEventListener('click', () => latestContext?.requestRematch?.());
  container
    .querySelector<HTMLButtonElement>('#ttt-rematch-accept')
    ?.addEventListener('click', () => latestContext?.acceptRematch?.());
  container
    .querySelector<HTMLButtonElement>('#ttt-rematch-decline')
    ?.addEventListener('click', () => latestContext?.declineRematch?.());
}

function renderResultTag(state: TicTacToeState, pid: string | undefined): string {
  if (!pid) return '';
  if (state.is_draw) return '<span class="badge">Draw</span>';
  if (state.winner === pid) return '<span class="badge badge-ok">Winner</span>';
  return '<span class="badge">Lost</span>';
}

const ticTacToeModule: GameModule = {
  manifest: {
    slug: 'tic-tac-toe',
    name: 'Tic Tac Toe',
    description: 'Classic 3x3 grid duel.',
    mode: 'turn-based',
  },
  mount(container: HTMLElement, context: GameContext): void {
    rootEl = container;
    render(container, context);
  },
  update(context: GameContext): void {
    if (rootEl) {
      render(rootEl, context);
    }
  },
  unmount(): void {
    if (rootEl) {
      rootEl.innerHTML = '';
      rootEl = null;
    }
    latestContext = null;
  },
};

export default ticTacToeModule;
