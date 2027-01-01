let activeRoomInviteCode: string | null = null;

export function setActiveRoom(inviteCode: string | null): void {
  activeRoomInviteCode = inviteCode;
}

export function getActiveRoom(): string | null {
  return activeRoomInviteCode;
}

export function confirmLeaveActiveRoom(destination: string): boolean {
  if (!activeRoomInviteCode) return true;
  if (destination === `/room/${encodeURIComponent(activeRoomInviteCode)}`) return true;
  return window.confirm(
    'Leave this match? You can return from Recent Games to rejoin.',
  );
}
