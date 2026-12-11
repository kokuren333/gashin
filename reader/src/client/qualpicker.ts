// Portal 資格を選ぶ (scale redesign). SSR renders the full catalog — featured flagship card +
// every qualification as a compact row inside its category group — so no-JS users get everything.
// This script only enhances:
//   - 最近使った資格: from the existing localStorage learning-history mirror
//     (gashin-summary-{qualId}, see lib/summary.ts HistSummary / client/db.ts writeSummary),
//     attempted > 0, newest updatedAt first, flagship excluded, max 3. Items are clones of the
//     grouped rows so the meta text stays single-sourced. Any storage error → stays hidden.
//   - client-side filter over the rows' data-search text (NFKC, lowercase, katakana→hiragana,
//     whitespace-split AND). While a query is active, featured + recent are hidden.
// DOM contract: see index.astro ([data-qual-picker] …) — scripts/verify-portal-scale.mjs depends on it.
import { SUMMARY_KEY } from '../lib/summary';

const RECENT_MAX = 3;

/** NFKC → lowercase → katakana to hiragana (ァ..ヶ → ぁ..ゖ). */
export function normalizeQuery(s: string): string {
  return s.normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}
export function tokensOf(s: string): string[] {
  return normalizeQuery(s).split(/\s+/).filter(Boolean);
}

interface RecentHit { id: string; at: number }
function readRecent(ids: string[], exclude: string | null): RecentHit[] {
  const hits: RecentHit[] = [];
  for (const id of ids) {
    if (id === exclude) continue;
    const raw = localStorage.getItem(SUMMARY_KEY(id));
    if (!raw) continue;
    let s: { attempted?: unknown; updatedAt?: unknown };
    try { s = JSON.parse(raw); } catch { continue; }
    if (!s || typeof s !== 'object' || !(Number(s.attempted) > 0)) continue;
    const at = typeof s.updatedAt === 'string' ? Date.parse(s.updatedAt) : NaN;
    hits.push({ id, at: Number.isFinite(at) ? at : 0 });
  }
  // stable sort: ties keep catalog (sortOrder) order
  return hits.sort((a, b) => b.at - a.at).slice(0, RECENT_MAX);
}

export function initQualPicker(root: ParentNode = document) {
  root.querySelectorAll<HTMLElement>('[data-qual-picker]').forEach((picker) => {
    if (picker.dataset.wired) return;
    picker.dataset.wired = '1';
    const featured = picker.querySelector<HTMLElement>('[data-featured-qual]');
    const recentBox = picker.querySelector<HTMLElement>('[data-recent-quals]');
    const recentList = recentBox?.querySelector<HTMLElement>('[data-recent-list]') ?? null;
    const searchBox = picker.querySelector<HTMLElement>('[data-qual-search]');
    const input = picker.querySelector<HTMLInputElement>('[data-qual-search-input]');
    const clear = picker.querySelector<HTMLButtonElement>('[data-qual-search-clear]');
    const count = picker.querySelector<HTMLElement>('[data-qual-search-count]');
    const empty = picker.querySelector<HTMLElement>('[data-qual-search-empty]');
    const reset = picker.querySelector<HTMLButtonElement>('[data-qual-search-reset]');
    const groups = Array.from(picker.querySelectorAll<HTMLElement>('[data-qual-group]'));
    const rows = Array.from(picker.querySelectorAll<HTMLAnchorElement>('a[data-qual-row]')).map((a) => ({
      a, item: (a.closest('li') ?? a) as HTMLElement, id: a.dataset.qualId ?? '', hay: normalizeQuery(a.dataset.search ?? ''),
    }));
    const total = rows.length;

    // ---------- recent (synchronous: this module runs at end of body, before user scrolls) ----------
    let hasRecent = false;
    if (recentBox && recentList) {
      try {
        const hits = readRecent(rows.map((r) => r.id), featured?.dataset.qualId ?? null);
        for (const h of hits) {
          const src = rows.find((r) => r.id === h.id);
          if (!src) continue;
          const a = src.a.cloneNode(true) as HTMLAnchorElement;
          delete a.dataset.qualRow;
          delete a.dataset.search;
          a.dataset.recentQual = '';
          const li = document.createElement('li');
          li.appendChild(a);
          recentList.appendChild(li);
        }
        hasRecent = recentList.children.length > 0;
      } catch {
        hasRecent = false;
        recentList.textContent = '';
      }
      recentBox.hidden = !hasRecent;
    }

    // ---------- filter ----------
    if (!searchBox || !input) return;
    const apply = () => {
      const tokens = tokensOf(input.value);
      const active = tokens.length > 0;
      let shown = 0;
      for (const r of rows) {
        const ok = !active || tokens.every((t) => r.hay.includes(t));
        r.item.hidden = !ok;
        r.a.hidden = !ok;
        if (ok) shown++;
      }
      for (const g of groups) g.hidden = !g.querySelector('a[data-qual-row]:not([hidden])');
      if (featured) featured.hidden = active;
      if (recentBox) recentBox.hidden = active || !hasRecent;
      if (clear) clear.hidden = input.value === '';
      if (count) count.textContent = active ? `${shown}件（全${total}資格中）` : `全${total}資格`;
      if (empty) empty.hidden = !active || shown > 0;
    };
    const clearQuery = () => {
      input.value = '';
      apply();
      input.focus();
    };
    input.addEventListener('input', apply);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && input.value !== '') { e.preventDefault(); clearQuery(); }
    });
    clear?.addEventListener('click', clearQuery);
    reset?.addEventListener('click', clearQuery);
    searchBox.hidden = false;
    // a restored value (back/forward cache, autofill) must be reflected immediately
    apply();
  });
}
