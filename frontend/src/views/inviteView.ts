import { getGameManifest } from '../games/registry';
import { ApiError, fetchRoom, joinRoom, type RoomData } from '../services/api';
import {
  ensureGuestIdentity,
  updateGuestNickname,
  type GuestSession,
} from '../services/guest';
import { saveRecentRoom } from '../services/recentGames';
import { escapeHtml } from '../utils/html';

export function renderInviteView(
  container: HTMLElement,
  inviteCode: string,
  navigate: (path: string) => void,
): () => void {
  let cancelled = false;

  container.innerHTML = `
    <section class="card">
      <p class="muted">Loading invitation...</p>
    </section>
  `;

  void (async () => {
    let room: RoomData | null = null;
    let guest: GuestSession | null = null;

    try {
      const [roomRes, guestRes] = await Promise.all([
        fetchRoom(inviteCode),
        ensureGuestIdentity(),
      ]);
      room = roomRes.room;
      guest = guestRes;
    } catch (err) {
      if (cancelled) return;
      renderInviteError(container, err);
      return;
    }

    if (cancelled || !room || !guest) return;

    const manifest = getGameManifest(room.game);
    const gameName = manifest ? manifest.name : room.game;
    const creator = room.players[0];
    const alreadyMember = room.players.some((p) => p.id === guest!.player.id);

    if (alreadyMember) {
      saveRecentRoom(room);
      const isHost = creator?.id === guest.player.id;
      const statusMsg =
        room.status === 'completed'
          ? 'This match has finished. Reopen the room to view results or request a rematch.'
          : room.game_state
            ? 'Your match is already in progress.'
            : isHost
              ? 'You created this room. Reopen it to wait for your opponent.'
              : 'You are already in this room.';
      container.innerHTML = `
        <div class="screen-header">
          <a class="back-link" href="/" data-link><span aria-hidden="true">←</span> Library</a>
          <span class="badge">${escapeHtml(manifest?.mode ?? 'multiplayer')}</span>
        </div>
        <section class="join-layout">
          <div class="game-feature">
            <div>
              <p class="eyebrow">Invitation</p>
              <h1 class="title-lg">${escapeHtml(gameName)}</h1>
              <p>${escapeHtml(statusMsg)}</p>
            </div>
          </div>
          <div class="join-identity">
            <div class="player-summary">
              <span class="player-avatar">${escapeHtml(guest.player.nickname.charAt(0).toUpperCase())}</span>
              <span><strong>${escapeHtml(guest.player.nickname)}</strong><br><span class="muted">You are already in this room</span></span>
            </div>
            <div class="actions">
              <a class="btn" href="/room/${encodeURIComponent(room.invite_code)}" data-link>
                ${room.game_state ? 'Return to Game' : 'Enter Waiting Room'}
              </a>
              <a class="btn btn-secondary" href="/" data-link>Library</a>
            </div>
          </div>
        </section>
      `;
      return;
    }

    if (room.status === 'completed') {
      container.innerHTML = `
        <section class="card stack">
          <h2>Game Completed</h2>
          <p>This ${escapeHtml(gameName)} match has already ended.</p>
          <a class="btn" href="/" data-link>Browse Games</a>
        </section>
      `;
      return;
    }

    if (room.is_full) {
      container.innerHTML = `
        <section class="card stack">
          <h2>Room Full</h2>
          <p>This ${escapeHtml(gameName)} room already has all ${room.max_players} player positions filled or the match has started.</p>
          <a class="btn" href="/" data-link>Start Your Own Game</a>
        </section>
      `;
      return;
    }

    container.innerHTML = `
      <div class="screen-header">
        <a class="back-link" href="/" data-link><span aria-hidden="true">←</span> Library</a>
        <span class="badge">${escapeHtml(manifest?.mode ?? 'multiplayer')}</span>
      </div>
      <section class="join-layout">
        <div class="game-feature">
          <div>
            <p class="eyebrow">Invitation</p>
            <h1 class="title-lg">Join ${escapeHtml(gameName)}</h1>
            <p>
              <strong>${escapeHtml(creator?.nickname ?? 'A friend')}</strong>
              invited you to play.
            </p>
          </div>
        </div>

        <form id="join-room-form" class="join-identity stack">
          ${
            !guest.nicknameCustomized
              ? `
            <label class="field">
              <span class="field-label">Your nickname (optional)</span>
              <input
                id="join-nickname"
                type="text"
                maxlength="32"
                placeholder="Default: ${escapeHtml(guest.player.nickname)}"
                autocomplete="nickname"
              />
            </label>
          `
              : `<p class="muted">Joining as <strong>${escapeHtml(guest.player.nickname)}</strong></p>`
          }

          <p id="join-error" class="error-text" hidden></p>

          <div class="actions">
            <button id="join-btn" type="submit" class="btn">Join Game</button>
          </div>
        </form>
      </section>
    `;

    const form = container.querySelector<HTMLFormElement>('#join-room-form')!;
    const joinBtn = container.querySelector<HTMLButtonElement>('#join-btn')!;
    const errorEl = container.querySelector<HTMLParagraphElement>('#join-error')!;
    const nicknameInput = container.querySelector<HTMLInputElement>('#join-nickname');

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (cancelled) return;

      errorEl.hidden = true;
      joinBtn.disabled = true;
      joinBtn.textContent = 'Joining...';

      try {
        const nickname = nicknameInput?.value.trim() ?? '';
        const activeGuest = nickname
          ? await updateGuestNickname(nickname)
          : await ensureGuestIdentity();

        const joined = await joinRoom(activeGuest.token, inviteCode);
        saveRecentRoom(joined.room);

        if (!cancelled) {
          navigate(`/room/${encodeURIComponent(joined.room.invite_code)}`);
        }
      } catch (err) {
        if (cancelled) return;
        errorEl.textContent = formatRoomError(err);
        errorEl.hidden = false;
        joinBtn.disabled = false;
        joinBtn.textContent = 'Join Game';
      }
    });
  })();

  return () => {
    cancelled = true;
  };
}

function renderInviteError(container: HTMLElement, err: unknown): void {
  let title = 'Invitation Unavailable';
  const detail = formatRoomError(err);
  let canRetry = true;

  if (err instanceof ApiError) {
    if (err.status === 404) {
      title = 'Invalid Invitation';
      canRetry = false;
    } else if (err.status === 410) {
      title = 'Invitation Expired';
      canRetry = false;
    }
  }

  container.innerHTML = `
    <section class="card stack">
      <h2>${escapeHtml(title)}</h2>
      <p>${escapeHtml(detail)}</p>
      <div class="actions">
        ${canRetry ? '<button id="retry-invite-btn" type="button" class="btn">Try Again</button>' : ''}
        <a class="btn ${canRetry ? 'btn-secondary' : ''}" href="/" data-link>Browse Games</a>
      </div>
    </section>
  `;

  container
    .querySelector<HTMLButtonElement>('#retry-invite-btn')
    ?.addEventListener('click', () => {
      window.location.reload();
    });
}

function formatRoomError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'room_not_found') {
      return 'We could not find a game room for this invitation link.';
    }
    if (err.code === 'room_expired') {
      return 'This invitation link has expired. Ask your friend for a new one.';
    }
    if (err.code === 'room_full') {
      return 'This room already has two players.';
    }
    return err.message;
  }
  return 'Network error while loading the invitation. Please try again.';
}
