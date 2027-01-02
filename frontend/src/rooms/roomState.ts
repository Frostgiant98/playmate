import { ApiError, fetchRoom, type RoomData } from '../services/api';
import { saveRecentRoom } from '../services/recentGames';
import { ReconnectingSocket } from '../services/ws';
import { markMoveTiming } from '../services/inputPerformance';
import type { LudoTurnSubmission } from '../games/types';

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
  actionError: string | null;
  rematchNotice: string | null;
  pendingMoveCount: number | null;
  pendingMoveIds: readonly string[];
  pendingLudoTurn: LudoTurnSubmission | null;
  pendingRematch: boolean;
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
  private actionError: string | null = null;
  private rematchNotice: string | null = null;
  private pendingMoveCount: number | null = null;
  private pendingMoveIds = new Set<string>();
  private pendingMoves = new Map<string, Record<string, unknown>>();
  private pendingLudoTurn: LudoTurnSubmission | null = null;
  private pendingRematch = false;
  private readonly onVisibilityChange = () => {
    if (this.destroyed || document.visibilityState !== 'visible') return;
    if (this.connectionStatus === 'connected') {
      this.sendPing();
      void this.refreshRoomState();
    } else if (
      this.connectionStatus === 'reconnecting' ||
      this.connectionStatus === 'disconnected'
    ) {
      this.socket?.reconnectNow();
    }
  };
  private readonly onOnline = () => {
    if (this.destroyed) return;
    if (
      this.connectionStatus === 'reconnecting' ||
      this.connectionStatus === 'disconnected'
    ) {
      this.socket?.reconnectNow();
    }
  };

  constructor(
    inviteCode: string,
    playerId: string,
    token: string,
    initialRoom?: RoomData,
  ) {
    this.inviteCode = inviteCode;
    this.playerId = playerId;
    this.token = token;
    this.pendingLudoTurn = this.readPendingLudoTurn();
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
      actionError: this.actionError,
      rematchNotice: this.rematchNotice,
      pendingMoveCount: this.pendingMoveCount,
      pendingMoveIds: Array.from(this.pendingMoveIds),
      pendingLudoTurn: this.pendingLudoTurn,
      pendingRematch: this.pendingRematch,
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
        this.pendingMoveCount = null;
        this.actionError = null;
        this.connectedPlayerIds.add(this.playerId);
        this.startPingLoop();
        this.emit();

        if (isReconnect || this.pendingLudoTurn) {
          void this.refreshRoomState().finally(() => {
            const room = this.room;
            const round = room?.game_state?.round;
            const moveNumber =
              typeof room?.game_state?.move_count === 'number'
                ? room.game_state.move_count
                : undefined;
            for (const [moveId, payload] of this.pendingMoves) {
              this.socket?.sendJson({
                ...payload,
                move_id: moveId,
                round,
                move_number: moveNumber,
              });
            }
            this.reconcilePendingLudoTurn();
          });
        }
      },
      onMessage: (data) => {
        this.handleSocketMessage(data);
      },
      onReconnecting: (attempt) => {
        this.stopPingLoop();
        this.connectionStatus = 'reconnecting';
        this.reconnectAttempt = attempt;
        this.pendingMoveCount = null;
        this.connectedPlayerIds.delete(this.playerId);
        this.emit();
      },
      onClose: (event) => {
        this.stopPingLoop();
        this.pendingMoveCount = null;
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
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    window.addEventListener('online', this.onOnline);
  }

  async refreshRoomState(): Promise<void> {
    try {
      const res = await fetchRoom(this.inviteCode);
      if (!this.isOlderRoomState(res.room, this.room)) {
        this.room = res.room;
        saveRecentRoom(res.room);
      }
      this.error = null;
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

  sendMove(move: Record<string, unknown>): string | undefined {
    if (this.connectionStatus !== 'connected') {
      this.actionError = 'Reconnecting… please wait a moment.';
      this.emit();
      return undefined;
    }

    const gameState = this.room?.game_state;
    const currentMoveCount =
      gameState && typeof gameState.move_count === 'number'
        ? gameState.move_count
        : null;

    if (
      currentMoveCount !== null &&
      this.pendingMoveCount === currentMoveCount
    ) {
      return undefined;
    }

    this.actionError = null;
    if (currentMoveCount !== null) {
      this.pendingMoveCount = currentMoveCount;
    }

    const moveId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    this.pendingMoveIds.add(moveId);
    const payload: Record<string, unknown> = {
      type: 'game.move',
      move_id: moveId,
      round: gameState?.round,
      move_number: currentMoveCount ?? undefined,
      ...move,
    };
    this.pendingMoves.set(moveId, payload);
    const sent = this.socket?.sendJson(payload);
    if (!sent) {
      this.pendingMoveCount = null;
      this.pendingMoveIds.delete(moveId);
      this.pendingMoves.delete(moveId);
      this.actionError = 'Not connected to room.';
      this.emit();
      return undefined;
    }
    return moveId;
  }

  submitLudoTurn(turn: LudoTurnSubmission): boolean {
    if (this.pendingLudoTurn) {
      this.actionError = 'The previous turn is still being synchronized.';
      this.emit();
      return false;
    }
    if (turn.room_id !== this.inviteCode || turn.player_id !== this.playerId || turn.game !== 'ludo') {
      this.actionError = 'The turn does not match this room.';
      this.emit();
      return false;
    }
    this.pendingLudoTurn = turn;
    this.persistPendingLudoTurn();
    this.actionError = this.sendPendingLudoTurn()
      ? null
      : 'Turn saved. Reconnecting before synchronization.';
    this.emit();
    return true;
  }

  startGame(configuration: Record<string, unknown>): void {
    if (this.connectionStatus !== 'connected') {
      this.actionError = 'Reconnect before starting the match.';
      this.emit();
      return;
    }
    this.actionError = null;
    if (!this.socket?.sendJson({ type: 'game.start', configuration })) {
      this.actionError = 'Not connected to room.';
    }
    this.emit();
  }

  requestRematch(bestOf?: 3 | 5): void {
    const round = this.room?.game_state?.round;
    this.actionError = null;
    this.rematchNotice = null;
    this.pendingRematch = true;
    const sent = this.socket?.sendJson({
      type: 'rematch.requested',
      round,
      best_of: bestOf,
    });
    if (!sent) {
      this.pendingRematch = false;
      this.actionError = 'Not connected to room.';
    }
    this.emit();
  }

  acceptRematch(bestOf?: 3 | 5): void {
    const round = this.room?.game_state?.round;
    this.actionError = null;
    this.rematchNotice = null;
    this.socket?.sendJson({
      type: 'rematch.accepted',
      round,
      best_of: bestOf,
    });
  }

  declineRematch(): void {
    const round = this.room?.game_state?.round;
    this.actionError = null;
    this.socket?.sendJson({ type: 'rematch.declined', round });
  }

  destroy(): void {
    this.destroyed = true;
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    window.removeEventListener('online', this.onOnline);
    this.stopPingLoop();
    this.socket?.close();
    this.socket = null;
    this.listeners.clear();
  }

  private handleSocketMessage(data: unknown): void {
    if (!data || typeof data !== 'object') return;
    const msg = data as Record<string, unknown>;
    const type = msg.type;
    const moveId =
      typeof msg.move_id === 'string' ? msg.move_id : null;

    if (type === 'move.accepted' && moveId) {
      this.pendingMoveIds.delete(moveId);
      this.pendingMoves.delete(moveId);
      markMoveTiming(moveId, 'acknowledgedAt');
      this.pendingMoveCount = null;
      this.emit();
      return;
    }

    if (type === 'move.rejected' && moveId) {
      this.pendingMoveIds.delete(moveId);
      this.pendingMoves.delete(moveId);
      this.pendingMoveCount = null;
      this.actionError =
        typeof msg.detail === 'string'
          ? msg.detail
          : 'Move could not be accepted.';
      void this.refreshRoomState();
      this.emit();
      return;
    }

    if (type === 'pong') {
      this.lastPongAt = Date.now();
      this.emit();
      return;
    }

    if (type === 'error') {
      this.pendingMoveCount = null;
      if (typeof msg.move_id === 'string') {
        this.pendingMoveIds.delete(msg.move_id);
        this.pendingMoves.delete(msg.move_id);
      }
      this.pendingRematch = false;
      this.actionError =
        typeof msg.detail === 'string'
          ? msg.detail
          : typeof msg.error === 'string'
            ? msg.error
            : 'Action could not be completed.';
      this.emit();
      return;
    }

    if (type === 'game.turn.rejected') {
      const eventId = typeof msg.event_id === 'string' ? msg.event_id : null;
      if (eventId && this.pendingLudoTurn?.event_id === eventId) {
        this.clearPendingLudoTurn();
      }
      this.actionError = typeof msg.detail === 'string'
        ? msg.detail
        : typeof msg.error === 'string' ? msg.error : 'Turn could not be accepted.';
      this.applyRoomPayload(msg);
      this.emit();
      return;
    }

    if (
      type === 'player.connected' &&
      msg.player &&
      typeof msg.player === 'object'
    ) {
      const player = msg.player as { id?: string };
      if (player.id) {
        this.connectedPlayerIds.add(player.id);
        this.emit();
        void this.refreshRoomState();
      }
      return;
    }

    if (
      type === 'player.disconnected' &&
      msg.player &&
      typeof msg.player === 'object'
    ) {
      const player = msg.player as { id?: string };
      if (player.id) {
        this.connectedPlayerIds.delete(player.id);
        this.emit();
      }
      return;
    }

    if (
      type === 'game.started' ||
      type === 'game.state' ||
      type === 'game.updated' ||
      type === 'game.completed'
      || type === 'game.turn.accepted'
      || type === 'game.turn.completed'
      || type === 'game.turn.expired'
    ) {
      this.pendingMoveCount = null;
      if (typeof msg.move_id === 'string') {
        this.pendingMoveIds.delete(msg.move_id);
        this.pendingMoves.delete(msg.move_id);
      }
      this.actionError = null;
      if ((type === 'game.turn.accepted' || type === 'game.turn.completed')
        && typeof msg.event_id === 'string'
        && msg.event_id === this.pendingLudoTurn?.event_id) {
        this.clearPendingLudoTurn();
      }
      if (type === 'game.turn.expired') {
        this.clearPendingLudoTurn();
      }
      if (type === 'game.started') {
        this.rematchNotice = null;
      }
      this.applyRoomPayload(msg);
      return;
    }

    if (type === 'rematch.requested') {
      this.pendingRematch = false;
      this.applyRoomPayload(msg);
      const requester = msg.requested_by as { id?: string; nickname?: string } | undefined;
      if (requester?.id === this.playerId) {
        this.rematchNotice = 'Rematch requested. Waiting for opponent…';
      } else {
        this.rematchNotice = `${requester?.nickname ?? 'Opponent'} wants a rematch!`;
      }
      this.emit();
      return;
    }

    if (type === 'rematch.accepted') {
      this.pendingMoveCount = null;
      this.pendingRematch = false;
      this.actionError = null;
      this.rematchNotice = null;
      this.applyRoomPayload(msg);
      return;
    }

    if (type === 'rematch.declined') {
      this.pendingRematch = false;
      this.applyRoomPayload(msg);
      const decliner = msg.declined_by as { id?: string; nickname?: string } | undefined;
      this.rematchNotice =
        decliner?.id === this.playerId
          ? 'You declined the rematch.'
          : `${decliner?.nickname ?? 'Opponent'} declined the rematch.`;
      this.emit();
    }
  }

  private applyRoomPayload(msg: Record<string, unknown>): void {
    if (Array.isArray(msg.connected_players)) {
      this.connectedPlayerIds = new Set(
        msg.connected_players.filter((id): id is string => typeof id === 'string'),
      );
      this.connectedPlayerIds.add(this.playerId);
    }

    if (msg.room && typeof msg.room === 'object') {
      const incoming = msg.room as RoomData;
      if (!this.isOlderRoomState(incoming, this.room)) {
        this.room = incoming;
        saveRecentRoom(this.room);
      }
    } else if (this.room && msg.game_state && typeof msg.game_state === 'object') {
      this.room = {
        ...this.room,
        game_state: msg.game_state as Record<string, unknown>,
      };
    }
    this.emit();
  }

  private get pendingTurnStorageKey(): string {
    return `playmate_ludo_turn:${this.inviteCode}:${this.playerId}`;
  }

  private readPendingLudoTurn(): LudoTurnSubmission | null {
    try {
      const raw = window.localStorage.getItem(this.pendingTurnStorageKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<LudoTurnSubmission>;
      if (parsed.game === 'ludo' && typeof parsed.event_id === 'string') return parsed as LudoTurnSubmission;
    } catch {
      // A stale or blocked local storage entry must not prevent room recovery.
    }
    return null;
  }

  private persistPendingLudoTurn(): void {
    try {
      if (this.pendingLudoTurn) {
        window.localStorage.setItem(this.pendingTurnStorageKey, JSON.stringify(this.pendingLudoTurn));
      } else {
        window.localStorage.removeItem(this.pendingTurnStorageKey);
      }
    } catch {
      // In-memory idempotency remains available when storage is restricted.
    }
  }

  private clearPendingLudoTurn(): void {
    this.pendingLudoTurn = null;
    this.persistPendingLudoTurn();
  }

  private sendPendingLudoTurn(): boolean {
    if (!this.pendingLudoTurn || this.connectionStatus !== 'connected') return false;
    return Boolean(this.socket?.sendJson({ type: 'game.turn.completed', ...this.pendingLudoTurn }));
  }

  private reconcilePendingLudoTurn(): void {
    const pending = this.pendingLudoTurn;
    const state = this.room?.game_state;
    if (!pending || !state) return;
    const version = Number(state.version ?? 0);
    const turnId = Number(state.turn_id ?? 1);
    if (version > pending.expected_version) {
      this.clearPendingLudoTurn();
      this.emit();
      return;
    }
    if (version === pending.expected_version && turnId === pending.turn_id && state.turn === this.playerId) {
      this.sendPendingLudoTurn();
      return;
    }
    this.clearPendingLudoTurn();
    this.actionError = 'The board changed. The latest server state has been restored.';
    this.emit();
  }

  private isOlderRoomState(
    incoming: RoomData,
    current: RoomData | null,
  ): boolean {
    if (
      current?.status === 'completed'
      && incoming.status === 'active'
      && incoming.game_state
    ) {
      return false;
    }
    if (!current?.game_state || !incoming.game_state) return false;
    const incomingVersion = incoming.game_state.version;
    const currentVersion = current.game_state.version;
    if (typeof incomingVersion === 'number' && typeof currentVersion === 'number'
      && incomingVersion !== currentVersion) {
      return incomingVersion < currentVersion;
    }
    const inRound = Number(incoming.game_state.round ?? 0);
    const curRound = Number(current.game_state.round ?? 0);
    if (inRound !== curRound) return inRound < curRound;

    const inMoves = Number(incoming.game_state.move_count ?? 0);
    const curMoves = Number(current.game_state.move_count ?? 0);
    return inMoves < curMoves;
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
