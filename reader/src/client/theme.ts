/* Theme switching (themes track 2026-12-10).

   Two orthogonal axes on <html>:
     data-theme  = glass | calm                  (default glass)
     data-scheme = light | dark                  (resolved; preference may be auto)
   Preference: localStorage['gashin-theme'] = JSON {theme, scheme}, scheme ∈ auto|light|dark.
   First visit / storage unavailable → glass + auto (follows prefers-color-scheme).
   Unknown stored themes (incl. the retired Glass Max theme, abolished 2026-12-11) resolve to glass;
   the stored scheme is kept.

   The attributes are already set before first paint by the inline script in Base.astro's <head>
   (same values, same rules — keep PREPAINT_COLORS there in sync with THEME_COLORS here). This
   module only wires the footer switcher, keeps OS-scheme following alive while "auto", and syncs
   other tabs. Switching never reloads the page. */

export type Theme = 'glass' | 'calm';
export type SchemePref = 'auto' | 'light' | 'dark';
export type Scheme = 'light' | 'dark';
export interface Pref { theme: Theme; scheme: SchemePref }

export const STORAGE_KEY = 'gashin-theme';
export const THEMES: readonly Theme[] = ['glass', 'calm'];
export const SCHEMES: readonly SchemePref[] = ['auto', 'light', 'dark'];
/** <meta name="theme-color"> per theme × resolved scheme (= --theme-color / --bg in tokens.css). */
export const THEME_COLORS: Record<string, string> = {
  'glass-light': '#EEF1F4', 'glass-dark': '#121821',
  'calm-light': '#F3F4F6', 'calm-dark': '#1A1C1F',
};
export const THEME_EVENT = 'gashin:themechange';

const DEFAULT: Pref = { theme: 'glass', scheme: 'auto' };
const root = () => document.documentElement;
const darkMQ = () => (typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null);

export function parsePref(raw: string | null): Pref {
  try {
    const p = raw ? JSON.parse(raw) as Partial<Pref> : null;
    return {
      theme: p && THEMES.includes(p.theme as Theme) ? p.theme as Theme : DEFAULT.theme,
      scheme: p && SCHEMES.includes(p.scheme as SchemePref) ? p.scheme as SchemePref : DEFAULT.scheme,
    };
  } catch { return { ...DEFAULT }; }
}

export function readPref(): Pref {
  try { return parsePref(localStorage.getItem(STORAGE_KEY)); } catch { return { ...DEFAULT }; }
}

function writePref(p: Pref): void {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(p)); } catch { /* private mode: applies for this page only */ }
}

export function resolveScheme(pref: SchemePref): Scheme {
  if (pref !== 'auto') return pref;
  return darkMQ()?.matches ? 'dark' : 'light';
}

let current: Pref = { ...DEFAULT };

/** Applies a preference to <html> + theme-color meta + switcher state. No storage, no reload. */
export function applyPref(p: Pref): void {
  const el = root();
  const scheme = resolveScheme(p.scheme);
  const prevTheme = el.getAttribute('data-theme');
  const prevScheme = el.getAttribute('data-scheme');
  current = p;
  el.setAttribute('data-theme', p.theme);
  el.setAttribute('data-scheme', scheme);
  el.setAttribute('data-scheme-pref', p.scheme);
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  const color = THEME_COLORS[`${p.theme}-${scheme}`];
  if (meta && color) meta.content = color;
  syncSwitcher();
  if (prevTheme !== p.theme || prevScheme !== scheme) {
    document.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: { theme: p.theme, scheme, pref: p.scheme } }));
  }
}

export function setPref(patch: Partial<Pref>): void {
  const p: Pref = { ...current, ...patch };
  writePref(p);
  applyPref(p);
}

/* ---------- footer switcher: [data-theme-switch] with buttons [data-set-theme] / [data-set-scheme] ---------- */

function syncSwitcher(): void {
  document.querySelectorAll<HTMLButtonElement>('[data-theme-switch] button').forEach((b) => {
    const t = b.dataset.setTheme, s = b.dataset.setScheme;
    const on = t ? t === current.theme : s ? s === current.scheme : false;
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

function wireSwitcher(): void {
  document.querySelectorAll<HTMLElement>('[data-theme-switch]').forEach((box) => {
    if (box.dataset.wired) return;
    box.dataset.wired = '1';
    box.addEventListener('click', (e) => {
      const b = (e.target as Element | null)?.closest<HTMLButtonElement>('button');
      if (!b || !box.contains(b)) return;
      const t = b.dataset.setTheme as Theme | undefined;
      const s = b.dataset.setScheme as SchemePref | undefined;
      if (t && THEMES.includes(t)) setPref({ theme: t });
      else if (s && SCHEMES.includes(s)) setPref({ scheme: s });
    });
  });
}

let started = false;
export function initTheme(): void {
  if (started || typeof document === 'undefined') return;
  started = true;
  // the pre-paint script already set the attributes; re-apply from storage to sync everything
  // else (switcher state, meta). Same values → no visual change, no event.
  applyPref(readPref());
  wireSwitcher();
  // OS scheme changes matter only while the preference is "auto"
  const mq = darkMQ();
  const onOS = () => { if (current.scheme === 'auto') applyPref(current); };
  if (mq) {
    if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onOS);
    else (mq as MediaQueryList & { addListener?: (f: () => void) => void }).addListener?.(onOS);
  }
  // another tab changed the preference
  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY) applyPref(parsePref(e.newValue));
  });
  // bfcache restore: storage may have changed while this page was frozen
  window.addEventListener('pageshow', (e) => { if ((e as PageTransitionEvent).persisted) applyPref(readPref()); });
}
