import './styles/base.css';
import { listGames, loadGameModule } from './games/registry';
import type { GameModule } from './games/types';
import { Router } from './router';

const root = document.querySelector<HTMLDivElement>('#app');
if (!root) {
  throw new Error('Root #app element not found');
}

root.innerHTML = `
  <div class="app-shell">
    <header class="app-header">
      <a class="brand" href="/" data-link>Playmate</a>
      <span class="tagline">Two people. One link. Endless ways to play.</span>
    </header>
    <main id="view"></main>
  </div>
`;

const viewEl = root.querySelector<HTMLElement>('#view')!;
let activeGame: GameModule | null = null;

function clearActiveGame(): void {
  if (activeGame) {
    activeGame.unmount();
    activeGame = null;
  }
}

function renderHome(): void {
  clearActiveGame();
  const cards = listGames()
    .map(
      (game) => `
      <article class="card">
        <span class="badge">${game.mode}</span>
        <h2>${game.name}</h2>
        <p>${game.description}</p>
        <a class="btn" href="/games/${game.slug}" data-link>Open</a>
      </article>
    `,
    )
    .join('');

  viewEl.innerHTML = `<section class="game-grid">${cards}</section>`;
}

async function renderGameRoute(slug: string): Promise<void> {
  clearActiveGame();
  viewEl.innerHTML = `<p class="tagline">Loading ${slug}...</p>`;

  const gameModule = await loadGameModule(slug);
  if (!gameModule) {
    viewEl.innerHTML = `
      <section class="card">
        <h2>Game not found</h2>
        <p>No registered game matches "${slug}".</p>
        <a class="btn" href="/" data-link>Back to catalogue</a>
      </section>
    `;
    return;
  }

  viewEl.innerHTML = '';
  const mountNode = document.createElement('div');
  viewEl.appendChild(mountNode);

  activeGame = gameModule;
  gameModule.mount(mountNode, {});
}

const router = new Router();
router
  .add('/', () => {
    renderHome();
  })
  .add('/games/:slug', async (params) => {
    await renderGameRoute(params.slug);
  })
  .onNotFound(() => {
    clearActiveGame();
    viewEl.innerHTML = `
      <section class="card">
        <h2>Page not found</h2>
        <a class="btn" href="/" data-link>Return home</a>
      </section>
    `;
  });

router.start();
