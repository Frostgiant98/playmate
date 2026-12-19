import type { RoomData, RoomStatus } from './api';

const RECENT_ROOMS_KEY = 'playmate_recent_rooms';
const MAX_RECENT_ROOMS = 5;

export interface RecentRoomItem {
  inviteCode: string;
  game: string;
  status: RoomStatus;
  updatedAt: string;
}

export function listRecentRooms(): RecentRoomItem[] {
  try {
    const raw = window.localStorage.getItem(RECENT_ROOMS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is RecentRoomItem =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as RecentRoomItem).inviteCode === 'string' &&
        typeof (item as RecentRoomItem).game === 'string',
    );
  } catch {
    return [];
  }
}

export function saveRecentRoom(room: RoomData): void {
  const existing = listRecentRooms().filter(
    (item) => item.inviteCode !== room.invite_code,
  );
  const next: RecentRoomItem[] = [
    {
      inviteCode: room.invite_code,
      game: room.game,
      status: room.status,
      updatedAt: new Date().toISOString(),
    },
    ...existing,
  ].slice(0, MAX_RECENT_ROOMS);

  try {
    window.localStorage.setItem(RECENT_ROOMS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors.
  }
}

export function removeRecentRoom(inviteCode: string): void {
  const next = listRecentRooms().filter(
    (item) => item.inviteCode !== inviteCode,
  );
  try {
    window.localStorage.setItem(RECENT_ROOMS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors.
  }
}
