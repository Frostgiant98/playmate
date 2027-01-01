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
    input.style.pointerEvents = 'none';
    document.body.appendChild(input);
    input.focus();
    input.select();
    input.setSelectionRange(0, input.value.length);
    try {
      return document.execCommand('copy');
    } finally {
      document.body.removeChild(input);
    }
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
  const anchor = document.createElement('a');
  anchor.href = waUrl;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  return 'whatsapp';
}
