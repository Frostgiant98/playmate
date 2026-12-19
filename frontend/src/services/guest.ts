import {
  ApiError,
  createOrRetrieveGuest,
  type GuestPlayer,
} from './api';

const TOKEN_KEY = 'playmate_guest_token';
const PLAYER_KEY = 'playmate_guest_player';
const NICKNAME_CUSTOMIZED_KEY = 'playmate_nickname_customized';

export interface GuestSession {
  token: string;
  player: GuestPlayer;
  nicknameCustomized: boolean;
}

let inFlightSession: Promise<GuestSession> | null = null;

function readStoredToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function readStoredPlayer(): GuestPlayer | null {
  try {
    const raw = window.localStorage.getItem(PLAYER_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as GuestPlayer;
  } catch {
    return null;
  }
}

function readNicknameCustomized(): boolean {
  try {
    return window.localStorage.getItem(NICKNAME_CUSTOMIZED_KEY) === '1';
  } catch {
    return false;
  }
}

function persistSession(
  token: string,
  player: GuestPlayer,
  nicknameCustomized?: boolean,
): void {
  try {
    window.localStorage.setItem(TOKEN_KEY, token);
    window.localStorage.setItem(PLAYER_KEY, JSON.stringify(player));
    if (nicknameCustomized !== undefined) {
      window.localStorage.setItem(
        NICKNAME_CUSTOMIZED_KEY,
        nicknameCustomized ? '1' : '0',
      );
    }
  } catch {
    // Ignore storage quota / privacy-mode errors gracefully.
  }
}

export function clearGuestSession(): void {
  try {
    window.localStorage.removeItem(TOKEN_KEY);
    window.localStorage.removeItem(PLAYER_KEY);
    window.localStorage.removeItem(NICKNAME_CUSTOMIZED_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function getCachedGuestSession(): GuestSession | null {
  const token = readStoredToken();
  const player = readStoredPlayer();
  if (!token || !player) return null;
  return {
    token,
    player,
    nicknameCustomized: readNicknameCustomized(),
  };
}

export async function ensureGuestIdentity(): Promise<GuestSession> {
  if (inFlightSession) {
    return inFlightSession;
  }

  inFlightSession = (async () => {
    const existingToken = readStoredToken();
    if (existingToken) {
      try {
        const res = await createOrRetrieveGuest(existingToken);
        persistSession(existingToken, res.player);
        return {
          token: existingToken,
          player: res.player,
          nicknameCustomized: readNicknameCustomized(),
        };
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 401)) {
          throw err;
        }
        clearGuestSession();
      }
    }

    const created = await createOrRetrieveGuest();
    if (!created.token) {
      throw new Error('Backend did not return a guest token.');
    }
    persistSession(created.token, created.player, false);
    return {
      token: created.token,
      player: created.player,
      nicknameCustomized: false,
    };
  })();

  try {
    return await inFlightSession;
  } finally {
    inFlightSession = null;
  }
}

export async function updateGuestNickname(
  nickname: string,
): Promise<GuestSession> {
  const trimmed = nickname.trim();
  const current = await ensureGuestIdentity();
  if (!trimmed) {
    return current;
  }

  const res = await createOrRetrieveGuest(current.token, trimmed);
  persistSession(current.token, res.player, true);
  return {
    token: current.token,
    player: res.player,
    nicknameCustomized: true,
  };
}
