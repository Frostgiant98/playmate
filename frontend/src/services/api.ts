const API_BASE = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/+$/, '');

export interface HealthResponse {
  status: string;
  service: string;
}

export interface GuestPlayer {
  id: string;
  nickname: string;
  created_at: string;
}

export interface GuestIdentityResponse {
  token?: string;
  player: GuestPlayer;
}

export interface RoomPlayer {
  id: string;
  nickname: string;
  slot: 1 | 2 | 3 | 4;
}

export type RoomStatus = 'waiting' | 'active' | 'completed' | 'expired';

export interface RoomData {
  invite_code: string;
  game: string;
  status: RoomStatus;
  players: RoomPlayer[];
  player_count: number;
  max_players: number;
  is_full: boolean;
  host_id?: string;
  game_state?: Record<string, unknown> | null;
  rematch?: { requested_by: string | null };
  created_at: string;
  last_activity_at: string;
  expires_at: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(
  path: string,
  options: RequestInit & { token?: string | null } = {},
): Promise<T> {
  const { token, headers, ...rest } = options;
  const mergedHeaders = new Headers(headers);

  if (rest.body && !mergedHeaders.has('Content-Type')) {
    mergedHeaders.set('Content-Type', 'application/json');
  }
  if (token) {
    mergedHeaders.set('Authorization', `Bearer ${token}`);
  }

  const response = await fetch(`${API_BASE}${path}`, {
    ...rest,
    headers: mergedHeaders,
  });

  let payload: Record<string, unknown> = {};
  try {
    payload = (await response.json()) as Record<string, unknown>;
  } catch {
    payload = {};
  }

  if (!response.ok) {
    const code =
      typeof payload.error === 'string' ? payload.error : `http_${response.status}`;
    const detail =
      typeof payload.detail === 'string'
        ? payload.detail
        : `Request failed with status ${response.status}`;
    throw new ApiError(response.status, code, detail);
  }

  return payload as T;
}

export async function fetchHealth(): Promise<HealthResponse> {
  return requestJson<HealthResponse>('/health/');
}

export async function createOrRetrieveGuest(
  token?: string | null,
  nickname?: string,
): Promise<GuestIdentityResponse> {
  const body: Record<string, string> = {};
  if (nickname && nickname.trim()) {
    body.nickname = nickname.trim();
  }

  return requestJson<GuestIdentityResponse>('/players/guest/', {
    method: 'POST',
    token,
    body: JSON.stringify(body),
  });
}

export async function createRoom(
  token: string,
  gameSlug: string,
): Promise<{ room: RoomData }> {
  return requestJson<{ room: RoomData }>('/rooms/', {
    method: 'POST',
    token,
    body: JSON.stringify({ game: gameSlug }),
  });
}

export async function fetchRoom(inviteCode: string): Promise<{ room: RoomData }> {
  return requestJson<{ room: RoomData }>(
    `/rooms/${encodeURIComponent(inviteCode)}/`,
  );
}

export async function joinRoom(
  token: string,
  inviteCode: string,
): Promise<{ room: RoomData }> {
  return requestJson<{ room: RoomData }>(
    `/rooms/${encodeURIComponent(inviteCode)}/join/`,
    {
      method: 'POST',
      token,
      body: JSON.stringify({}),
    },
  );
}
