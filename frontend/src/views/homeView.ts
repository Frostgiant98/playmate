import { getGameManifest, listGames } from '../games/registry';
import { ensureGuestIdentity, getCachedGuestSession } from '../services/guest';
import { listRecentRooms } from '../services/recentGames';
import { escapeHtml } from '../utils/html';

export function renderHomeView(container: HTMLElement): () => void {
  let cancelled = false;

  const render = (nickname: string | null) => {
    if (cancelled) return;

    const cards = listGames()
      .map(
        (game) => `
        <article class="card">
          <span class="badge">${escapeHtml(game.mode)}</span>
          <h2>${escapeHtml(game.name)}</h2>
          <p>${escapeHtml(game.description)}</p>
          <a class="btn" href="/games/${encodeURIComponent(game.slug)}" data-link>Play</a>
        </article>
      `,
      )
      .join('');

    const recent = listRecentRooms();
    const recentSection =
      recent.length > 0
        ? `
        <section class="recent-section">
          <h2 class="section-title">Recent Games</h2>
          <div class="recent-list">
            ${recent
              .map((item) => {
                const gameMeta = getGameManifest(item.game);
                const label = gameMeta ? gameMeta.name : item.game;
                return `
                  <a class="recent-item" href="/room/${encodeURIComponent(item.inviteCode)}" data-link>
                    <div>
                      <strong>${escapeHtml(label)}</strong>
                      <span class="muted"> · ${escapeHtml(item.status)}</span>
                    </div>
                    <span class="badge">Reopen</span>
                  </a>
                `;
              })
              .join('')}
          </div>
        </section>
      `
        : '';

    const guestBanner = nickname
      ? `<p class="guest-pill">Playing as <strong>${escapeHtml(nickname)}</strong></p>`
      : `<p class="guest-pill muted">Preparing guest session...</p>`;

    container.innerHTML = `
      ${guestBanner}
      <section class="game-grid">${cards}</section>
      ${recentSection}
    `;
  };

  const cached = getCachedGuestSession();
  render(cached ? cached.player.nickname : null);

  void ensureGuestIdentity()
    .then((session) => {
      render(session.player.nickname);
    })
    .catch(() => {
      // Keep catalogue usable even if guest endpoint is temporarily unreachable.
    });

  return () => {
    cancelled = true;
  };
}
