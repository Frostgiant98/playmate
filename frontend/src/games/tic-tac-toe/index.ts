import type { GameContext, GameModule } from '../types';

const ticTacToeModule: GameModule = {
  manifest: {
    slug: 'tic-tac-toe',
    name: 'Tic Tac Toe',
    description: 'Classic 3x3 grid duel.',
    mode: 'turn-based',
  },
  mount(container: HTMLElement, _context: GameContext): void {
    container.innerHTML = `
      <section class="card">
        <h2>Tic Tac Toe</h2>
        <p>Game module loaded lazily. Interface ready for implementation.</p>
      </section>
    `;
  },
  unmount(): void {},
};

export default ticTacToeModule;
