import { getGameManifest, loadGameModule } from '../games/registry';
import type { GameContext, GameModule } from '../games/types';
import {
  RoomSessionController,
  type ConnectionStatus,
  type RoomSessionSnapshot,
} from '../rooms/roomState';
import {
  buildInviteUrl,
  buildWhatsAppShareUrl,
  copyInviteLink,
  shareInviteLink,
} from '../rooms/share';
import { ApiError, fetchRoom } from '../services/api';
import { ensureGuestIdentity } from '../services/guest';
import { escapeHtml } from '../utils/html';
import { setActiveRoom } from '../services/navigationGuard';

export function renderWaitingRoomView(
  container: HTMLElement,
  inviteCode: string,
): () => void {
  let cancelled = false;
  let controller: RoomSessionController | null = null;
  let unsubscribe: (() => void) | null = null;
  let activeGameModule: GameModule | null = null;
  let loadingGameSlug: string | null = null;
  let mountedGameSlug: string | null = null;
  let roomShellStarted = false;
  let ludoStartPending = false;
  const ludoConfiguration = {
    two_player_mode: 'single',
    host_colour: 'red',
    dice_mode: 'single',
    capture_reward: 'continue',
  };
  setActiveRoom(inviteCode);

  container.innerHTML = `
    <section class="card">
      <p class="muted">Connecting to room...</p>
    </section>
  `;

  void (async () => {
    try {
      const [guest, roomRes] = await Promise.all([
        ensureGuestIdentity(),
        fetchRoom(inviteCode),
      ]);

      if (cancelled) return;

      const room = roomRes.room;
      const isMember = room.players.some((p) => p.id === guest.player.id);
      if (!isMember) {
        container.innerHTML = `
          <section class="card stack">
            <h2>Join Required</h2>
            <p>You haven't joined this room yet.</p>
            <div class="actions">
              <a class="btn" href="/g/${encodeURIComponent(inviteCode)}" data-link>
                Open Invitation
              </a>
              <a class="btn btn-secondary" href="/" data-link>Home</a>
            </div>
          </section>
        `;
        return;
      }

      controller = new RoomSessionController(
        inviteCode,
        guest.player.id,
        guest.token,
        room,
      );

      const syncView = (snapshot: RoomSessionSnapshot) => {
        if (cancelled) return;
        const activeRoom = snapshot.room;
        const hasStarted = Boolean(activeRoom?.game_state);

        if (!hasStarted || !roomShellStarted) {
          if (activeRoom?.game === 'ludo' && (snapshot.actionError || snapshot.connectionStatus !== 'connected')) {
            ludoStartPending = false;
          }
          renderRoomShell(
            container,
            snapshot,
            guest.player.id,
            (configuration) => controller?.startGame(configuration),
            ludoConfiguration,
            ludoStartPending,
            () => { ludoStartPending = true; },
          );
          roomShellStarted = hasStarted;
        }

        const stageEl = container.querySelector<HTMLElement>('#game-stage');
        if (!stageEl || !activeRoom?.game_state) return;

        const roomStatus = container.querySelector<HTMLElement>('#ttt-room-status');
        if (roomStatus) {
          const playerOne = activeRoom.players.find((player) => player.slot === 1);
          const playerTwo = activeRoom.players.find((player) => player.slot === 2);
          const opponent = playerOne?.id === guest.player.id ? playerTwo : playerOne;
          if (
            opponent
            && !snapshot.connectedPlayerIds.has(opponent.id)
          ) {
            roomStatus.textContent = `${opponent.nickname} is currently disconnected. Waiting for reconnection…`;
            roomStatus.className = 'game-connection-notice status-banner status-warn';
            roomStatus.hidden = false;
          } else if (snapshot.connectionStatus === 'reconnecting') {
            roomStatus.textContent = 'Reconnecting to match…';
            roomStatus.className = 'game-connection-notice status-banner status-warn';
            roomStatus.hidden = false;
          } else {
            roomStatus.hidden = true;
          }
        }

        const gameContext: GameContext = {
          inviteCode: activeRoom.invite_code,
          playerId: guest.player.id,
          room: activeRoom,
          gameState: activeRoom.game_state,
          connectedPlayerIds: snapshot.connectedPlayerIds,
          connectionStatus: snapshot.connectionStatus,
          actionError: snapshot.actionError,
          rematchNotice: snapshot.rematchNotice,
          pendingRematch: snapshot.pendingRematch,
          pendingMoveIds: snapshot.pendingMoveIds,
          pendingLudoTurn: snapshot.pendingLudoTurn,
          sendMove: (move) => controller?.sendMove(move),
          submitLudoTurn: (turn) => controller?.submitLudoTurn(turn) ?? false,
          startGame: (configuration) => controller?.startGame(configuration),
          requestRematch: (bestOf) => controller?.requestRematch(bestOf),
          acceptRematch: (bestOf) => controller?.acceptRematch(bestOf),
          declineRematch: () => controller?.declineRematch(),
        };

        if (activeGameModule && mountedGameSlug === activeRoom.game) {
          activeGameModule.mount(stageEl, gameContext);
          return;
        }

        if (loadingGameSlug === activeRoom.game) return;
        loadingGameSlug = activeRoom.game;

        void loadGameModule(activeRoom.game).then((mod) => {
          if (cancelled || !mod) return;
          activeGameModule = mod;
          mountedGameSlug = activeRoom.game;
          const latestStage = container.querySelector<HTMLElement>('#game-stage');
          if (latestStage && controller) {
            const latest = controller.getSnapshot();
            mod.mount(latestStage, {
              ...gameContext,
              room: latest.room ?? activeRoom,
              gameState: latest.room?.game_state ?? activeRoom.game_state,
              connectedPlayerIds: latest.connectedPlayerIds,
              connectionStatus: latest.connectionStatus,
              actionError: latest.actionError,
              rematchNotice: latest.rematchNotice,
              pendingRematch: latest.pendingRematch,
              pendingMoveIds: latest.pendingMoveIds,
              pendingLudoTurn: latest.pendingLudoTurn,
              submitLudoTurn: (turn) => controller?.submitLudoTurn(turn) ?? false,
            });
          }
        });
      };

      unsubscribe = controller.subscribe(syncView);
      await controller.start();
    } catch (err) {
      if (cancelled) return;
      const message =
        err instanceof ApiError
          ? err.message
          : 'Unable to connect to this room. Please check your connection.';
      container.innerHTML = `
        <section class="card stack">
          <h2>Room Unavailable</h2>
          <p>${escapeHtml(message)}</p>
          <a class="btn" href="/" data-link>Back to Home</a>
        </section>
      `;
    }
  })();

  return () => {
    cancelled = true;
    setActiveRoom(null);
    activeGameModule?.unmount();
    activeGameModule = null;
    unsubscribe?.();
    controller?.destroy();
  };
}

