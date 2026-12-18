export type GameMode = 'realtime' | 'turn-based';

export interface GameManifest {
  slug: string;
  name: string;
  description: string;
  mode: GameMode;
}

export interface GameContext {
  inviteCode?: string;
  sendMove?: (move: unknown) => void;
}

export interface GameModule {
  manifest: GameManifest;
  mount(container: HTMLElement, context: GameContext): void;
  unmount(): void;
}

export type GameLoader = () => Promise<{ default: GameModule }>;
