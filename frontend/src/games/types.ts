import type { RoomData } from '../services/api';

export type GameMode = 'realtime' | 'turn-based';

export interface GameManifest {
  slug: string;
  name: string;
  description: string;
  mode: GameMode;
}

export interface GameContext {
  inviteCode?: string;
  playerId?: string;
  room?: RoomData;
  gameState?: unknown | null;
  connectedPlayerIds?: ReadonlySet<string>;
  connectionStatus?: string;
  actionError?: string | null;
  rematchNotice?: string | null;
  pendingRematch?: boolean;
  pendingMoveIds?: readonly string[];
  pendingLudoTurn?: LudoTurnSubmission | null;
  sendMove?: (move: Record<string, unknown>) => string | undefined;
  submitLudoTurn?: (turn: LudoTurnSubmission) => boolean;
  startGame?: (configuration: Record<string, unknown>) => void;
  requestRematch?: (bestOf?: 3 | 5) => void;
  acceptRematch?: (bestOf?: 3 | 5) => void;
  declineRematch?: () => void;
}

export interface LudoTurnSubmission {
  event_id: string;
  game: 'ludo';
  room_id: string;
  player_id: string;
  expected_version: number;
  turn_id: number;
  rolls: number[][];
  moves: Array<{ roll_index: number; die_index: number; colour: string; token: number }>;
}

export interface GameModule {
  manifest: GameManifest;
  mount(container: HTMLElement, context: GameContext): void;
  update?(context: GameContext): void;
  unmount(): void;
}

export type GameLoader = () => Promise<{ default: GameModule }>;
