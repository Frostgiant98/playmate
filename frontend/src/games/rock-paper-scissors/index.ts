import type { GameContext, GameModule } from '../types';

const rockPaperScissorsModule: GameModule = {
  manifest: {
    slug: 'rock-paper-scissors',
    name: 'Rock Paper Scissors',
    description: 'Fast simultaneous best-of-rounds showdown.',
    mode: 'realtime',
  },
  mount(container: HTMLElement, _context: GameContext): void {
    container.innerHTML = `
      <section class="card">
        <h2>Rock Paper Scissors</h2>
        <p>Game module loaded lazily. Interface ready for implementation.</p>
      </section>
    `;
  },
  unmount(): void {},
};

export default rockPaperScissorsModule;
