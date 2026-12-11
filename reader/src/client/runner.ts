// Practice runner: renders a question set in place (immediate grading or mock exam),
// fetches grading JSON ONLY when answering (immediate) or after final submission (mock),
// records history, and shows the session result screen.
import type { PublicQuestion, Stimulus, GradingEntry } from '../lib/types';
import { renderQuestion, renderResult, sourceNote, inputKind, gridCells, renderGridCells, selectInstruction, esc } from '../lib/render';
import type { Outcome } from '../lib/render';
import { grade } from '../lib/grade';
import { parseQid, questionPath, questionCodePrefixed, sessionLabel, SITE_ORIGIN, challengePath } from '../lib/ids';
import { shareGroupHtml, wireShareCopy } from '../lib/share';
import { recordAnswer, getRecord, setBookmark } from './db';
import { type Run, newRun, saveRun, launch, loadIndex, setAttached } from './run';
import { drawResultImage, shareOrDownload } from './shareimage';
import { ICON } from '../lib/icons';
import { BRAND_ICON } from '../lib/assets';
import { exprSrc } from './expressions';

// V4: single-colour stroke icon instead of the colour emoji (🔖); sized by attribute, coloured by currentColor.
const BOOKMARK_ICON = ICON.bookmark.replace('<svg ', '<svg width="18" height="18" ');
// ◀ ▶ default to emoji presentation on some platforms (iOS): force the monochrome text glyph.
const PREV_GLYPH = '\u25C0\uFE0E', NEXT_GLYPH = '\u25B6\uFE0E';

export interface RunnerOpts {
  qual: string;
  qualName: string;
  hostKind: 'question' | 'challenge';
  hasCurriculum: boolean;
  /** question payloads already embedded in the page (no grading) */
  embedded?: { questions: PublicQuestion[]; stimuli: Record<string, Stimulus> };
  /** single-question page context */
  single?: { qid: string; prev?: string; next?: string; hasExplanation?: boolean };
}

// ---------- data loading (public JSON only) ----------
const qCache = new Map<string, PublicQuestion>();
const stCache = new Map<string, Stimulus>();
const sessLoads = new Map<string, Promise<void>>();
const gradingLoads = new Map<string, Promise<Record<string, GradingEntry>>>();
const explBundles = new Map<string, Promise<Record<string, unknown> | null>>();
let explanationIds: Set<string> | null = null;

function loadSession(qual: string, session: number) {
  const k = `${qual}/${session}`;
  if (!sessLoads.has(k)) {
    sessLoads.set(k, Promise.all([
      fetch(`/data/${qual}/questions/${session}.json`).then((r) => r.json()),
      fetch(`/data/${qual}/stimuli/${session}.json`).then((r) => r.json()),
    ]).then(([qs, st]) => {
      for (const q of qs.questions as PublicQuestion[]) if (!qCache.has(q.id)) qCache.set(q.id, q);
      for (const s of Object.values(st.stimuli as Record<string, Stimulus>)) stCache.set(s.id, s);
    }));
  }
  return sessLoads.get(k)!;
}
async function getQuestion(qual: string, qid: string) {
  if (!qCache.has(qid)) await loadSession(qual, parseQid(qid).session);
  const q = qCache.get(qid);
  if (!q) throw new Error('question not found: ' + qid);
  return q;
}
/** Grading fetch — called ONLY from answer() (immediate) and submitMock() / review display. */
function loadGrading(qual: string, session: number) {
  const k = `${qual}/${session}`;
  if (!gradingLoads.has(k)) {
    gradingLoads.set(k, fetch(`/data/${qual}/grading/${session}.json`).then((r) => {
      if (!r.ok) throw new Error('grading ' + r.status);
      return r.json();
    }).then((d) => d.questions));
  }
  return gradingLoads.get(k)!;
}
async function getGrading(qual: string, qid: string): Promise<GradingEntry> {
  const g = await loadGrading(qual, parseQid(qid).session);
  if (!g[qid]) throw new Error('grading not found: ' + qid);
  return g[qid];
}
/** Explanations come as one display-only bundle per session (/data/{qual}/explanations/{s}.json):
 *  fetched once per session, kept in memory, then looked up by question id. Only reached after the
 *  question has been answered / revealed (maybeExplanation), like the per-question files before. */
function loadExplanationBundle(qual: string, session: number) {
  const k = `${qual}/${session}`;
  if (!explBundles.has(k)) {
    explBundles.set(k, fetch(`/data/${qual}/explanations/${session}.json`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => (d && typeof d === 'object' ? ((d.explanations || d.questions || d) as Record<string, unknown>) : null))
      .catch(() => null));
  }
  return explBundles.get(k)!;
}
async function loadExplanation(qual: string, qid: string) {
  const b = await loadExplanationBundle(qual, parseQid(qid).session);
  const e = b?.[qid];
  return e && typeof e === 'object' ? e : null;
}

