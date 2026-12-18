import type { GameContext, GameModule } from '../types';

const connectFourModule: GameModule = {
  manifest: {
    slug: 'connect-four',
    name: 'Connect Four',
    description: 'Drop discs to align four in a row.',
    mode: 'turn-based',
  },
  mount(container: HTMLElement, _context: GameContext): void {
    container.innerHTML = `
      <section class="card">
        <h2>Connect Four</h2>
        <p>Game module loaded lazily. Interface ready for implementation.</p>
      </section>
    `;
  },
  unmount(): void {},
};

export default connectFourModule;
