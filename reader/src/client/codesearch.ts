// Question-number search (UI round 2). Resolves a compact code such as 120B47 / B47 /
// 医120B47 / 薬102実践201 / 実201 / 115AM47 via the Worker's /api/search (D1 index; no grading
// data). The parsing rules live in lib/search-code (run by the Worker); the set of
// searchable qualifications is whatever is public on the server — no hardcoded list here.
import { parseQid, questionPath, questionCodePrefixed, sessionLabel } from '../lib/ids';
import { esc } from '../lib/render';
export { normalizeCode, parseFor, splitPrefix, type Query } from '../lib/search-code';

/** /api/search response (lib/search-handler). */
interface CodeHit { id: string; s: number; b: string; n: number }
interface CodeSearchResponse { hits: CodeHit[]; parsedAny: boolean }

const memo = new Map<string, Promise<CodeSearchResponse>>();
/** Resolve a typed code. pageQual scopes the search on qualification pages (a 医/歯/… prefix
 *  still wins); on the portal (null) every public qualification is searched. */
export function resolveCode(raw: string, pageQual: string | null): Promise<CodeSearchResponse> {
  const qs = new URLSearchParams({ code: raw });
  if (pageQual) qs.set('qual', pageQual);
  const url = `/api/search?${qs}`;
  if (!memo.has(url)) {
    memo.set(url, fetch(url).then((r) => {
      if (!r.ok) throw new Error('search ' + r.status);
      return r.json() as Promise<CodeSearchResponse>;
    }).catch((e) => { memo.delete(url); throw e; }));
  }
  return memo.get(url)!;
}

export function initCodeSearch(root: ParentNode = document) {
  root.querySelectorAll<HTMLFormElement>('form[data-code-search]').forEach((form) => {
    if (form.dataset.wired) return;
    form.dataset.wired = '1';
    const input = form.querySelector<HTMLInputElement>('[data-cs-input]')!;
    const msg = form.querySelector<HTMLElement>('[data-cs-msg]')!;
    const cands = form.querySelector<HTMLElement>('[data-cs-cands]')!;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      msg.hidden = true; msg.classList.remove('cs-msg-info'); cands.hidden = true; cands.innerHTML = '';
      const v = input.value.trim();
      if (!v) { msg.textContent = '問題番号を入力してください（例: 120B47）'; msg.hidden = false; return; }
      const btn = form.querySelector<HTMLButtonElement>('button[type="submit"]');
      if (btn) btn.disabled = true;
      try {
        let hits: CodeHit[];
        try { hits = (await resolveCode(v, form.dataset.qual || null)).hits.slice(); }
        catch {
          msg.textContent = '検索できませんでした。通信状況を確認して、もう一度お試しください。';
          msg.hidden = false; return;
        }
        if (hits.length === 1) { location.href = questionPath(hits[0].id); return; }
        if (!hits.length) {
          // not a dead end: point at the per-session list of the qualification, when known
          const q = form.dataset.qual;
          msg.innerHTML = `「${esc(v)}」に該当する問題は見つかりませんでした。${q ? ` <a href="/${q}/sessions/">年度別の一覧から探す</a>` : ''}`;
          msg.hidden = false; return;
        }
        hits.sort((a, b) => b.s - a.s || (a.id < b.id ? -1 : 1));
        cands.innerHTML = hits.map((h) => `<li><a href="${questionPath(h.id)}">${esc(questionCodePrefixed(h.id))}<span class="meta">${esc(sessionLabel(h.s, parseQid(h.id).qual))}</span></a></li>`).join('');
        cands.hidden = false;
        msg.textContent = `${hits.length}件の候補があります。回を選んでください。`;
        msg.classList.add('cs-msg-info');
        msg.hidden = false;
      } finally { if (btn) btn.disabled = false; }
    });
  });
}
