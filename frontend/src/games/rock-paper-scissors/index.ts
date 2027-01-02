import { GameAudio } from '../../phaser/audio';
import { createManagedPhaserGame, type ManagedPhaserGame } from '../../phaser/createGame';
import { escapeHtml } from '../../utils/html';
import type { GameContext, GameModule } from '../types';
import {
  clearMoveTiming,
  createMoveTiming,
  markMoveTiming,
} from '../../services/inputPerformance';

type RpsChoice = 'rock' | 'paper' | 'scissors';

interface RpsState {
  round: number;
  status: 'active' | 'completed';
  best_of: number;
  target_score: number;
  phase: 'choosing' | 'revealed';
  submitted: string[];
  revealed_choices: Record<string, RpsChoice>;
  scores: Record<string, number>;
  round_winner: string | null;
  round_result: 'p1' | 'p2' | 'draw' | null;
  match_winner: string | null;
  history: Array<{
    round: number;
    choices: Record<string, RpsChoice>;
    round_winner: string | null;
    result: 'p1' | 'p2' | 'draw';
  }>;
  move_count: number;
}

let rootEl: HTMLElement | null = null;
let latestContext: GameContext | null = null;
let managedGame: ManagedPhaserGame | null = null;
let sceneApi: { updateState: (context: GameContext) => void } | null = null;
let creationPromise: Promise<void> | null = null;
let pendingChoice: RpsChoice | null = null;
let pendingMoveId: string | null = null;
let lastRevealSignature = '';
const audio = new GameAudio();
let rpsMuted = window.localStorage.getItem('playmate_rps_muted') === '1';
audio.setMuted(rpsMuted);