function renderRoomShell(
  container: HTMLElement,
  snapshot: RoomSessionSnapshot,
  currentPlayerId: string,
  startGame: (configuration: Record<string, unknown>) => void,
  ludoConfiguration: { two_player_mode: string; host_colour: string; dice_mode: string; capture_reward: string },
  ludoStartPending: boolean,
  markLudoStartPending: () => void,
): void {
  const { room, connectionStatus, connectedPlayerIds, reconnectAttempt, error } =
    snapshot;

  if (error || !room) {
    container.innerHTML = `
      <section class="card stack">
        <h2>Connection Issue</h2>
        <p>${escapeHtml(error ?? 'Room state unavailable.')}</p>
        <a class="btn" href="/" data-link>Back to Home</a>
      </section>
    `;
    return;
  }

  const manifest = getGameManifest(room.game);
  const gameName = manifest ? manifest.name : room.game;
  const hasStarted = Boolean(room.game_state);

  const playerOne = room.players.find((p) => p.slot === 1);
  const playerTwo = room.players.find((p) => p.slot === 2);
  const opponent = playerOne?.id === currentPlayerId ? playerTwo : playerOne;
  const opponentDisconnected =
    hasStarted && opponent && !connectedPlayerIds.has(opponent.id);

  const inviteUrl = buildInviteUrl(room.invite_code);
  const waUrl = buildWhatsAppShareUrl(gameName, inviteUrl);

  const bothJoined = Boolean(playerOne && playerTwo);
  const bothConnected =
    bothJoined &&
    connectedPlayerIds.has(playerOne!.id) &&
    connectedPlayerIds.has(playerTwo!.id);

  const statusHeadline = !bothJoined
    ? 'Waiting for opponent to join...'
    : bothConnected
      ? 'Both players connected. Starting game…'
      : 'Waiting for both players to be connected...';
  const isLudo = room.game === 'ludo';
  const isHost = room.host_id === currentPlayerId || (!room.host_id && room.players[0]?.id === currentPlayerId);
  const ludoSeats = isLudo
    ? Array.from({ length: 4 }, (_, index) => room.players.find((player) => player.slot === index + 1))
    : [];
  const ludoCanStart = isHost && room.player_count >= 2 && !room.game_state && !ludoStartPending;

  container.innerHTML = `
    <div class="stack">
      <div class="game-screen-header">
        <a class="compact-icon-button" href="/" data-link aria-label="Leave game and return to library">←</a>
        <div class="game-screen-title">
          <span class="muted">${escapeHtml(manifest?.mode ?? 'multiplayer')}</span>
          <h1>${escapeHtml(gameName)}</h1>
        </div>
        ${renderConnectionBadge(connectionStatus, reconnectAttempt)}
      </div>
      ${
        !hasStarted
          ? isLudo
            ? `<section class="card stack ludo-waiting-panel">
                <div class="ludo-waiting-heading"><h2>Players <span class="muted">(${room.player_count}/4)</span></h2><span class="badge">${room.player_count} joined</span></div>
                <div class="ludo-seat-grid">
                  ${ludoSeats.map((player, index) => renderLudoSeat(index + 1, player, currentPlayerId, connectedPlayerIds, connectionStatus)).join('')}
                </div>
                <p class="muted ludo-waiting-copy">The host can start as soon as two players have joined. Open positions stay visible, and no one can join after the match starts.</p>
                ${room.player_count === 2 ? `<fieldset class="ludo-setup"><legend>Two-player board</legend>
                  <label class="field"><span class="field-label">Colour setup</span><select id="ludo-two-player-mode" ${isHost ? '' : 'disabled'}><option value="single" ${ludoConfiguration.two_player_mode === 'single' ? 'selected' : ''}>One colour each · 4 tokens</option><option value="diagonal" ${ludoConfiguration.two_player_mode === 'diagonal' ? 'selected' : ''}>Diagonal colours · 8 tokens each</option></select></label>
                  <label class="field" id="ludo-host-colour-field"><span id="ludo-host-colour-label" class="field-label">Host colour</span><select id="ludo-host-colour" ${isHost ? '' : 'disabled'}>${['red', 'green', 'yellow', 'blue'].map((colour) => `<option value="${colour}" ${ludoConfiguration.host_colour === colour ? 'selected' : ''}>${colour[0].toUpperCase()}${colour.slice(1)}</option>`).join('')}</select></label>
                </fieldset>` : `<p class="ludo-ownership-note">${room.player_count} players · one colour and four tokens each.</p>`}
                <label class="field ludo-dice-field"><span class="field-label">Dice mode</span><select id="ludo-dice-mode" ${isHost ? '' : 'disabled'}><option value="single" ${ludoConfiguration.dice_mode === 'single' ? 'selected' : ''}>Single die</option><option value="double" ${ludoConfiguration.dice_mode === 'double' ? 'selected' : ''}>Double dice</option></select></label>
                <label class="field ludo-dice-field"><span class="field-label">Capture Reward</span><select id="ludo-capture-reward" ${isHost ? '' : 'disabled'}><option value="continue" ${ludoConfiguration.capture_reward === 'continue' ? 'selected' : ''}>Continue · capturing token stays on board</option><option value="qualify" ${ludoConfiguration.capture_reward === 'qualify' ? 'selected' : ''}>Qualify · capturing token counts home</option></select></label>
                <p id="ludo-ownership-preview" class="ludo-ownership-note">${ludoOwnershipPreview(room.player_count, ludoConfiguration)}</p>
                ${snapshot.actionError ? `<p class="error-text">${escapeHtml(snapshot.actionError)}</p>` : ''}
                ${isHost ? `<button id="ludo-start-btn" class="btn" type="button" ${ludoCanStart ? '' : 'disabled'}>${room.player_count >= 2 ? `Start match · ${room.player_count} players` : 'Waiting for a second player'}</button>` : `<p class="muted">The host will start the match when ready.</p>`}
                <div class="ludo-invite-row"><code class="invite-url">${escapeHtml(inviteUrl)}</code><button id="copy-invite-btn" type="button" class="btn btn-secondary">Copy invite</button><button id="share-invite-btn" type="button" class="btn btn-secondary">Share</button></div>
                <p id="copy-feedback" class="muted" hidden></p>
              </section>`
            : `<section class="card stack"><p class="status-banner ${bothConnected ? 'status-ready' : ''}">${escapeHtml(statusHeadline)}</p></section>`
          : opponentDisconnected
            ? `<p id="ttt-room-status" class="game-connection-notice status-banner status-warn">${escapeHtml(opponent!.nickname)} is currently disconnected. Waiting for reconnection…</p>`
            : '<p id="ttt-room-status" class="game-connection-notice status-banner status-warn" hidden></p>'
      }

      ${hasStarted ? '<div id="game-stage"></div>' : ''}

      ${
        !hasStarted && !isLudo
          ? `
        <section class="card stack">
          <h3>Players (${room.player_count}/2)</h3>
          <div class="player-list">
            ${renderPlayerSlot(1, playerOne, currentPlayerId, connectedPlayerIds, connectionStatus)}
            ${renderPlayerSlot(2, playerTwo, currentPlayerId, connectedPlayerIds, connectionStatus)}
          </div>
        </section>

        <section class="card stack">
          <h3>Invite a Friend</h3>
          <p class="muted">Share this link. Anyone who opens it can join immediately.</p>
          <div class="invite-box">
            <code class="invite-url">${escapeHtml(inviteUrl)}</code>
          </div>
          <div class="actions">
            <button id="copy-invite-btn" type="button" class="btn">Copy Link</button>
            <button id="share-invite-btn" type="button" class="btn btn-secondary">Share</button>
            <a
              class="btn btn-secondary"
              href="${escapeHtml(waUrl)}"
              target="_blank"
              rel="noopener noreferrer"
            >WhatsApp</a>
          </div>
          <p id="copy-feedback" class="muted" hidden></p>
        </section>
      `
          : ''
      }
    </div>
  `;

  if (!hasStarted) {
    const copyBtn = container.querySelector<HTMLButtonElement>('#copy-invite-btn');
    const shareBtn = container.querySelector<HTMLButtonElement>('#share-invite-btn');
    const feedbackEl = container.querySelector<HTMLParagraphElement>('#copy-feedback');

    copyBtn?.addEventListener('click', async () => {
      const copied = await copyInviteLink(inviteUrl);
      if (feedbackEl) {
        feedbackEl.textContent = copied
          ? 'Invitation link copied to clipboard.'
          : 'Copy failed. Select and copy the link above.';
        feedbackEl.hidden = false;
      }
    });

    shareBtn?.addEventListener('click', async () => {
      await shareInviteLink(gameName, inviteUrl);
    });

    if (isLudo) {
      const modeSelect = container.querySelector<HTMLSelectElement>('#ludo-two-player-mode');
      const colourSelect = container.querySelector<HTMLSelectElement>('#ludo-host-colour');
      const diceSelect = container.querySelector<HTMLSelectElement>('#ludo-dice-mode');
      const captureRewardSelect = container.querySelector<HTMLSelectElement>('#ludo-capture-reward');
      const colourField = container.querySelector<HTMLElement>('#ludo-host-colour-field');
      const colourLabel = container.querySelector<HTMLElement>('#ludo-host-colour-label');
      const preview = container.querySelector<HTMLElement>('#ludo-ownership-preview');
      const syncLudoConfig = () => {
        if (modeSelect) ludoConfiguration.two_player_mode = modeSelect.value;
        if (colourSelect) ludoConfiguration.host_colour = colourSelect.value;
        if (diceSelect) ludoConfiguration.dice_mode = diceSelect.value;
        if (captureRewardSelect) ludoConfiguration.capture_reward = captureRewardSelect.value;
        if (colourField) colourField.hidden = false;
        if (colourLabel) colourLabel.textContent = ludoConfiguration.two_player_mode === 'diagonal' ? 'Host diagonal pair' : 'Host colour';
        if (preview) preview.textContent = ludoOwnershipPreview(room.player_count, ludoConfiguration);
      };
      modeSelect?.addEventListener('change', syncLudoConfig);
      colourSelect?.addEventListener('change', syncLudoConfig);
      diceSelect?.addEventListener('change', syncLudoConfig);
      captureRewardSelect?.addEventListener('change', syncLudoConfig);
      syncLudoConfig();
      container.querySelector<HTMLButtonElement>('#ludo-start-btn')?.addEventListener('click', () => {
        markLudoStartPending();
        startGame({
          ...ludoConfiguration,
          two_player_mode: room.player_count === 2 ? ludoConfiguration.two_player_mode : 'single',
        });
      });
    }
  }
}

