const WS_BASE = (import.meta.env.VITE_WS_BASE_URL || '/ws').replace(/\/+$/, '');

export function buildWebSocketUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  if (WS_BASE.startsWith('ws://') || WS_BASE.startsWith('wss://')) {
    return `${WS_BASE}${normalizedPath}`;
  }

  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}${WS_BASE}${normalizedPath}`;
}

export interface ReconnectingSocketOptions {
  path: string;
  onOpen?: (isReconnect: boolean) => void;
  onMessage?: (data: unknown) => void;
  onReconnecting?: (attempt: number, delayMs: number) => void;
  onClose?: (event: CloseEvent) => void;
  shouldReconnect?: (event: CloseEvent) => boolean;
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
}

/**
 * WebSocket wrapper with exponential backoff + jitter so rooms recover
 * transparently across network drops and Vercel Function duration rotations.
 */
export class ReconnectingSocket {
  private socket: WebSocket | null = null;
  private retryTimer: number | null = null;
  private attempt = 0;
  private hasConnectedOnce = false;
  private manuallyClosed = false;
  private readonly options: Required<
    Pick<ReconnectingSocketOptions, 'maxRetries' | 'baseDelayMs' | 'maxDelayMs'>
  > &
    ReconnectingSocketOptions;

  constructor(options: ReconnectingSocketOptions) {
    this.options = {
      maxRetries: Infinity,
      baseDelayMs: 500,
      maxDelayMs: 10_000,
      ...options,
    };
  }

  connect(): void {
    this.manuallyClosed = false;
    this.clearRetryTimer();

    const url = buildWebSocketUrl(this.options.path);
    const ws = new WebSocket(url);
    this.socket = ws;

    ws.addEventListener('open', () => {
      const isReconnect = this.hasConnectedOnce;
      this.hasConnectedOnce = true;
      this.attempt = 0;
      this.options.onOpen?.(isReconnect);
    });

    ws.addEventListener('message', (event) => {
      try {
        const parsed: unknown = JSON.parse(String(event.data));
        this.options.onMessage?.(parsed);
      } catch {
        this.options.onMessage?.(event.data);
      }
    });

    ws.addEventListener('close', (event) => {
      this.socket = null;
      this.options.onClose?.(event);

      if (
        this.manuallyClosed ||
        this.attempt >= this.options.maxRetries ||
        (this.options.shouldReconnect && !this.options.shouldReconnect(event))
      ) {
        return;
      }

      const expDelay = Math.min(
        this.options.maxDelayMs,
        this.options.baseDelayMs * 2 ** this.attempt,
      );
      const jitter = Math.random() * 0.3 * expDelay;
      const delayMs = Math.round(expDelay + jitter);
      this.attempt += 1;

      this.options.onReconnecting?.(this.attempt, delayMs);
      this.retryTimer = window.setTimeout(() => {
        this.connect();
      }, delayMs);
    });
  }

  sendJson(payload: unknown): boolean {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.socket.send(JSON.stringify(payload));
    return true;
  }

  reconnectNow(): void {
    if (this.manuallyClosed) return;
    if (
      this.socket &&
      (this.socket.readyState === WebSocket.OPEN ||
        this.socket.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }
    this.attempt = 0;
    this.connect();
  }

  close(): void {
    this.manuallyClosed = true;
    this.clearRetryTimer();
    this.socket?.close();
    this.socket = null;
  }

  private clearRetryTimer(): void {
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }
}
