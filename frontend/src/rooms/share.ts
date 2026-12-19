export function buildInviteUrl(inviteCode: string): string {
  return `${window.location.origin}/g/${encodeURIComponent(inviteCode)}`;
}

export async function copyInviteLink(url: string): Promise<boolean> {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(url);
      return true;
    } catch {
      // Fall through to legacy copy fallback.
    }
  }

  try {
    const input = document.createElement('textarea');
    input.value = url;
    input.setAttribute('readonly', '');
    input.style.position = 'fixed';
    input.style.opacity = '0';
    document.body.appendChild(input);
    input.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(input);
    return ok;
  } catch {
    return false;
  }
}

export function buildWhatsAppShareUrl(gameName: string, url: string): string {
  const text = `Join me for a game of ${gameName} on Playmate: ${url}`;
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

export async function shareInviteLink(
  gameName: string,
  url: string,
): Promise<'shared' | 'whatsapp' | 'cancelled'> {
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({
        title: `Play ${gameName} on Playmate`,
        text: `Join me for a game of ${gameName} on Playmate:`,
        url,
      });
      return 'shared';
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return 'cancelled';
      }
    }
  }

  const waUrl = buildWhatsAppShareUrl(gameName, url);
  window.open(waUrl, '_blank', 'noopener,noreferrer');
  return 'whatsapp';
}
