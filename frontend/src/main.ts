import './styles/base.css';
import { Router } from './router';
import { renderGameDetailsView } from './views/gameDetailsView';
import { renderHomeView } from './views/homeView';
import { renderInviteView } from './views/inviteView';
import { renderWaitingRoomView } from './views/waitingRoomView';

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
let cleanupCurrentView: (() => void) | null = null;

function mountView(cleanup: () => void): void {
  cleanupCurrentView?.();
  cleanupCurrentView = cleanup;
}

const router = new Router();
router
  .add('/', () => {
    mountView(renderHomeView(viewEl));
  })
  .add('/games/:slug', (params) => {
    mountView(
      renderGameDetailsView(viewEl, params.slug, (path) => router.navigate(path)),
    );
  })
  .add('/g/:invite_code', (params) => {
    mountView(
      renderInviteView(viewEl, params.invite_code, (path) => router.navigate(path)),
    );
  })
  .add('/room/:invite_code', (params) => {
    mountView(renderWaitingRoomView(viewEl, params.invite_code));
  })
  .onNotFound(() => {
    mountView(() => {});
    viewEl.innerHTML = `
      <section class="card stack">
        <h2>Page not found</h2>
        <a class="btn" href="/" data-link>Return home</a>
      </section>
    `;
  });

router.start();
