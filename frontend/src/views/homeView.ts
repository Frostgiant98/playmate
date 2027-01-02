import { getGameManifest, listGames } from '../games/registry';
import { ensureGuestIdentity, getCachedGuestSession } from '../services/guest';
import { listRecentRooms } from '../services/recentGames';
import { escapeHtml } from '../utils/html';

export function renderHomeView(container: HTMLElement): () => void {
  let cancelled = false;

  const render = (nickname: string | null) => {
    if (cancelled) return;

    const cards = listGames()
      .map((game) => {
        const art = gameArt(game.slug);
        return `
          <article class="game-card game-card-${escapeHtml(game.slug)}">
            <div class="game-art" aria-hidden="true">${art}</div>
            <div class="game-card-content">
              <span class="game-mode">${escapeHtml(game.mode === 'realtime' ? 'Quick play' : 'Turn based')}</span>
              <h2>${escapeHtml(game.name)}</h2>
              <p>${escapeHtml(game.description)}</p>
              <a class="game-play-link" href="/games/${encodeURIComponent(game.slug)}" data-link>
                Play <span aria-hidden="true">→</span>
              </a>
            </div>
          </article>
        `;
      })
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
      <section class="home-hero">
        <div>
          <p class="eyebrow">Game library</p>
          <h1>Choose a game</h1>
          <p class="hero-copy">Two people. One link. Start a friendly match.</p>
        </div>
        ${guestBanner}
      </section>
      <section class="game-grid" aria-label="Game library">${cards}</section>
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

function gameArt(slug: string): string {
  switch (slug) {
    case 'tic-tac-toe':
      return '<span class="mini-board"><i>X</i><i></i><i>O</i><i></i><i>X</i><i></i><i>O</i><i></i><i>X</i></span>';
    case 'rock-paper-scissors':
      return '<span class="rps-art"><i>●</i><i>▤</i><i>✂</i></span>';
    case 'connect-four':
      return '<span class="disc-board"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span>';
    case 'ludo':
      return '<span class="ludo-art"><i></i><i></i><i></i><i></i><b>✦</b></span>';
    default:
      return '<span class="mini-board"><i>•</i><i>•</i><i>•</i></span>';
  }
}
