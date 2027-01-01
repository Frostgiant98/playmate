export type PlaymateTheme = 'light' | 'dark';

const THEME_KEY = 'playmate_theme';

export function getInitialTheme(): PlaymateTheme {
  try {
    const saved = window.localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Storage may be unavailable in privacy modes.
  }
  return 'light';
}

export function applyTheme(theme: PlaymateTheme): void {
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  themeColor?.setAttribute('content', theme === 'light' ? '#f4f7fb' : '#111827');
  try {
    window.localStorage.setItem(THEME_KEY, theme);
  } catch {
    // The theme still applies for the current session.
  }
}

export function toggleTheme(): PlaymateTheme {
  const next = getInitialTheme() === 'light' ? 'dark' : 'light';
  applyTheme(next);
  return next;
}
