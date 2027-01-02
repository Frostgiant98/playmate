import { getGameManifest } from '../games/registry';
import { ApiError, createRoom } from '../services/api';
import {
  ensureGuestIdentity,
  getCachedGuestSession,
  updateGuestNickname,
} from '../services/guest';
import { saveRecentRoom } from '../services/recentGames';
import { escapeHtml } from '../utils/html';

export function renderGameDetailsView(
  container: HTMLElement,
  slug: string,
  navigate: (path: string) => void,
): () => void {
  let cancelled = false;
  const manifest = getGameManifest(slug);

  if (!manifest) {
    container.innerHTML = `
      <section class="card">
        <h2>Game not found</h2>
        <p>No registered game matches "${escapeHtml(slug)}".</p>
        <a class="btn" href="/" data-link>Back to catalogue</a>
      </section>
    `;
    return () => {};
  }

  const cached = getCachedGuestSession();
  const showNicknameInput = !cached?.nicknameCustomized;

  container.innerHTML = `
    <div class="screen-header">
      <a class="back-link" href="/" data-link><span aria-hidden="true">←</span> Library</a>
      <span class="badge">${escapeHtml(manifest.mode === 'realtime' ? 'Quick play' : 'Turn based')}</span>
    </div>
    <section class="pre-game-layout">
      <div class="game-feature">
        <div>
          <p class="eyebrow">${slug === 'ludo' ? '2–4 player game' : 'Two-player game'}</p>
          <h1 class="title-lg">${escapeHtml(manifest.name)}</h1>
          <p>${escapeHtml(manifest.description)}</p>
        </div>
        <div class="game-feature-art" aria-hidden="true">${gameFeatureArt(manifest.slug)}</div>
      </div>

      <form id="create-challenge-form" class="join-identity stack">
        <div>
          <p class="eyebrow">Challenge</p>
          <h2>Create a room</h2>
        </div>
        ${
          showNicknameInput
            ? `
          <label class="field">
            <span class="field-label">Nickname (optional)</span>
            <input
              id="nickname-input"
              type="text"
              maxlength="32"
              placeholder="Leave blank for a random nickname"
              autocomplete="nickname"
            />
          </label>
        `
            : `
              <div class="player-summary">
                <span class="player-avatar">${escapeHtml(initialAvatar(cached?.player.nickname ?? 'P'))}</span>
                <span><strong>${escapeHtml(cached?.player.nickname ?? 'Guest')}</strong><br><span class="muted">Ready to play</span></span>
              </div>
            `
        }

        <p id="challenge-error" class="error-text" hidden></p>

        <div class="actions">
          <button id="create-btn" type="submit" class="btn">Create Challenge</button>
          <a class="btn btn-secondary" href="/" data-link>Back</a>
        </div>
      </form>
    </section>
  `;

  const form = container.querySelector<HTMLFormElement>('#create-challenge-form')!;
  const submitBtn = container.querySelector<HTMLButtonElement>('#create-btn')!;
  const errorEl = container.querySelector<HTMLParagraphElement>('#challenge-error')!;
  const nicknameInput = container.querySelector<HTMLInputElement>('#nickname-input');

  void ensureGuestIdentity().catch(() => {
    // Handled on submit if still offline.
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (cancelled) return;

    errorEl.hidden = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Creating room...';

    try {
      const nickname = nicknameInput?.value.trim() ?? '';
      const session = nickname
        ? await updateGuestNickname(nickname)
        : await ensureGuestIdentity();

      const { room } = await createRoom(session.token, manifest.slug);
      saveRecentRoom(room);

      if (!cancelled) {
        navigate(`/room/${encodeURIComponent(room.invite_code)}`);
      }
    } catch (err) {
      if (cancelled) return;
      errorEl.textContent =
        err instanceof ApiError
          ? err.message
          : 'Could not create room. Please check your connection and try again.';
      errorEl.hidden = false;
      submitBtn.disabled = false;
      submitBtn.textContent = 'Create Challenge';
    }
  });

  return () => {
    cancelled = true;
  };
}

function initialAvatar(nickname: string): string {
  return nickname.trim().charAt(0).toUpperCase() || 'P';
}

function gameFeatureArt(slug: string): string {
  if (slug === 'tic-tac-toe') {
    return '<span class="mini-board"><i>X</i><i></i><i>O</i><i></i><i>X</i><i></i><i>O</i><i></i><i>X</i></span>';
  }
  if (slug === 'rock-paper-scissors') {
    return '<span class="rps-art"><i>●</i><i>▤</i><i>✂</i></span>';
  }
  if (slug === 'connect-four') {
    return '<span class="disc-board"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span>';
  }
  if (slug === 'ludo') {
    return '<span class="ludo-art"><i></i><i></i><i></i><i></i><b>✦</b></span>';
  }
  return '<span class="mini-board"><i>•</i><i>•</i><i>•</i></span>';
}
