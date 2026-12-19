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
    <section class="card stack">
      <div>
        <span class="badge">${escapeHtml(manifest.mode)}</span>
        <h2 class="title-lg">${escapeHtml(manifest.name)}</h2>
        <p>${escapeHtml(manifest.description)}</p>
      </div>

      <form id="create-challenge-form" class="stack">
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
            : `<p class="muted">Playing as <strong>${escapeHtml(cached.player.nickname)}</strong></p>`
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