function renderLudoSeat(
  slot: number,
  player: { id: string; nickname: string } | undefined,
  currentPlayerId: string,
  connectedPlayerIds: ReadonlySet<string>,
  ownStatus: ConnectionStatus,
): string {
  if (!player) {
    return `<div class="ludo-seat ludo-seat-empty"><span class="ludo-seat-index">${slot}</span><span><strong>Open position</strong><small>Invite a player</small></span><span class="badge">Available</span></div>`;
  }
  const connected = player.id === currentPlayerId ? ownStatus === 'connected' : connectedPlayerIds.has(player.id);
  const host = slot === 1;
  return `<div class="ludo-seat ${player.id === currentPlayerId ? 'ludo-seat-self' : ''}"><span class="ludo-seat-index">${slot}</span><span class="ludo-seat-person"><strong>${escapeHtml(player.nickname)}${player.id === currentPlayerId ? ' (You)' : ''}</strong><small>${host ? 'Host' : 'Player'} · ${connected ? 'Connected' : 'Reconnecting'}</small></span><span class="badge ${connected ? 'badge-ok' : 'badge-warn'}">${connected ? 'Ready' : 'Offline'}</span></div>`;
}

function ludoOwnershipPreview(
  playerCount: number,
  configuration: { two_player_mode: string; host_colour: string; dice_mode: string; capture_reward: string },
): string {
  const dice = configuration.dice_mode === 'double' ? 'Two dice can be used independently; only double six earns a bonus roll.' : 'One six-sided die; rolling a six earns a bonus roll.';
  const capture = configuration.capture_reward === 'qualify' ? 'Captures qualify your token as home.' : 'Capturing token stays on its new square.';
  if (playerCount !== 2) return `${playerCount} players · one colour and four tokens each. ${dice} ${capture}`;
  if (configuration.two_player_mode === 'diagonal') {
    const opposites: Record<string, string> = { red: 'yellow', yellow: 'red', green: 'blue', blue: 'green' };
    return `Host controls ${configuration.host_colour} + ${opposites[configuration.host_colour]}; opponent controls the other diagonal pair. Eight tokens each. ${dice} ${capture}`;
  }
  const opposites: Record<string, string> = { red: 'yellow', yellow: 'red', green: 'blue', blue: 'green' };
  return `Host controls ${configuration.host_colour}; opponent controls ${opposites[configuration.host_colour]}. Four tokens each. ${dice} ${capture}`;
}