function render(container: HTMLElement, context: GameContext): void {
  latestContext = context;
  let state = context.gameState as RpsState | null | undefined;
  if (!state || !context.room) {
    container.innerHTML = '<section class="card"><p class="muted">Waiting for match to start…</p></section>';
    return;
  }

  if (context.actionError && pendingChoice) {
    if (pendingMoveId) clearMoveTiming(pendingMoveId);
    pendingMoveId = null;
    pendingChoice = null;
  }
  if (
    pendingChoice
    && state.submitted.includes(context.playerId ?? '')
  ) {
    if (pendingMoveId) clearMoveTiming(pendingMoveId);
    pendingMoveId = null;
    pendingChoice = null;
  }
  if (pendingChoice && state.phase === 'choosing') {
    const submitted = state.submitted.includes(context.playerId ?? '')
      ? state.submitted
      : [...state.submitted, context.playerId ?? ''];
    state = {
      ...state,
      submitted,
      revealed_choices: {
        ...state.revealed_choices,
        ...(context.playerId ? { [context.playerId]: pendingChoice } : {}),
      },
    };
  }

  if (rootEl !== container || !container.querySelector('#rps-status')) {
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
  state: RpsState,
): void {
  const room = context.room!;
  const playerId = context.playerId ?? '';
  const p1 = room.players.find((player) => player.slot === 1);
  const p2 = room.players.find((player) => player.slot === 2);

  container.innerHTML = `
    <section class="card rps-card stack">
      <div class="rps-toolbar">
        <span id="rps-round-badge" class="badge">Round ${state.round}</span>
        <button id="rps-mute-btn" type="button" class="rps-mute-btn" aria-label="${rpsMuted ? 'Unmute sounds' : 'Mute sounds'}" aria-pressed="${rpsMuted}">${rpsMuted ? 'Sound off' : 'Sound on'}</button>
      </div>
      <div class="rps-scoreboard">
        ${renderPlayerCard(p1, state, playerId)}
        <div class="rps-score">
          <strong id="rps-score-p1">${state.scores[p1?.id ?? ''] ?? 0}</strong>
          <span>:</span>
          <strong id="rps-score-p2">${state.scores[p2?.id ?? ''] ?? 0}</strong>
        </div>
        ${renderPlayerCard(p2, state, playerId)}
      </div>
      <p id="rps-status" class="status-banner"></p>
      <p id="rps-action-error" class="error-text" hidden></p>
      <div class="rps-phaser-wrap" aria-label="Rock Paper Scissors reveal area">
        <div id="rps-phaser-host" class="rps-phaser-host"></div>
      </div>
      <div id="rps-choice-area" class="rps-choice-area"></div>
      <div id="rps-rematch-area"></div>
    </section>
  `;

  container.querySelector<HTMLButtonElement>('#rps-mute-btn')?.addEventListener('click', (event) => {
    const button = event.currentTarget as HTMLButtonElement;
    rpsMuted = !rpsMuted;
    audio.setMuted(rpsMuted);
    window.localStorage.setItem('playmate_rps_muted', rpsMuted ? '1' : '0');
    button.setAttribute('aria-pressed', String(rpsMuted));
    button.setAttribute('aria-label', rpsMuted ? 'Unmute sounds' : 'Mute sounds');
    button.textContent = rpsMuted ? 'Sound off' : 'Sound on';
    if (!rpsMuted) {
      audio.activate();
      audio.play('move');
    }
  });
}

function renderPlayerCard(
  player: { id: string; nickname: string } | undefined,
  state: RpsState,
  currentPlayerId: string,
): string {
  if (!player) return '<div class="rps-player"><span class="muted">Waiting…</span></div>';
  const score = state.scores[player.id] ?? 0;
  return `
    <div class="rps-player">
      <span class="rps-player-mark ${state.round_winner === player.id ? 'rps-player-winner' : ''}">
        ${state.match_winner === player.id ? '🏆' : player.nickname.slice(0, 1).toUpperCase()}
      </span>
      <span>
        <strong>${escapeHtml(player.nickname)}</strong>
        ${player.id === currentPlayerId ? '<span class="muted"> (You)</span>' : ''}
      </span>
      <span class="badge">${score} / ${state.target_score}</span>
    </div>
  `;
}

function updateShell(
  container: HTMLElement,
  context: GameContext,
  state: RpsState,
): void {
  const room = context.room!;
  const playerId = context.playerId ?? '';
  const p1 = room.players.find((player) => player.slot === 1);
  const p2 = room.players.find((player) => player.slot === 2);
  const status = container.querySelector<HTMLElement>('#rps-status');
  const roundBadge = container.querySelector<HTMLElement>('#rps-round-badge');
  const score1 = container.querySelector<HTMLElement>('#rps-score-p1');
  const score2 = container.querySelector<HTMLElement>('#rps-score-p2');
  const actionError = container.querySelector<HTMLElement>('#rps-action-error');
  container.querySelector<HTMLElement>('.rps-card')?.classList.toggle(
    'rps-phase-choosing',
    state.status === 'active' && state.phase === 'choosing',
  );


  if (roundBadge) roundBadge.textContent = `Round ${state.round} · Best of ${state.best_of}`;
  if (score1) score1.textContent = String(state.scores[p1?.id ?? ''] ?? 0);
  if (score2) score2.textContent = String(state.scores[p2?.id ?? ''] ?? 0);
  if (actionError) {
    actionError.textContent = context.actionError ?? '';
    actionError.hidden = !context.actionError;
  }

  if (status) {
    if (!context.connectedPlayerIds?.has(p1?.id ?? '') || !context.connectedPlayerIds?.has(p2?.id ?? '')) {
      status.textContent = 'Waiting for reconnection…';
      status.className = 'status-banner status-warn';
    } else if (state.status === 'completed') {
      status.textContent =
        state.match_winner === playerId
          ? 'Match victory!'
          : `${room.players.find((player) => player.id === state.match_winner)?.nickname ?? 'Opponent'} wins the match`;
      status.className = 'status-banner status-victory';
    } else if (state.phase === 'revealed') {
      if (state.round_result === 'draw') {
        status.textContent = 'Draw — no point awarded';
        status.className = 'status-banner status-draw';
      } else if (state.round_winner === playerId) {
        status.textContent = 'You won the round!';
        status.className = 'status-banner status-victory';
      } else {
        status.textContent = `${room.players.find((player) => player.id === state.round_winner)?.nickname ?? 'Opponent'} won the round`;
        status.className = 'status-banner status-defeat';
      }
    } else if (state.submitted.includes(playerId)) {
      status.textContent = 'Choice submitted — waiting for opponent';
      status.className = 'status-banner status-turn';
    } else if (state.submitted.length === 1) {
      status.textContent = 'Opponent has submitted. Pick your choice!';
      status.className = 'status-banner status-turn';
    } else {
      status.textContent = 'Choose rock, paper or scissors';
      status.className = 'status-banner';
    }
  }

  renderChoices(container, context, state);
  renderRematch(container, context, state);

  const revealSignature = `${state.round}:${state.phase}:${state.round_winner ?? ''}:${state.match_winner ?? ''}:${state.move_count}`;
  if (revealSignature !== lastRevealSignature) {
    if (state.phase === 'revealed') {
      audio.activate();
      if (state.status === 'completed') {
        audio.play(state.match_winner === playerId ? 'win' : 'lose');
      } else if (state.round_result === 'draw') {
        audio.play('draw');
      } else {
        audio.play(state.round_winner === playerId ? 'win' : 'opponent_move');
      }
    }
    lastRevealSignature = revealSignature;
  }
}

function renderChoices(
  container: HTMLElement,
  context: GameContext,
  state: RpsState,
): void {
  const area = container.querySelector<HTMLElement>('#rps-choice-area');
  if (!area) return;
  if (state.status === 'completed') {
    area.innerHTML = '';
    return;
  }
  const playerId = context.playerId ?? '';
  const canChoose =
    context.connectionStatus === 'connected'
    && state.status === 'active'
    && state.phase === 'choosing'
    && !state.submitted.includes(playerId)
    && pendingChoice === null;

  if (state.status === 'active' && state.phase === 'revealed') {
    area.innerHTML = `
      <div class="actions rps-next-actions">
        <button id="rps-next-round" type="button" class="btn">Next Round</button>
      </div>
    `;
    area.querySelector<HTMLButtonElement>('#rps-next-round')?.addEventListener('click', () => {
      audio.activate();
      audio.play('rematch');
      pendingChoice = null;
      latestContext?.sendMove?.({ action: 'next_round' });
    });
    return;
  }

  area.innerHTML = (
    ['rock', 'paper', 'scissors'] as RpsChoice[]
  ).map((choice) => `
    <button type="button" class="rps-choice rps-choice-${choice}" data-rps-choice="${choice}" ${canChoose ? '' : 'disabled'}>
      <span class="rps-choice-icon">${choiceIcon(choice)}</span>
      <strong>${choice[0].toUpperCase() + choice.slice(1)}</strong>
    </button>
  `).join('');

  area.querySelectorAll<HTMLButtonElement>('[data-rps-choice]').forEach((button) => {
    button.addEventListener('click', () => {
      const choice = button.dataset.rpsChoice as RpsChoice;
      if (!canChoose) return;
      audio.activate();
      audio.play('move');
      const moveId = latestContext?.sendMove?.({ choice });
      if (!moveId) return;
      createMoveTiming(moveId);
      markMoveTiming(moveId, 'visibleFeedbackAt');
      markMoveTiming(moveId, 'sentAt');
      pendingChoice = choice;
      pendingMoveId = moveId;
      updateChoiceButtons(area, choice);
    });
  });
}

function updateChoiceButtons(area: HTMLElement, choice: RpsChoice): void {
  area.querySelectorAll<HTMLButtonElement>('[data-rps-choice]').forEach((button) => {
    const selected = button.dataset.rpsChoice === choice;
    button.disabled = true;
    button.classList.toggle('rps-choice-selected', selected);
  });
}

function choiceIcon(choice: RpsChoice): string {
  if (choice === 'rock') return '●';
  if (choice === 'paper') return '▤';
  return '✂';
}

function renderRematch(
  container: HTMLElement,
  context: GameContext,
  state: RpsState,
): void {
  const area = container.querySelector<HTMLElement>('#rps-rematch-area');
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
      <div class="rps-rematch">
        <label class="field">
          <span class="field-label">New match</span>
          <select id="rps-rematch-format" class="rps-format-select">
            <option value="3" ${state.best_of === 3 ? 'selected' : ''}>Best of 3</option>
            <option value="5" ${state.best_of === 5 ? 'selected' : ''}>Best of 5</option>
          </select>
        </label>
        <button id="rps-rematch-request" type="button" class="btn" ${connected ? '' : 'disabled'}>Request Rematch</button>
      </div>
    `;
    area.querySelector<HTMLButtonElement>('#rps-rematch-request')?.addEventListener('click', () => {
      const select = area.querySelector<HTMLSelectElement>('#rps-rematch-format');
      const bestOf = Number(select?.value) === 5 ? 5 : 3;
      latestContext?.requestRematch?.(bestOf);
    });
  } else if (requester === playerId) {
    area.innerHTML = '<p class="muted">Rematch requested. Waiting for opponent…</p>';
  } else {
    area.innerHTML = `
      <div class="rps-rematch rps-rematch-pending">
        <p><strong>${escapeHtml(context.rematchNotice ?? 'Opponent wants a rematch!')}</strong></p>
        <label class="field">
          <span class="field-label">Match format</span>
          <select id="rps-rematch-format" class="rps-format-select">
            <option value="3" ${state.best_of === 3 ? 'selected' : ''}>Best of 3</option>
            <option value="5" ${state.best_of === 5 ? 'selected' : ''}>Best of 5</option>
          </select>
        </label>
        <div class="actions">
          <button id="rps-rematch-accept" type="button" class="btn" ${connected ? '' : 'disabled'}>Accept</button>
          <button id="rps-rematch-decline" type="button" class="btn btn-secondary" ${connected ? '' : 'disabled'}>Decline</button>
        </div>
      </div>
    `;
    area.querySelector<HTMLButtonElement>('#rps-rematch-accept')?.addEventListener('click', () => {
      const select = area.querySelector<HTMLSelectElement>('#rps-rematch-format');
      const bestOf = Number(select?.value) === 5 ? 5 : 3;
      latestContext?.acceptRematch?.(bestOf);
    });
    area.querySelector<HTMLButtonElement>('#rps-rematch-decline')?.addEventListener('click', () => {
      latestContext?.declineRematch?.();
    });
  }
}

async function ensurePhaserGame(container: HTMLElement, context: GameContext): Promise<void> {
  const host = container.querySelector<HTMLElement>('#rps-phaser-host');
  if (!host) return;
  const PhaserModule = await import('phaser');
  const Phaser = PhaserModule.default;
  let contextRef = context;

  class RpsScene extends Phaser.Scene {
    private signature = '';
    private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    constructor() {
      super({ key: 'RpsScene' });
    }

    create(): void {
      this.updateState(contextRef);
    }

    updateState(nextContext: GameContext): void {
      contextRef = nextContext;
      const state = nextContext.gameState as RpsState | null | undefined;
      if (!state) return;
      const signature = `${state.round}:${state.phase}:${state.move_count}:${state.status}:${state.match_winner ?? ''}:${JSON.stringify(state.revealed_choices)}`;
      if (signature === this.signature) return;
      this.signature = signature;

      this.children.getAll().forEach((object) => object.destroy());
      this.add.rectangle(360, 220, 720, 440, 0x171a23).setOrigin(0.5);
      this.add.rectangle(360, 220, 680, 400, 0x1d2130, 1).setOrigin(0.5).setStrokeStyle(3, 0x30364a);

      const room = nextContext.room;
      if (!room) return;
      const p1 = room.players.find((player) => player.slot === 1);
      const p2 = room.players.find((player) => player.slot === 2);
      const playerIds = [p1?.id ?? '', p2?.id ?? ''];

      this.drawChoice(175, 220, state.revealed_choices[playerIds[0]], p1?.nickname ?? 'Player 1');
      this.drawVersus(360, 220);
      this.drawChoice(545, 220, state.revealed_choices[playerIds[1]], p2?.nickname ?? 'Player 2');

      if (state.phase === 'revealed') {
        this.drawRevealEffect(state);
      }
    }

    private drawChoice(
      x: number,
      y: number,
      choice: RpsChoice | undefined,
      label: string,
    ): void {
      const card = this.add.container(x, y).setAlpha(choice ? 1 : 0.75);
      const backing = this.add.rectangle(0, 0, 280, 300, choice ? 0x24293a : 0x11141d, 1)
        .setStrokeStyle(3, choice ? 0x6366f1 : 0x343a4d);
      const name = this.add.text(0, 112, label, {
        fontFamily: 'system-ui, sans-serif',
        fontSize: '22px',
        color: '#eef1f7',
        align: 'center',
      }).setOrigin(0.5);
      card.add([backing, name]);

      if (choice) {
        this.drawChoiceGraphic(card, choice);
        if (!this.reducedMotion) {
          card.setScale(0.55);
          this.tweens.add({
            targets: card,
            scale: 1,
            duration: 360,
            ease: 'Back.Out',
          });
        } else {
          card.setScale(1);
        }
      } else {
        const hidden = this.add.text(0, 0, '• • •', {
          fontFamily: 'system-ui, sans-serif',
          fontSize: '58px',
          color: '#9aa3b2',
        }).setOrigin(0.5);
        card.add(hidden);
      }
      this.add.existing(card);
    }

    private drawChoiceGraphic(card: Phaser.GameObjects.Container, choice: RpsChoice): void {
      const graphics = this.add.graphics();
      if (choice === 'rock') {
        graphics.fillStyle(0x818cf8, 1);
        graphics.fillCircle(0, -5, 72);
        graphics.fillStyle(0xa5b4fc, 0.8);
        graphics.fillCircle(-20, -28, 18);
      } else if (choice === 'paper') {
        graphics.fillStyle(0x4ade80, 1);
        graphics.fillRoundedRect(-58, -78, 116, 150, 12);
        graphics.lineStyle(7, 0x14532d, 0.8);
        graphics.lineBetween(-34, -38, 34, -38);
        graphics.lineBetween(-34, -10, 34, -10);
        graphics.lineBetween(-34, 18, 18, 18);
      } else {
        graphics.lineStyle(16, 0xfbbf24, 1);
        graphics.lineBetween(-40, 58, 48, -58);
        graphics.lineBetween(40, 58, -48, -58);
        graphics.lineStyle(10, 0xfef3c7, 1);
        graphics.strokeCircle(0, 0, 18);
      }
      card.add(graphics);
    }

    private drawVersus(x: number, y: number): void {
      this.add.text(x, y, 'VS', {
        fontFamily: 'system-ui, sans-serif',
        fontSize: '42px',
        fontStyle: 'bold',
        color: '#fbbf24',
      }).setOrigin(0.5);
    }

    private drawRevealEffect(state: RpsState): void {
      if (this.reducedMotion) return;
      const glow = this.add.circle(360, 220, 170, state.round_winner ? 0xfbbf24 : 0x94a3b8, 0.08);
      this.tweens.add({
        targets: glow,
        scale: 1.25,
        alpha: 0,
        duration: 650,
        ease: 'Cubic.Out',
        onComplete: () => glow.destroy(),
      });
    }
  }

  const result = await createManagedPhaserGame({
    parent: host,
    width: 720,
    height: 440,
    scene: RpsScene,
    backgroundColor: '#171a23',
  });

  if (rootEl !== container) {
    result.destroy();
    return;
  }
  managedGame = result;
  sceneApi = {
    updateState: (nextContext) => {
      const scene = result.game.scene.getScene('RpsScene') as RpsScene | undefined;
      scene?.updateState(nextContext);
    },
  };
  sceneApi.updateState(context);
}

const rockPaperScissorsModule: GameModule = {
  manifest: {
    slug: 'rock-paper-scissors',
    name: 'Rock Paper Scissors',
    description: 'Fast simultaneous best-of-rounds showdown.',
    mode: 'realtime',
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
    pendingChoice = null;
    lastRevealSignature = '';
    audio.destroy();
    rootEl = null;
    latestContext = null;
  },
};

export default rockPaperScissorsModule;
