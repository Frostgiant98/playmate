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
      container.innerHTML = `
        <section class="card stack">
          <span class="badge">${escapeHtml(manifest?.mode ?? 'multiplayer')}</span>
          <h2 class="title-lg">${escapeHtml(gameName)}</h2>
          <p>You are already in this room as <strong>${escapeHtml(guest.player.nickname)}</strong>.</p>
          <div class="actions">
            <a class="btn" href="/room/${encodeURIComponent(room.invite_code)}" data-link>
              Enter Waiting Room
            </a>
            <a class="btn btn-secondary" href="/" data-link>Home</a>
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
          <p>This ${escapeHtml(gameName)} room already has two players.</p>
          <a class="btn" href="/" data-link>Start Your Own Game</a>
        </section>
      `;
      return;
    }

    container.innerHTML = `
      <section class="card stack">
        <div>
          <span class="badge">${escapeHtml(manifest?.mode ?? 'multiplayer')}</span>
          <h2 class="title-lg">Join ${escapeHtml(gameName)}</h2>
          <p>
            <strong>${escapeHtml(creator?.nickname ?? 'A friend')}</strong>
            invited you to play.
          </p>
        </div>

        <form id="join-room-form" class="stack">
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

  if (err instanceof ApiError) {
    if (err.status === 404) title = 'Invalid Invitation';
    if (err.status === 410) title = 'Invitation Expired';
  }

  container.innerHTML = `
    <section class="card stack">
      <h2>${escapeHtml(title)}</h2>
      <p>${escapeHtml(detail)}</p>
      <a class="btn" href="/" data-link>Browse Games</a>
    </section>
  `;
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
