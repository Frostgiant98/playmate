import { ApiError, fetchRoom, type RoomData } from '../services/api';
import { saveRecentRoom } from '../services/recentGames';
import { ReconnectingSocket } from '../services/ws';

export type ConnectionStatus =
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected'
  | 'error';

export interface RoomSessionSnapshot {
  room: RoomData | null;
  connectionStatus: ConnectionStatus;
  connectedPlayerIds: ReadonlySet<string>;
  reconnectAttempt: number;
  lastPongAt: number | null;
  error: string | null;
}

type StateListener = (snapshot: RoomSessionSnapshot) => void;

const FATAL_CLOSE_CODES = new Set([4401, 4403, 4404, 4410]);
const PING_INTERVAL_MS = 25_000;

export class RoomSessionController {
  private readonly inviteCode: string;
  private readonly playerId: string;
  private readonly token: string;
  private readonly listeners = new Set<StateListener>();

  private socket: ReconnectingSocket | null = null;
  private pingTimer: number | null = null;
  private destroyed = false;

  private room: RoomData | null = null;
  private connectionStatus: ConnectionStatus = 'connecting';
  private connectedPlayerIds = new Set<string>();
  private reconnectAttempt = 0;
  private lastPongAt: number | null = null;
  private error: string | null = null;

  constructor(inviteCode: string, playerId: string, token: string, initialRoom?: RoomData) {
    this.inviteCode = inviteCode;
    this.playerId = playerId;
    this.token = token;
    if (initialRoom) {
      this.room = initialRoom;
      saveRecentRoom(initialRoom);
    }
  }

  subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSnapshot(): RoomSessionSnapshot {
    return {
      room: this.room,
      connectionStatus: this.connectionStatus,
      connectedPlayerIds: new Set(this.connectedPlayerIds),
      reconnectAttempt: this.reconnectAttempt,
      lastPongAt: this.lastPongAt,
      error: this.error,
    };
  }

  async start(): Promise<void> {
    if (!this.room) {
      await this.refreshRoomState();
    }
    if (this.destroyed || this.error) return;

    const wsPath = `/rooms/${encodeURIComponent(this.inviteCode)}/?token=${encodeURIComponent(this.token)}`;
    this.socket = new ReconnectingSocket({
      path: wsPath,
      shouldReconnect: (event) => !FATAL_CLOSE_CODES.has(event.code),
      onOpen: (isReconnect) => {
        this.connectionStatus = 'connected';
        this.reconnectAttempt = 0;
        this.connectedPlayerIds.add(this.playerId);
        this.startPingLoop();
        this.emit();

        if (isReconnect) {
          void this.refreshRoomState();
        }
      },
      onMessage: (data) => {
        this.handleSocketMessage(data);
      },
      onReconnecting: (attempt) => {
        this.stopPingLoop();
        this.connectionStatus = 'reconnecting';
        this.reconnectAttempt = attempt;
        this.connectedPlayerIds.delete(this.playerId);
        this.emit();
      },
      onClose: (event) => {
        this.stopPingLoop();
        this.connectedPlayerIds.delete(this.playerId);
        if (FATAL_CLOSE_CODES.has(event.code)) {
          this.connectionStatus = 'error';
          this.error = this.describeCloseCode(event.code);
          this.emit();
        } else if (this.connectionStatus !== 'reconnecting') {
          this.connectionStatus = 'disconnected';
          this.emit();
        }
      },
    });

    this.socket.connect();
  }

  async refreshRoomState(): Promise<void> {
    try {
      const res = await fetchRoom(this.inviteCode);
      this.room = res.room;
      this.error = null;
      saveRecentRoom(res.room);
      this.emit();
    } catch (err) {
      if (err instanceof ApiError) {
        this.error = err.message;
      } else {
        this.error = 'Unable to load room state. Check your connection.';
      }
      this.connectionStatus = 'error';
      this.emit();
    }
  }

  sendPing(): void {
    this.socket?.sendJson({ type: 'ping' });
  }

  destroy(): void {
    this.destroyed = true;
    this.stopPingLoop();
    this.socket?.close();
    this.socket = null;
    this.listeners.clear();
  }

  private handleSocketMessage(data: unknown): void {
    if (!data || typeof data !== 'object') return;
    const msg = data as Record<string, unknown>;
    const type = msg.type;

    if (type === 'pong') {
      this.lastPongAt = Date.now();
      this.emit();
      return;
    }

    if (type === 'player.connected' && msg.player && typeof msg.player === 'object') {
      const player = msg.player as { id?: string };
      if (player.id) {
        this.connectedPlayerIds.add(player.id);
        this.emit();
        void this.refreshRoomState();
      }
      return;
    }

    if (type === 'player.disconnected' && msg.player && typeof msg.player === 'object') {
      const player = msg.player as { id?: string };
      if (player.id) {
        this.connectedPlayerIds.delete(player.id);
        this.emit();
      }
    }
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    this.pingTimer = window.setInterval(() => {
      this.sendPing();
    }, PING_INTERVAL_MS);
  }

  private stopPingLoop(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private describeCloseCode(code: number): string {
    switch (code) {
      case 4401:
        return 'Your guest session could not be verified.';
      case 4403:
        return 'You are not a player in this room.';
      case 4404:
        return 'This game room no longer exists.';
      case 4410:
        return 'This room invitation has expired.';
      default:
        return 'Disconnected from room.';
    }
  }

  private emit(): void {
    const snapshot = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }
}
