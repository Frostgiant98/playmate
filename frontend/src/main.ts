import './styles/base.css';
import { Router } from './router';
import { renderGameDetailsView } from './views/gameDetailsView';
import { renderHomeView } from './views/homeView';
import { renderInviteView } from './views/inviteView';
import { renderWaitingRoomView } from './views/waitingRoomView';
import { applyTheme, getInitialTheme, toggleTheme } from './services/theme';
import { confirmLeaveActiveRoom } from './services/navigationGuard';

const root = document.querySelector<HTMLDivElement>('#app');
if (!root) {
  throw new Error('Root #app element not found');
}

root.innerHTML = `
  <div class="app-shell">
    <header class="app-header">
      <a class="brand" href="/" data-link aria-label="Playmate library">
        <span class="brand-mark" aria-hidden="true">P</span>
        <span>Playmate</span>
      </a>
      <div class="app-header-actions">
        <a class="library-link" href="/" data-link>Library</a>
        <button id="theme-toggle" class="theme-toggle" type="button" aria-label="Switch theme"></button>
      </div>
    </header>
    <main id="view" class="app-view"></main>
  </div>
`;

applyTheme(getInitialTheme());
const themeToggle = root.querySelector<HTMLButtonElement>('#theme-toggle');
const updateThemeToggle = () => {
  if (!themeToggle) return;
  const theme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  themeToggle.textContent = theme === 'light' ? '☾' : '☀';
  themeToggle.setAttribute('aria-pressed', theme === 'dark' ? 'true' : 'false');
  themeToggle.title = theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme';
};
updateThemeToggle();
themeToggle?.addEventListener('click', () => {
  toggleTheme();
  updateThemeToggle();
});

const viewEl = root.querySelector<HTMLElement>('#view')!;
let cleanupCurrentView: (() => void) | null = null;

function mountView(cleanup: () => void): void {
  cleanupCurrentView?.();
  cleanupCurrentView = cleanup;
}

const router = new Router();
router
  .setBeforeNavigate(confirmLeaveActiveRoom)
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
