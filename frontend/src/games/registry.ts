import type { GameLoader, GameManifest, GameModule } from './types';

interface RegisteredGame {
  manifest: GameManifest;
  load: GameLoader;
}

const GAME_CATALOGUE: RegisteredGame[] = [
  {
    manifest: {
      slug: 'tic-tac-toe',
      name: 'Tic Tac Toe',
      description: 'Classic 3x3 grid duel.',
      mode: 'turn-based',
    },
    load: () => import('./tic-tac-toe/index.ts'),
  },
  {
    manifest: {
      slug: 'rock-paper-scissors',
      name: 'Rock Paper Scissors',
      description: 'Fast simultaneous best-of-rounds showdown.',
      mode: 'realtime',
    },
    load: () => import('./rock-paper-scissors/index.ts'),
  },
  {
    manifest: {
      slug: 'connect-four',
      name: 'Connect Four',
      description: 'Drop discs to align four in a row.',
      mode: 'turn-based',
    },
    load: () => import('./connect-four/index.ts'),
  },
  {
    manifest: {
      slug: 'ludo',
      name: 'Ludo',
      description: 'Race four tokens home, capture rivals and choose your dice.',
      mode: 'turn-based',
    },
    load: () => import('./ludo/index.ts'),
  },
  {
    manifest: {
      slug: 'dots-and-boxes',
      name: 'Dots and Boxes',
      description: 'Claim edges and complete more boxes than your opponent.',
      mode: 'turn-based',
    },
    load: () => import('./dots-and-boxes/index.ts'),
  },
];

export function listGames(): GameManifest[] {
  return GAME_CATALOGUE.map((entry) => entry.manifest);
}

export function getGameManifest(slug: string): GameManifest | undefined {
  return GAME_CATALOGUE.find((entry) => entry.manifest.slug === slug)?.manifest;
}

export async function loadGameModule(slug: string): Promise<GameModule | null> {
  const entry = GAME_CATALOGUE.find((item) => item.manifest.slug === slug);
  if (!entry) return null;

  const mod = await entry.load();
  return mod.default;
}