// ---------- helpers ----------
type MathFn = (latex: string, display: boolean) => string;
let katexP: Promise<MathFn> | null = null;
function hasMath(blocks: { type: string }[] = []) { return blocks.some((b) => b.type === 'math'); }
async function mathRenderer(q: PublicQuestion, st: Stimulus | null): Promise<MathFn | undefined> {
  if (!hasMath(q.content) && !q.options.some((o) => hasMath(o.blocks)) && !hasMath(st?.blocks)) return undefined;
  if (!document.querySelector('link[data-katex]')) {
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = '/vendor/katex/katex.min.css'; l.dataset.katex = '1'; document.head.appendChild(l);
  }
  katexP ||= import('katex').then((m) => (latex: string, display: boolean) => m.default.renderToString(latex, { displayMode: display, throwOnError: false, output: 'html' }));
  return katexP;
}
function fmtElapsed(ms: number) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(ss)}` : `${p(m)}:${p(ss)}`;
}
const OPT_STATE_TEXT: Record<string, string> = {
  'picked-correct': '○ 選んで正解',
  'picked-wrong': '× 選んで不正解',
  'missed': '○ 正答（選ぶべきだった）',
  'none-multi': '－ 選ばず正解',
};
// V4.3 disclosure affordance: native <details>/<summary> (no JS to open/close). The trailing
// control is decorative (aria-hidden): its 「開く」/「閉じる」 word and the chevron's direction
// come from CSS on details[open]; assistive tech gets the native expanded/collapsed state.
const DISC_CTL = '<span class="disc-ctl" aria-hidden="true"><span class="disc-chev"></span></span>';
function renderExplanation(e: Record<string, unknown>) {
  // Display order (Ren 2026-12-10): 公式正答 (result panel above) → 要旨 →
  // 選択肢ごとの解説 → AI ADVICE → 読み物 → 表. Label is 「AI生成」 only —
  // no review status is ever rendered (the fetched JSON is a display-only
  // projection; review/clearance records never leave the pipeline).
  const summary = (e.summary || '') as string;
  const keyPoints = (e.keyPoints || []) as string[];
  const opts = (e.optionExplanations || []) as { label: string; verdict: string; explanation: string }[];
  const advice = (e.aiAdvice || '') as string;
  const yomi = (e.yomimono || '') as string;
  const tables = (e.tables || []) as { title: string; svg?: string; columns: string[]; rows: string[][] }[];
  const era = (e.eraNote || '') as string;
  // Tables (UI round 2): build-time SVG figure that fits the column (NO horizontal scroll),
  // tap → lightbox (zoom/pan); the real HTML table stays available as the text alternative.
  // `svg` is generated by scripts/gen-site-data.mjs from the structured data (XML-escaped there).
  const textTable = (t: { columns: string[]; rows: string[][] }) => `<table><thead><tr>${t.columns.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${t.rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  const tableHtml = tables.map((t) => t.svg
    ? `<figure class="expl-table"><figcaption>${esc(t.title)} <span class="fig-hint">タップで拡大</span></figcaption><button type="button" class="tbl-fig" data-lightbox-table aria-label="${esc(t.title)}を拡大">${t.svg}</button><details class="expl-table-text disc disc-sm"><summary><span class="disc-title">表をテキストで読む</span>${DISC_CTL}</summary><div class="disc-body">${textTable(t)}</div></details></figure>`
    : `<figure class="expl-table"><figcaption>${esc(t.title)}</figcaption>${textTable(t)}</figure>`).join('');
  return `<section class="panel panel-ai" aria-label="解説"><h2 class="panel-h">解説 <span class="badge badge-ai">AI生成</span></h2>
${summary ? `<h3 class="expl-h">要旨</h3><p>${esc(summary)}</p>` : ''}
${keyPoints.length ? `<ul class="expl-take">${keyPoints.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
${opts.length ? `<h3 class="expl-h">選択肢ごとの解説</h3><dl class="expl-opts">${opts.map((o) => `<dt>${esc(o.label)} <span class="${o.verdict === 'correct' ? 'mark-ok' : 'mark-ng'}">${o.verdict === 'correct' ? '○ 正答' : '×'}</span></dt><dd>${esc(o.explanation)}</dd>`).join('')}</dl>` : ''}
${advice ? `<div class="advice"><img class="kuma kuma-teaching" src="${exprSrc('teaching')}" alt="薪KUMA" width="48" height="48" onerror="this.onerror=null;this.src='/brand/kuma-256.png?v=glass-b2'"><div class="advice-body"><h3 class="expl-h expl-advice-h">AI ADVICE</h3><p>${esc(advice)}</p></div></div>` : ''}
${yomi ? `<details class="expl-yomi disc"><summary><span class="disc-title">読み物</span>${DISC_CTL}</summary><div class="disc-body"><p>${esc(yomi)}</p></div></details>` : ''}
${tableHtml}
${era ? `<p class="meta expl-era">${esc(era)}</p>` : ''}</section>`;
}

// ---------- runner ----------
export class Runner {
  host: HTMLElement;
  o: RunnerOpts;
  run: Run;
  q!: PublicQuestion;
  // current selection
  order: string[] = [];
  digits = '';
  answered = false;
  /** 「解答だけ見る」: official answer shown without answering (no history, no run.results) */
  viewOnly = false;
  reviewOf: string[] | null = null; // review display: previous answer
  timer: number | null = null;
  tickBase = 0;
  showingSummary = false;

  constructor(host: HTMLElement, o: RunnerOpts, run: Run) {
    this.host = host; this.o = o; this.run = run;
    for (const q of o.embedded?.questions || []) qCache.set(q.id, q);
    for (const s of Object.values(o.embedded?.stimuli || {})) stCache.set(s.id, s);
    host.addEventListener('click', (e) => this.onClick(e));
    host.addEventListener('change', (e) => this.onChange(e));
    document.addEventListener('keydown', (e) => this.onKey(e));
    addEventListener('pagehide', () => this.persistTime());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.persistTime(); else this.tickBase = Date.now(); });
  }

  get qid() { return this.run.qids[this.run.index]; }
  get isMock() { return this.run.mode === 'mock'; }
  get isSingle() { return this.run.kind === 'single'; }
  get kind() { return inputKind(this.q); }

  persistTime() {
    // accumulate only while the timer is running (tickBase is set by startTimer)
    if (!this.isMock || this.run.submitted || !this.timer || !this.tickBase) return;
    const now = Date.now();
    this.run.elapsedMs = (this.run.elapsedMs || 0) + (now - this.tickBase);
    this.tickBase = now;
    saveRun(this.run);
  }
  startTimer() {
    if (!this.isMock || this.run.submitted || this.timer) return;
    this.tickBase = Date.now();
    this.timer = window.setInterval(() => {
      const el = this.host.querySelector('[data-timer]');
      if (el) el.textContent = fmtElapsed((this.run.elapsedMs || 0) + (Date.now() - this.tickBase));
    }, 1000);
  }
  stopTimer() { if (this.timer) { this.persistTime(); clearInterval(this.timer); this.timer = null; } }

  // ----- top bar -----
  topBar() {
    const r = this.run;
    const pos = r.qids.length > 1 ? `<span class="pr-pos">${r.index + 1}/${r.qids.length}</span>` : '';
    const pct = r.qids.length ? Math.round(((r.index + 1) / r.qids.length) * 100) : 0;
    const p = parseQid(this.qid);
    const url = `${SITE_ORIGIN}${questionPath(this.qid)}`;
    const title = `${this.o.qualName} ${questionCodePrefixed(this.qid)}`;
    const answeredCount = Object.values(r.answers).filter((a) => a && a.length && a.join('')).length;
    const exitHref = r.challenge ? r.challenge.path : `/${r.qual}/`;
    return `<div class="pr-top" data-glass="bar">
<div class="pr-row pr-main-row"><a class="pr-brand" href="/" aria-label="臥薪嘗胆 トップへ"><img src="${BRAND_ICON.mark}" alt="" width="24" height="24"><span>臥薪嘗胆</span></a><a class="pr-exit" href="${exitHref}" data-exit title="中断しても、資格トップの「続きから解く」で再開できます">× 中断</a><span class="pr-title">${esc(this.isSingle ? questionCodePrefixed(this.qid) : r.title)}</span>${pos}</div>
${r.qids.length > 1 ? `<div class="progress" aria-hidden="true"><span style="width:${pct}%"></span></div>` : ''}
<div class="pr-row pr-tools">${this.isMock && !r.submitted ? `<span class="pr-timer" aria-label="経過時間">経過 <span data-timer>${fmtElapsed(r.elapsedMs || 0)}</span></span><span class="pr-answered">解答済み ${answeredCount}/${r.qids.length}</span><button type="button" class="btn btn-subtle btn-sm" data-act="submit">採点する</button>` : ''}
<span class="pr-spacer"></span><button type="button" class="icon-btn" data-act="bookmark" aria-pressed="false">${BOOKMARK_ICON}<span class="icon-btn-l">ブックマーク</span></button>
<details class="share-pop"><summary class="icon-btn">共有</summary>${shareGroupHtml({ title, hashtags: ['臥薪嘗胆', this.o.qualName], url })}</details></div>
</div>`;
  }

  footer() {
    // Layout (UI round 2): [◀ prev] [center: sub-actions + main action] [▶ next].
    // Side buttons only move (never answer / record / fetch grading).
    const r = this.run;
    const first = r.index === 0, last = r.index === r.qids.length - 1;
    const single = this.isSingle && this.o.single?.qid === this.qid ? this.o.single : undefined;
    const done = this.answered || this.viewOnly;
    let main = '';
    if (this.isMock && !r.submitted) {
      main = last ? `<button type="button" class="btn btn-primary btn-cta" data-act="submit">採点する</button>` : `<button type="button" class="btn btn-primary btn-cta" data-act="next">次へ</button>`;
    } else if (!done) {
      main = `<button type="button" class="btn btn-primary btn-cta" data-act="answer" disabled>解答する</button>`;
    } else if (this.reviewOf) {
      main = `<button type="button" class="btn btn-primary btn-cta" data-act="retry">もう一度解く</button>`;
    } else if (r.submitted || this.showingFromSummary) {
      main = `<button type="button" class="btn btn-primary btn-cta" data-act="summary">結果一覧へ</button>`;
    } else if (this.isSingle) {
      main = single?.next ? `<a class="btn btn-primary btn-cta" href="${questionPath(single.next)}">次の問題へ</a>` : `<a class="btn btn-primary btn-cta" href="/${this.run.qual}/">資格トップへ</a>`;
    } else {
      main = last ? `<button type="button" class="btn btn-primary btn-cta" data-act="finish">結果を見る</button>` : `<button type="button" class="btn btn-primary btn-cta" data-act="next">次の問題へ</button>`;
    }
    // V3 (Ren 2026-12-10): the only sub-action is 解答だけ見る — ◀ ▶ already move without recording.
    // Ren 2026-12-11: an already-answered question in the current run showed its result with
    // no way back except review, so offer もう一度解く as the sub-action once answered/revealed
    // (submitted mock stays locked; review already has it as the main action).
    let sub = '';
    if (!this.answered && !this.viewOnly && !this.isMock && !this.reviewOf) {
      sub = `<div class="pr-foot-sub"><button type="button" class="btn btn-foot-sub" data-act="reveal">解答だけ見る</button></div>`;
    } else if ((this.answered || this.viewOnly) && !this.reviewOf && !(this.isMock && r.submitted)) {
      sub = `<div class="pr-foot-sub"><button type="button" class="btn btn-foot-sub" data-act="retry">もう一度解く</button></div>`;
    }
    let prev = '<span class="btn-nav" aria-hidden="true"></span>', next = prev;
    if (r.qids.length > 1) {
      prev = `<button type="button" class="btn btn-ghost btn-nav" data-act="pnav-prev" aria-label="前の問題"${first ? ' disabled' : ''}>${PREV_GLYPH}</button>`;
      next = `<button type="button" class="btn btn-ghost btn-nav" data-act="pnav-next" aria-label="次の問題"${last ? ' disabled' : ''}>${NEXT_GLYPH}</button>`;
    } else if (single) {
      if (single.prev) prev = `<a class="btn btn-ghost btn-nav" href="${questionPath(single.prev)}" aria-label="前の問題">${PREV_GLYPH}</a>`;
      if (single.next) next = `<a class="btn btn-ghost btn-nav" href="${questionPath(single.next)}" aria-label="次の問題">${NEXT_GLYPH}</a>`;
    }
    return `<footer class="pr-foot" data-glass="capsule"><div class="pr-foot-in">${prev}<div class="pr-foot-c">${sub}${main}</div>${next}</div></footer>`;
  }
  showingFromSummary = false;

  counterText() {
    const r = this.q.response;
    if (this.kind === 'checkbox' && !r.selectAll) {
      // Package C: while selecting, show the remaining count as 「あとN個選択」.
      const rest = (r.selectCount || 0) - this.selected().length;
      return rest > 0 ? `あと${rest}個選択（${r.selectCount}つ選べ）` : `${r.selectCount}つ選択済み — 解答できます`;
    }
    if (this.kind === 'ordering') return `順番に選択 — 現在${this.order.length}/${this.orderTarget()}`;
    if (this.kind === 'numeric') return `${this.cellCount()}桁を入力 — 現在${this.digits.length}桁`;
    return '';
  }
  orderTarget() { return this.q.response.selectCount || this.q.options.length; }
  cellCount() { return gridCells({ digits: this.q.response.digits, format: this.q.response.format }).filter((c) => 'cell' in c).length || (this.q.response.digits || 0); }

  // ----- render a question -----
  async show(index: number, opts: { fromSummary?: boolean } = {}) {
    this.stopTimer();
    this.host.dataset.motionDir = this.showingSummary || index === this.run.index ? 'none' : index > this.run.index ? 'fwd' : 'back'; // motion hook
    this.run.index = index;
    this.showingSummary = false;
    this.showingFromSummary = !!opts.fromSummary;
    saveRun(this.run);
    this.host.classList.add('is-loading');
    this.q = await getQuestion(this.o.qual, this.qid);
    if (this.q.stimulusId && !stCache.has(this.q.stimulusId)) await loadSession(this.o.qual, this.q.session);
    const st = this.q.stimulusId ? stCache.get(this.q.stimulusId) || null : null;
    this.order = []; this.digits = ''; this.answered = false; this.viewOnly = false;
    const prevRes = this.run.results[this.qid];
    const pending = this.isMock && !this.run.submitted ? this.run.answers[this.qid] || [] : null;
    if (prevRes && !this.reviewOf) this.answered = true;
    const instr = selectInstruction(this.q);
    const math = await mathRenderer(this.q, st);
    this.host.innerHTML = `${this.topBar()}<div class="pr-body">${renderQuestion(this.q, { stimulus: st, math })}
${instr || this.kind === 'numeric' || this.kind === 'ordering' ? `<p class="counter" data-counter aria-live="polite">${esc(this.counterText() || instr)}</p>` : ''}
${this.kind === 'numeric' && !(this.q.content || []).some((b) => b.type === 'answerGrid') ? `<div class="agrid" data-answer-grid>${renderGridCells({ digits: this.q.response.digits, format: this.q.response.format, unit: this.q.response.unit })}</div>` : ''}
${this.kind === 'numeric' ? this.keypadHtml() : ''}
<div class="pr-result" data-result hidden></div></div>${this.footer()}`;
    this.host.classList.remove('is-loading');
    wireShareCopy(this.host);
    if (this.host.dataset.hostKind === 'question' && location.pathname !== questionPath(this.qid)) {
      history.replaceState(null, '', questionPath(this.qid));
    }
    document.title = `${questionCodePrefixed(this.qid)}（${sessionLabel(this.q.session, this.o.qual)}）｜${this.o.qualName}｜臥薪嘗胆`;
    // keep the static 問題ID / report line (outside the runner host) in sync with the shown question
    const idt = document.querySelector('[data-qid-text]');
    if (idt) idt.textContent = this.qid;
    const rep = document.querySelector<HTMLAnchorElement>('[data-report]');
    if (rep) rep.href = `https://report.gashin.slophilia.com/?q=${encodeURIComponent(this.qid)}`;
    const st2 = this.host.querySelector<HTMLDetailsElement>('details.stim');
    if (st2 && matchMedia('(min-width: 1024px)').matches) st2.open = true;
    void this.syncBookmark();
    if (this.reviewOf) { this.applyAnswer(this.reviewOf); await this.revealResult(this.reviewOf, true); return; }
    if (prevRes) { this.applyAnswer(prevRes.answer); await this.revealResult(prevRes.answer, false); }
    else if (pending) { this.applyAnswer(pending); }
    this.updateCounter();
    this.startTimer();
    window.scrollTo({ top: 0 });
  }

  keypadHtml() {
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'];
    return `<div class="keypad" data-keypad role="group" aria-label="数値入力">${keys.map((k) => k === '' ? '<span></span>' : `<button type="button" class="key${k === 'del' ? ' key-del' : ''}" data-key="${k}">${k === 'del' ? '削除' : k}</button>`).join('')}</div>`;
  }

  // ----- selection -----
  inputs() { return [...this.host.querySelectorAll<HTMLInputElement>('.pr-body input[name="ans"]')]; }
  selected() { return this.inputs().filter((i) => i.checked).map((i) => i.value); }
  currentAnswer(): string[] {
    if (this.kind === 'numeric') return this.digits ? [this.digits] : [];
    if (this.kind === 'ordering') return this.order.slice();
    // official label order for sets
    const sel = new Set(this.selected());
    return (this.q.options || []).map((o) => o.label).filter((l) => sel.has(l));
  }
  canAnswer() {
    const r = this.q.response;
    switch (this.kind) {
      case 'radio': return this.selected().length === 1;
      case 'checkbox': return r.selectAll ? this.selected().length >= 1 : this.selected().length === r.selectCount;
      case 'ordering': return this.order.length === this.orderTarget();
      case 'numeric': return this.digits.length === this.cellCount();
      default: return false;
    }
  }
  applyAnswer(ans: string[]) {
    if (this.kind === 'numeric') { this.digits = ans[0] || ''; this.paintCells(); return; }
    if (this.kind === 'ordering') this.order = ans.slice();
    for (const i of this.inputs()) i.checked = ans.includes(i.value);
    this.paintOrder();
    this.paintSelected();
  }
  paintCells() {
    const cells = this.host.querySelectorAll<HTMLElement>('.pr-body [data-answer-grid] .cell');
    cells.forEach((c, i) => { c.textContent = this.digits[i] ?? ''; c.classList.toggle('is-next', i === this.digits.length && !this.answered && !this.viewOnly); });
  }
  paintOrder() {
    if (this.kind !== 'ordering') return;
    this.host.querySelectorAll<HTMLElement>('.opt').forEach((row) => {
      const l = row.dataset.label!;
      let b = row.querySelector<HTMLElement>('.opt-order');
      if (!b) { b = document.createElement('span'); b.className = 'opt-order'; row.querySelector('.opt-label')!.after(b); }
      const n = this.order.indexOf(l);
      b.textContent = n >= 0 ? String(n + 1) : '';
    });
  }
  paintSelected() {
    this.host.querySelectorAll<HTMLElement>('.opt, .opt-tr').forEach((row) => {
      const inp = row.querySelector<HTMLInputElement>('input[name="ans"]');
      row.classList.toggle('is-selected', !!inp?.checked);
    });
  }
  updateCounter() {
    const c = this.host.querySelector('[data-counter]');
    const t = this.counterText();
    if (c && t) c.textContent = t;
    const b = this.host.querySelector<HTMLButtonElement>('[data-act="answer"]');
    if (b) b.disabled = !this.canAnswer();
    this.paintSelected();
    if (this.isMock && !this.run.submitted) {
      const a = this.currentAnswer();
      if (a.length) this.run.answers[this.qid] = a; else delete this.run.answers[this.qid];
      saveRun(this.run);
      const ac = this.host.querySelector('.pr-answered');
      if (ac) ac.textContent = `解答済み ${Object.values(this.run.answers).filter((x) => x && x.length).length}/${this.run.qids.length}`;
    }
  }

  onChange(e: Event) {
    const t = e.target as HTMLInputElement;
    if (t.name !== 'ans' || this.answered || this.viewOnly) return;
    if (this.kind === 'ordering') {
      if (t.checked) { if (this.order.length < this.orderTarget()) this.order.push(t.value); else t.checked = false; }
      else this.order = this.order.filter((x) => x !== t.value);
      this.paintOrder();
    }
    this.updateCounter();
  }
  typeDigit(k: string) {
    if (this.answered || this.viewOnly) return;
    if (k === 'del') this.digits = this.digits.slice(0, -1);
    else if (/^[0-9]$/.test(k) && this.digits.length < this.cellCount()) this.digits += k;
    this.paintCells();
    this.updateCounter();
  }
  onKey(e: KeyboardEvent) {
    if (!this.q || this.showingSummary || this.kind !== 'numeric' || this.answered || this.viewOnly) return;
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (/^[0-9]$/.test(e.key)) { this.typeDigit(e.key); e.preventDefault(); }
    else if (e.key === 'Backspace' || e.key === 'Delete') { this.typeDigit('del'); e.preventDefault(); }
    else if (e.key === 'Enter' && this.canAnswer() && !this.isMock) { void this.answer(); }
  }

  async onClick(e: MouseEvent) {
    const el = e.target as HTMLElement;
    const key = el.closest<HTMLElement>('[data-key]');
    if (key) { this.typeDigit(key.dataset.key!); return; }
    // table rows as options
    const tr = el.closest<HTMLElement>('tr.opt-tr');
    if (tr && !el.closest('input,label') && !this.answered && !this.viewOnly) {
      const inp = tr.querySelector<HTMLInputElement>('input[name="ans"]');
      if (inp && !inp.disabled) { inp.checked = inp.type === 'checkbox' ? !inp.checked : true; inp.dispatchEvent(new Event('change', { bubbles: true })); }
      return;
    }
    // group chips: stay inside the run when the target is part of it
    const chip = el.closest<HTMLAnchorElement>('a.chip-q');
    if (chip) {
      const i = this.run.qids.indexOf(chip.dataset.qid || '');
      if (i >= 0) { e.preventDefault(); void this.show(i, { fromSummary: this.showingFromSummary }); }
      return;
    }
    const sr = el.closest<HTMLElement>('[data-summary-q]');
    if (sr) { e.preventDefault(); void this.show(Number(sr.dataset.summaryQ), { fromSummary: true }); return; }
    const act = el.closest<HTMLElement>('[data-act]')?.dataset.act;
    if (!act) return;
    switch (act) {
      case 'answer': if (this.canAnswer()) await this.answer(); break;
      case 'next': if (this.run.index < this.run.qids.length - 1) await this.show(this.run.index + 1); break;
      // prev/next side buttons: move only — never answer, record or fetch grading
      case 'pnav-next': if (this.run.index < this.run.qids.length - 1) await this.show(this.run.index + 1, { fromSummary: this.showingFromSummary }); break;
      case 'pnav-prev': if (this.run.index > 0) await this.show(this.run.index - 1, { fromSummary: this.showingFromSummary }); break;
      case 'reveal': await this.reveal(); break;
      case 'finish': await this.summary(); break;
      case 'summary': await this.summary(); break;
      case 'submit': await this.submitMock(); break;
      case 'retry': {
        // clear this question's result in the current run so show() renders it unanswered;
        // history (IndexedDB) keeps the earlier attempt and records the new one on answer.
        this.reviewOf = null; this.answered = false; this.viewOnly = false;
        delete this.run.results[this.qid]; delete this.run.answers[this.qid];
        if (!this.run.submitted) this.run.finishedAt = undefined;
        saveRun(this.run);
        await this.show(this.run.index); break;
      }
      case 'bookmark': await this.toggleBookmark(); break;
      case 'wrong-only': this.startWrongOnly(); break;
      case 'share-image': await this.shareImage(el.closest('button')!); break;
      case 'random-again': location.href = `/${this.run.qual}/`; break;
    }
  }

  async syncBookmark() {
    const b = this.host.querySelector<HTMLButtonElement>('[data-act="bookmark"]');
    if (!b) return;
    try {
      const r = await getRecord(this.o.qual, this.qid);
      b.setAttribute('aria-pressed', r?.bookmarked ? 'true' : 'false');
    } catch { /* IndexedDB unavailable */ }
  }
  async toggleBookmark() {
    const b = this.host.querySelector<HTMLButtonElement>('[data-act="bookmark"]')!;
    const on = b.getAttribute('aria-pressed') !== 'true';
    await setBookmark(this.o.qual, this.qid, on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  }

  // ----- immediate grading -----
  async answer() {
    const ans = this.currentAnswer();
    this.answered = true;
    this.lockInputs();
    const btn = this.host.querySelector<HTMLButtonElement>('[data-act="answer"]');
    if (btn) { btn.disabled = true; btn.textContent = '判定中…'; }
    let e: GradingEntry;
    try { e = await getGrading(this.o.qual, this.qid); }
    catch (err) {
      this.answered = false; this.unlockInputs();
      if (btn) { btn.disabled = false; btn.textContent = '解答する'; }
      alert('判定データを取得できませんでした。通信状態を確認してください。');
      return;
    }
    const out = grade(this.q, e, ans);
    this.run.results[this.qid] = { answer: ans, result: out.result };
    saveRun(this.run);
    if (out.result !== 'unanswered') { try { await recordAnswer(this.o.qual, this.qid, ans, out.result); } catch { /* storage unavailable */ } }
    this.host.dataset.motionGrade = '1'; // motion hook: answer feedback
    this.paintResult(e, ans, out);
    this.replaceFooter();
  }
  /** 「解答だけ見る」: the tap is the (only) trigger of this grading fetch; nothing is recorded. */
  async reveal() {
    if (this.answered || this.viewOnly || this.isMock || this.reviewOf) return;
    this.viewOnly = true;
    this.lockInputs();
    const btn = this.host.querySelector<HTMLButtonElement>('[data-act="reveal"]');
    if (btn) { btn.disabled = true; btn.textContent = '読み込み中…'; }
    let e: GradingEntry;
    try { e = await getGrading(this.o.qual, this.qid); }
    catch {
      this.viewOnly = false; this.unlockInputs();
      if (btn) { btn.disabled = false; btn.textContent = '解答だけ見る'; }
      alert('解答データを取得できませんでした。通信状態を確認してください。');
      return;
    }
    const out = grade(this.q, e, []);
    this.host.dataset.motionGrade = '1'; // motion hook: answer feedback
    this.paintResult(e, [], out, false, true);
    this.replaceFooter();
  }
  lockInputs() { this.inputs().forEach((i) => (i.disabled = true)); this.host.querySelector('[data-keypad]')?.classList.add('is-locked'); this.paintCells(); }
  unlockInputs() { this.inputs().forEach((i) => (i.disabled = false)); this.host.querySelector('[data-keypad]')?.classList.remove('is-locked'); }
  replaceFooter() {
    const f = this.host.querySelector('.pr-foot');
    if (f) f.outerHTML = this.footer();
  }

  async revealResult(ans: string[], review: boolean) {
    this.answered = true;
    this.lockInputs();
    const e = await getGrading(this.o.qual, this.qid);
    const out = grade(this.q, e, ans);
    this.paintResult(e, ans, out, review);
    this.replaceFooter();
  }

  paintResult(e: GradingEntry, ans: string[], out: Outcome, review = false, viewOnly = false) {
    const multi = this.kind === 'checkbox' || this.kind === 'ordering';
    this.host.querySelectorAll<HTMLElement>('.opt, .opt-tr').forEach((row) => {
      const st = out.perOption[row.dataset.label!] || 'none';
      row.classList.add('is-graded', `st-${st}`);
      const s = row.querySelector('.opt-state');
      if (s && viewOnly) { s.textContent = st === 'missed' ? '○ 正答' : ''; return; }
      if (s) s.textContent = st === 'none' ? (multi && e.grading.type !== 'excluded' && e.grading.type !== 'all_correct' ? OPT_STATE_TEXT['none-multi'] : '') : OPT_STATE_TEXT[st];
    });
    const box = this.host.querySelector<HTMLElement>('[data-result]')!;
    const p = parseQid(this.qid);
    let after = '';
    if (this.isSingle || review) {
      const links: string[] = [];
      const s = this.o.single;
      if (s?.prev && s.qid === this.qid) links.push(`<a class="btn btn-ghost" href="${questionPath(s.prev)}">← 前の問題</a>`);
      links.push(`<a class="btn btn-subtle" href="/${this.o.qual}/sessions/#s${p.session}">${esc(sessionLabel(p.session, p.qual))}を解く</a>`);
      if (this.o.hasCurriculum) links.push(`<a class="btn btn-subtle" href="/${this.o.qual}/fields/">分野別で続ける</a>`);
      after = `<nav class="after-links">${links.join('')}</nav>`;
    }
    const reviewHead = review ? `<p class="review-note">前回の解答を表示しています（復習）。</p>`
      : viewOnly ? `<p class="review-note view-only-note">解答だけを表示しています。この問題は未回答として扱われ、履歴には記録されません。</p>` : '';
    box.innerHTML = `${reviewHead}${renderResult(this.q, e, ans, out, this.o.qualName, viewOnly, review || viewOnly ? '' : this.milestone(out))}<div data-expl></div>${sourceNote(this.q, this.o.qualName)}${after}`;
    box.hidden = false;
    // numeric: show the official digits as the printed string next to the input; cells keep user's entry
    void this.maybeExplanation(box.querySelector<HTMLElement>('[data-expl]')!);
    if (!review) box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  /** Flame milestone chip for a correct answer (run-local counts only; nothing is stored). */
  milestone(out: Outcome) {
    if (out.result !== 'correct' && out.result !== 'all_correct') return '';
    const r = this.run;
    const ok = (id: string) => { const x = r.results[id]; return !!x && (x.result === 'correct' || x.result === 'all_correct'); };
    if (r.qids.length < 2) return '薪を1本くべた';
    let streak = 0;
    for (let i = r.index; i >= 0 && ok(r.qids[i]); i--) streak++;
    if (streak >= 2) return `${streak}問連続正解`;
    const n = r.qids.filter(ok).length;
    return n >= 2 ? `この演習で${n}問正解` : '薪を1本くべた';
  }

  async maybeExplanation(slot: HTMLElement) {
    // Ren #6: render only when a per-question explanation file exists; otherwise nothing.
    let has = this.o.single?.qid === this.qid ? !!this.o.single?.hasExplanation : false;
    if (!has) {
      if (!explanationIds) {
        try { const idx = await loadIndex(this.o.qual); explanationIds = new Set(idx.questions.filter((q) => q.e).map((q) => q.id)); }
        catch { explanationIds = new Set(); }
      }
      has = explanationIds.has(this.qid);
    }
    if (!has) return;
    const ex = await loadExplanation(this.o.qual, this.qid);
    if (ex) slot.innerHTML = renderExplanation(ex as Record<string, unknown>);
  }

  // ----- mock exam -----
  async submitMock() {
    const r = this.run;
    const unanswered = r.qids.filter((id) => !(r.answers[id] && r.answers[id].length)).length;
    if (!confirm(unanswered ? `未解答が${unanswered}問あります。採点しますか？` : 'すべての解答を採点します。よろしいですか？')) return;
    this.stopTimer();
    const sessions = [...new Set(r.qids.map((id) => parseQid(id).session))];
    // first and only grading fetch of a mock run happens here
    await Promise.all(sessions.map((s) => loadGrading(r.qual, s)));
    for (const id of r.qids) {
      const q = await getQuestion(r.qual, id);
      const e = await getGrading(r.qual, id);
      const ans = r.answers[id] || [];
      const out = grade(q, e, ans);
      r.results[id] = { answer: ans, result: out.result };
      if (ans.length && out.result !== 'unanswered') { try { await recordAnswer(r.qual, id, ans, out.result); } catch { /* */ } }
      else if (out.result === 'excluded' || out.result === 'all_correct') { /* not answered: no history */ }
    }
    r.submitted = true;
    saveRun(r);
    await this.summary();
  }

  // ----- session result -----
  tally() {
    const r = this.run;
    let correct = 0, incorrect = 0, excluded = 0;
    for (const id of r.qids) {
      const x = r.results[id];
      if (!x) continue;
      if (x.result === 'correct' || x.result === 'all_correct') correct++;
      else if (x.result === 'excluded') excluded++;
      else incorrect++;
    }
    return { correct, incorrect, excluded, graded: correct + incorrect, done: correct + incorrect + excluded };
  }
  async summary() {
    this.stopTimer();
    this.showingSummary = true;
    const r = this.run;
    if (!r.finishedAt) r.finishedAt = new Date().toISOString();
    saveRun(r);
    const t = this.tally();
    const acc = t.graded ? Math.round((t.correct / t.graded) * 100) : 0;
    // V4: the restrained expressions only (same pair as the per-question result panel); no loud cheer.
    const kumaExpr = t.graded && t.correct * 2 >= t.graded ? 'joy' : 'encourage';
    // mark questions that have an explanation (index `e` flag; nothing is shown for the others)
    let withExpl = new Set<string>();
    try { withExpl = new Set((await loadIndex(r.qual)).questions.filter((q) => q.e).map((q) => q.id)); } catch { /* marks are optional */ }
    const rows = r.qids.map((id, i) => {
      const x = r.results[id];
      const [sym, word, cls] = !x ? ['・', '未解答', 'st-none'] : x.result === 'correct' || x.result === 'all_correct' ? ['○', '正解', 'st-ok'] : x.result === 'excluded' ? ['－', '対象外', 'st-ex'] : ['×', x.result === 'unanswered' ? '未解答' : '不正解', 'st-ng'];
      return `<li><a href="${questionPath(id)}" class="sum-row ${cls}" data-summary-q="${i}"><span class="sum-mark"><span aria-hidden="true">${sym}</span> ${word}</span><span class="sum-label">${esc(questionCodePrefixed(id))}</span>${withExpl.has(id) ? '<span class="badge badge-expl">解説</span>' : ''}</a></li>`;
    }).join('');
    const mins = r.mode === 'mock' && r.elapsedMs ? `<p class="meta">所要時間 ${fmtElapsed(r.elapsedMs)}</p>` : '';
    let challengeShare = '';
    if (r.challenge) {
      const url = `${SITE_ORIGIN}${r.challenge.path}`;
      const text = `${r.challenge.title}に挑戦した結果、${t.correct}/${t.graded}問正解でした。 #臥薪嘗胆 #国家試験チャレンジ\n${url}`;
      challengeShare = `<section class="sum-share"><h2 class="h2">結果を投稿する</h2><p class="post-text" data-post-text>${esc(text)}</p>${shareGroupHtml({ title: r.challenge.title, hashtags: [], url, text, label: 'チャレンジ結果を共有' })}</section>`;
    }
    const wrong = r.qids.filter((id) => r.results[id] && (r.results[id].result === 'incorrect' || r.results[id].result === 'unanswered'));
    this.host.innerHTML = `<div class="pr-top" data-glass="bar"><div class="pr-row pr-main-row"><a class="pr-brand" href="/" aria-label="臥薪嘗胆 トップへ"><img src="${BRAND_ICON.mark}" alt="" width="24" height="24"><span>臥薪嘗胆</span></a><a class="pr-exit" href="/${r.qual}/">← 資格トップ</a><span class="pr-title">${esc(r.title)}</span></div></div>
<section class="summary" data-summary>
<div class="sum-head"><div class="sum-say"><h1 class="h1">結果</h1><p class="meta">${esc(this.o.qualName)}　${esc(r.title)}${r.mode === 'mock' ? '（模試）' : ''}</p>
<div class="score"><p class="score-main"><span class="score-n" data-score>${t.correct} / ${t.graded}</span> 問正解</p>
<p class="score-acc">正答率 <strong data-accuracy>${acc}%</strong></p></div></div>
<span class="kuma-stand"><img class="kuma kuma-sm" src="${exprSrc(kumaExpr)}" alt="薪KUMA" width="128" height="128" onerror="this.onerror=null;this.src='/brand/kuma-256.png?v=glass-b2'"></span>
<div class="progress" aria-hidden="true"><span style="width:${acc}%"></span></div></div>
${t.excluded ? `<p class="meta">採点対象外 ${t.excluded}問（分母から除外）</p>` : ''}${mins}
<div class="sum-actions">
${wrong.length ? `<button type="button" class="btn btn-primary btn-cta" data-act="wrong-only">間違えた問題だけ復習（${wrong.length}問）</button>` : ''}
<button type="button" class="btn btn-ghost" data-act="share-image">結果を画像で共有</button>
<a class="btn btn-subtle" href="/${r.qual}/">資格トップへ</a></div>
${challengeShare}
<h2 class="h2">問題ごとの結果</h2><ol class="sum-list">${rows}</ol></section>`;
    wireShareCopy(this.host);
    window.scrollTo({ top: 0 });
  }

  startWrongOnly() {
    const r = this.run;
    const wrong = r.qids.filter((id) => r.results[id] && (r.results[id].result === 'incorrect' || r.results[id].result === 'unanswered'));
    if (!wrong.length) return;
    launch(newRun({ qual: r.qual, kind: 'review', mode: 'immediate', title: `${r.title}・間違えた問題`, qids: wrong, returnPath: `/${r.qual}/` }));
  }

  async shareImage(btn: HTMLButtonElement) {
    const t = this.tally();
    const d = new Date();
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true'); // motion hook: busy state
    try {
      const blob = await drawResultImage({
        qualName: this.o.qualName, setName: this.run.challenge?.title || this.run.title,
        correct: t.correct, graded: t.graded, excluded: t.excluded,
        date: `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`,
      });
      (window as unknown as Record<string, unknown>).__gashinLastShareImage = { size: blob.size, type: blob.type };
      await shareOrDownload(blob, `gashin-result-${Date.now()}.png`, `${this.o.qualName} ${t.correct}/${t.graded}問正解 #臥薪嘗胆`);
      btn.dataset.motionDone = '1'; // motion hook: completion pop
    } finally { btn.disabled = false; btn.removeAttribute('aria-busy'); }
  }
}

// ---------- entry points ----------
export function makeSingleRun(qual: string, qid: string): Run {
  const p = parseQid(qid);
  return newRun({ qual, kind: 'single', mode: 'immediate', title: questionCodePrefixed(qid), qids: [qid], returnPath: questionPath(qid) });
}
export function attachRun(run: Run) { setAttached(run.id); }
export { challengePath };
