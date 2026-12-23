/**
 * Interface language (Korean / English). The choice is stored in localStorage and applied
 * on the next page load, so every label can be a plain string chosen at build time of the
 * screen: `tr('한글', 'English')`.
 */
export type LanguageId = 'ko' | 'en';

const KEY = 'five-side.language';

let current: LanguageId | null = null;

function detect(): LanguageId {
  if (typeof window === 'undefined') return 'ko';
  try {
    const saved = window.localStorage.getItem(KEY);
    if (saved === 'ko' || saved === 'en') return saved;
  } catch {
    // Storage can throw in private modes; fall through to the browser language.
  }
  const nav = typeof navigator !== 'undefined' ? navigator.language : 'ko';
  return nav.toLowerCase().startsWith('ko') ? 'ko' : 'en';
}

export function getLanguage(): LanguageId {
  if (current === null) {
    current = detect();
    if (typeof document !== 'undefined') document.documentElement.lang = current;
  }
  return current;
}

/** Test hook and the settings switch: `reload` applies the change everywhere. */
export function setLanguage(id: LanguageId, reload = true): void {
  current = id;
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(KEY, id);
  } catch {
    // Not persisted; still applies until the page reloads.
  }
  if (reload) window.location.reload();
}

/** Pick the Korean or the English wording. */
export function tr(ko: string, en: string): string {
  return getLanguage() === 'ko' ? ko : en;
}
