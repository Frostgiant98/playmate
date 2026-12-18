import type { GameContext, GameModule } from '../types';

const dotsAndBoxesModule: GameModule = {
  manifest: {
    slug: 'dots-and-boxes',
    name: 'Dots and Boxes',
    description: 'Claim edges and complete more boxes than your opponent.',
    mode: 'turn-based',
  },
  mount(container: HTMLElement, _context: GameContext): void {
    container.innerHTML = `
      <section class="card">
        <h2>Dots and Boxes</h2>
        <p>Game module loaded lazily. Interface ready for implementation.</p>
      </section>
    `;
  },
  unmount(): void {},
};

export default dotsAndBoxesModule;