function renderConnectionBadge(
  status: ConnectionStatus,
  attempt: number,
): string {
  switch (status) {
    case 'connected':
      return `<span class="badge badge-ok">Live</span>`;
    case 'reconnecting':
      return `<span class="badge badge-warn">Reconnecting (${attempt})...</span>`;
    case 'connecting':
      return `<span class="badge">Connecting...</span>`;
    default:
      return `<span class="badge badge-err">Offline</span>`;
  }
}

function renderPlayerSlot(
  slot: 1 | 2,
  player: { id: string; nickname: string } | undefined,
  currentPlayerId: string,
  connectedPlayerIds: ReadonlySet<string>,
  ownStatus: ConnectionStatus,
): string {
  if (!player) {
    return `
      <div class="player-row player-empty">
        <span>Slot ${slot} · Waiting for player...</span>
        <span class="badge">Waiting</span>
      </div>
    `;
  }

  const isSelf = player.id === currentPlayerId;
  const isConnected = isSelf
    ? ownStatus === 'connected'
    : connectedPlayerIds.has(player.id);

  const presenceLabel = isConnected
    ? 'Connected'
    : isSelf
      ? 'Reconnecting'
      : 'Joined (offline)';
  const presenceClass = isConnected ? 'badge-ok' : 'badge-warn';

  return `
    <div class="player-row">
      <span>
        <strong>${escapeHtml(player.nickname)}</strong>
        ${isSelf ? '<span class="muted"> (You)</span>' : ''}
      </span>
      <span class="badge ${presenceClass}">${presenceLabel}</span>
    </div>
  `;
}
