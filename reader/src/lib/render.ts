// Isomorphic question renderer: pure functions returning HTML strings.
// Used at build time (Astro, static HTML readable without JS) AND in the browser by the
// practice runner, so both produce identical markup. Never receives grading data except in
// renderResult(), which is only called client-side after the grading JSON was fetched.
import type {
  ContentBlock, ParagraphBlock, TableBlock, TableCell, FigureBlock, AnswerGridBlock, PublicQuestion,
  Stimulus, Option, GradingEntry, LastResult, QualificationConfig,
} from './types';
import { parseQid, questionPath, questionCodePrefixed, blockDisplayName, paperDisplayName, qualificationConfig, sessionLabel, fillTemplate } from './ids';

export const esc = (s: unknown) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export interface RenderCtx {
  stimulus?: Stimulus | null;
  math?: (latex: string, display: boolean) => string;
  /** name attribute of the option inputs */
  inputName?: string;
}

// ---------- paragraph with emphasis spans ----------
const TAG: Record<string, string> = { bold: 'strong', underline: 'u', subscript: 'sub', superscript: 'sup' };
export function renderRich(text: string, spans?: ParagraphBlock['spans']) {
  // offsets are code-point offsets into text (spans never alter text)
  const cps = Array.from(text);
  if (!spans || !spans.length) return esc(text);
  const cuts = new Set<number>([0, cps.length]);
  for (const s of spans) { cuts.add(Math.max(0, Math.min(cps.length, s.start))); cuts.add(Math.max(0, Math.min(cps.length, s.end))); }
  const pts = [...cuts].sort((a, b) => a - b);
  let out = '';
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    if (a === b) continue;
    let seg = esc(cps.slice(a, b).join(''));
    const active = spans.filter((s) => s.start <= a && s.end >= b).map((s) => TAG[s.style]).filter(Boolean);
    for (const t of [...new Set(active)].sort()) seg = `<${t}>${seg}</${t}>`;
    out += seg;
  }
  return out;
}

// ---------- tables ----------
function cellText(c: TableCell): string | null {
  if (typeof c === 'string') return c;
  if ('covered' in c) return null;
  return c.text;
}
function cellAttrs(c: TableCell) {
  if (typeof c === 'string' || 'covered' in c) return '';
  return (c.rowspan ? ` rowspan="${c.rowspan}"` : '') + (c.colspan ? ` colspan="${c.colspan}"` : '');
}
function hasSpans(t: TableBlock) {
  return t.rows.some((r) => r.some((c) => typeof c !== 'string'));
}
function renderTable(t: TableBlock, ctx: RenderCtx, optionLabels: Set<string>) {
  const name = ctx.inputName || 'ans';
  const cap = t.caption ? `<caption>${esc(t.caption)}</caption>` : '';
  if (t.optionRows) {
    let head = '';
    if (t.header?.length) head = `<thead><tr>${t.header.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead>`;
    const body = t.rows.map((r) => {
      const first = cellText(r[0]);
      if (first !== null && optionLabels.has(first.trim())) {
        const lab = first.trim();
        return `<tr class="opt-tr" data-label="${esc(lab)}"><th scope="row"><label class="opt-tr-label"><input type="radio" name="${esc(name)}" value="${esc(lab)}"><span class="opt-label">${esc(lab)}</span></label><span class="opt-state" aria-live="polite"></span></th>${r.slice(1).map((c) => cellText(c) === null ? '' : `<td${cellAttrs(c)}>${esc(cellText(c))}</td>`).join('')}</tr>`;
      }
      return `<tr class="tr-head">${r.map((c) => cellText(c) === null ? '' : `<th scope="col"${cellAttrs(c)}>${esc(cellText(c))}</th>`).join('')}</tr>`;
    }).join('');
    return `<div class="tbl-wrap"><table class="tbl tbl-options" data-option-table>${cap}${head}<tbody>${body}</tbody></table></div>`;
  }
  const stack = !!(t.header && t.header.length && !hasSpans(t) && t.rows.every((r) => r.length === t.header!.length));
  const head = t.header?.length ? `<thead><tr>${t.header.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead>` : '';
  const body = t.rows.map((r) => `<tr>${r.map((c, i) => {
    const tx = cellText(c);
    if (tx === null) return '';
    const dl = stack ? ` data-label="${esc(t.header![i] ?? '')}"` : '';
    return `<td${cellAttrs(c)}${dl}>${esc(tx)}</td>`;
  }).join('')}</tr>`).join('');
  return `<div class="tbl-wrap"><table class="tbl${stack ? ' tbl-stack' : ''}">${cap}${head}<tbody>${body}</tbody></table></div>`;
}

// ---------- figures ----------
function bookletLabel(f: FigureBlock) {
  const parts = (f.assetKey || '').split('/');
  const no = parts[parts.length - 1] || '';
  const isBooklet = parts[3] === 'booklet';
  let s = isBooklet ? `別冊 No.${no.replace(/^0+(?=\w)/, '')}` : '';
  if (f.bookletPdfPage) s += `${s ? '・' : ''}別冊PDF p.${f.bookletPdfPage}`;
  if (f.questionPdfPage) s += `${s ? '・' : ''}問題冊子 p.${f.questionPdfPage}`;
  return s;
}
function renderFigure(f: FigureBlock) {
  const label = bookletLabel(f);
  const cap = [f.caption ? esc(f.caption) : '', label ? `<span class="fig-src">${esc(label)}</span>` : ''].filter(Boolean).join(' ');
  if (f.linkStatus === 'resolved' && f.assetFiles?.length) {
    // A figure may be stored as several raster pieces (e.g. horizontal strips in dentist-119):
    // they are stacked without gaps in their listed order, inside ONE lightbox link.
    const n = f.assetFiles.length;
    const alt = `図${label ? '（' + label + '）' : ''}`;
    const imgs = f.assetFiles.map((src, i) =>
      `<img src="${esc(src)}" alt="${i === 0 ? esc(alt) : ''}" loading="lazy" decoding="async">`).join('');
    return `<figure class="fig${n > 1 ? ' fig-multi' : ''}"><a class="fig-link" href="${esc(f.assetFiles[0])}" data-lightbox><span class="fig-stack">${imgs}</span></a><figcaption>${cap}${cap ? ' ' : ''}<span class="fig-hint">タップで拡大</span></figcaption></figure>`;
  }
  // officially_withheld / missing: explicit panel, never a broken image
  return `<figure class="fig fig-withheld" data-link-status="${esc(f.linkStatus)}"><div class="fig-panel" role="note">この図は公式資料で非公表のため、掲載していません</div>${cap ? `<figcaption>${cap}</figcaption>` : ''}</figure>`;
}

// ---------- answer grid (numeric) ----------
const CIRCLED = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳';
export function gridCells(g: { digits?: number; format?: string }) {
  // returns sequence of {cell:index} or {fixed:char}
  const out: ({ cell: number } | { fixed: string })[] = [];
  if (g.format) {
    let k = 0;
    for (const ch of Array.from(g.format)) {
      if (CIRCLED.includes(ch)) out.push({ cell: k++ });
      else if (ch.trim()) out.push({ fixed: ch });
    }
    if (k > 0) return out;
  }
  for (let i = 0; i < (g.digits || 0); i++) out.push({ cell: i });
  return out;
}
export function renderGridCells(g: { digits?: number; format?: string; unit?: string }, values?: string[], cls = '') {
  const cells = gridCells(g).map((c) => 'cell' in c
    ? `<span class="cell" data-cell="${c.cell}">${esc(values?.[c.cell] ?? '')}</span>`
    : `<span class="cell-fixed">${esc(c.fixed)}</span>`).join('');
  return `<span class="agrid-cells ${cls}">${cells}</span>${g.unit ? `<span class="agrid-unit">${esc(g.unit)}</span>` : ''}`;
}
function renderAnswerGrid(g: AnswerGridBlock) {
  return `<div class="agrid" data-answer-grid data-digits="${g.digits}"${g.format ? ` data-format="${esc(g.format)}"` : ''}>${renderGridCells(g)}</div>`;
}

// ---------- stimulus ----------
function chipsHtml(st: Stimulus, currentId: string) {
  const chips = st.appliesTo.map((id) => {
    const cur = id === currentId;
    return `<a class="chip-q${cur ? ' is-current' : ''}" href="${questionPath(id)}" data-qid="${esc(id)}"${cur ? ' aria-current="page"' : ''}>${esc(questionCodePrefixed(id))}</a>`;
  }).join('');
  return `<nav class="stim-chips" aria-label="この症例の問題"><span class="stim-chips-label">この症例の問題:</span>${chips}</nav>`;
}
function groupRange(st: Stimulus) {
  const ids = [...st.appliesTo].sort((a, b) => parseQid(a).number - parseQid(b).number);
  return ids.length > 1 ? `${questionCodePrefixed(ids[0])}〜${parseQid(ids[ids.length - 1]).number}` : questionCodePrefixed(ids[0]);
}
export function renderStimulusPanel(st: Stimulus, currentId: string, ctx: RenderCtx) {
  return `<details class="stim" data-stim="${esc(st.id)}"><summary><span class="stim-title">共通症例</span><span class="stim-range">（${groupRange(st)}）</span><span class="stim-toggle" aria-hidden="true"></span></summary><div class="stim-body">${renderBlocks(st.blocks, { ...ctx, stimulus: null }, new Set())}</div>${chipsHtml(st, currentId)}</details>`;
}

// ---------- blocks ----------
export function renderBlocks(blocks: ContentBlock[], ctx: RenderCtx, optionLabels: Set<string>, currentId = ''): string {
  return (blocks || []).map((b) => {
    switch (b.type) {
      case 'paragraph': return `<p class="para">${renderRich(b.text, b.spans)}</p>`;
      case 'list': {
        const t = b.ordered ? 'ol' : 'ul';
        return `<${t} class="lst">${b.items.map((i) => `<li>${esc(i)}</li>`).join('')}</${t}>`;
      }
      case 'table': return renderTable(b, ctx, optionLabels);
      case 'figure': return renderFigure(b);
      case 'math': {
        // Some pharmacist records carry the formula as faithful plain text
        // (field `text`, no `latex`) — render the text as printed; never feed
        // a non-string to KaTeX (it throws and kills the build; found
        // 2026-12-10 on pharmacist-110-riron-094, 6 blocks in 109/110).
        if (typeof b.latex === 'string' && b.latex) return ctx.math
          ? `<div class="math${b.display ? ' math-display' : ''}">${ctx.math(b.latex, b.display)}</div>`
          : `<code class="math-src" data-latex="${esc(b.latex)}" data-display="${b.display ? 1 : 0}">${esc(b.latex)}</code>`;
        return `<p class="math-text">${esc((b as { text?: string }).text || '')}</p>`;
      }
      case 'code': return `<pre class="code"><code${b.language ? ` data-lang="${esc(b.language)}"` : ''}>${esc(b.code)}</code></pre>`;
      case 'answerGrid': return renderAnswerGrid(b);
      case 'reference': {
        const st = ctx.stimulus;
        if (st && st.id === b.stimulusId && st.panelFor.includes(currentId)) return renderStimulusPanel(st, currentId, ctx);
        return '';
      }
      default: return '';
    }
  }).join('');
}

function renderOptionBody(o: Option, ctx: RenderCtx) {
  if (o.terms && o.terms.length >= 2) {
    return `<span class="opt-terms">${o.terms.map((t) => `<span class="opt-term">${esc(t)}</span>`).join('')}</span>`;
  }
  return (o.blocks || []).map((b) => {
    if (b.type === 'paragraph') return `<span class="opt-text">${renderRich(b.text, b.spans)}</span>`;
    return renderBlocks([b], ctx, new Set());
  }).join('');
}

export type InputKind = 'radio' | 'checkbox' | 'ordering' | 'numeric' | 'none';
export function inputKind(q: PublicQuestion): InputKind {
  const r = q.response || { type: 'choice' };
  if (r.type === 'numeric') return 'numeric';
  if (r.type === 'ordering') return 'ordering';
  if (r.type !== 'choice') return 'none';
  if (r.selectAll || (r.selectCount ?? 1) > 1) return 'checkbox';
  return 'radio';
}
export function hasOptionTable(q: PublicQuestion) {
  return (q.content || []).some((b) => b.type === 'table' && b.optionRows);
}

export function renderOptions(q: PublicQuestion, ctx: RenderCtx) {
  const kind = inputKind(q);
  if (!q.options?.length || hasOptionTable(q)) return '';
  const name = ctx.inputName || 'ans';
  const t = kind === 'checkbox' || kind === 'ordering' ? 'checkbox' : 'radio';
  const rows = q.options.map((o) => `<label class="opt" data-label="${esc(o.label)}"><input type="${t}" name="${esc(name)}" value="${esc(o.label)}"><span class="opt-mark" aria-hidden="true"></span><span class="opt-label">${esc(o.label)}</span><span class="opt-body">${renderOptionBody(o, ctx)}</span><span class="opt-state" aria-live="polite"></span></label>`).join('');
  return `<fieldset class="opts${q.options.some((o) => o.terms?.length) ? ' opts-terms' : ''}" data-kind="${kind}"><legend class="sr-only">選択肢</legend>${rows}</fieldset>`;
}

export function selectInstruction(q: PublicQuestion) {
  const r = q.response || { type: 'choice' };
  if (r.type === 'choice' && r.selectAll) return 'すべて選べ';
  if (r.type === 'choice' && (r.selectCount ?? 1) > 1) return `${r.selectCount}つ選べ`;
  return '';
}

/** Question body: stimulus panel / chips + heading + stem + options. */
export function renderQuestion(q: PublicQuestion, ctx: RenderCtx) {
  const labels = new Set((q.options || []).map((o) => o.label));
  const st = ctx.stimulus && ctx.stimulus.appliesTo.includes(q.id) ? ctx.stimulus : null;
  let pre = '';
  const hasRef = (q.content || []).some((b) => b.type === 'reference');
  if (st) {
    if (st.panelFor.includes(q.id) && !hasRef) pre = renderStimulusPanel(st, q.id, ctx);
    else if (!st.panelFor.includes(q.id)) pre = `<div class="stim-chipsbar">${chipsHtml(st, q.id)}</div>`;
  }
  const body = renderBlocks(q.content, { ...ctx, stimulus: st }, labels, q.id);
  return `${pre}<article class="qv" data-qid="${esc(q.id)}"><div class="q-head"><h1 class="q-num">${esc(questionCodePrefixed(q.id))}</h1><span class="badge badge-official">公式原本照合済み</span></div><div class="q-stem">${body}</div>${renderOptions(q, ctx)}</article>`;
}

// ---------- result (client only, after grading fetch) ----------
export interface Outcome {
  result: LastResult | 'unanswered';
  perOption: Record<string, 'picked-correct' | 'picked-wrong' | 'missed' | 'none'>;
}

export function gradingAnswerText(e: GradingEntry, q: PublicQuestion) {
  const g = e.grading;
  switch (g.type) {
    case 'exact_set': return (g.answerLabels || []).join(', ');
    case 'accepted_sets': return (g.acceptedLabelSets || []).map((s) => s.join(', ')).join(' ／ ');
    case 'exact_sequence': return (g.answerSequence || []).join(' → ');
    case 'exact_numeric': return g.answerValuePrinted ?? String(g.answerValue ?? '');
    default: return '';
  }
}

const BADGE_OFFICIAL = '<span class="badge badge-official">公式原本照合済み</span>';

// monochrome flame glyph for the milestone chip (v4: flame is a small accent only)
const FLAME_SVG = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12.4 1.5c.7 3.4 4.9 5.6 4.9 10.3 0 .9-.2 1.8-.5 2.5 1-.6 1.7-1.6 2-2.8 1.2 1.7 1.7 3.4 1.7 5A8.3 8.3 0 0 1 12 23a8.3 8.3 0 0 1-8.5-6.5c-.5-4.3 2.6-6.3 4-9.3.6 1.3.9 2.6.8 3.9 1.7-2.2 3.8-5.3 4.1-9.6z"/></svg>';

/** viewOnly: 「解答だけ見る」. milestone: optional flame-chip text for a correct answer (UI copy from the runner). */
export function renderResult(q: PublicQuestion, e: GradingEntry, answer: string[], o: Outcome, qualName: string, viewOnly = false, milestone = '') {
  const g = e.grading;
  const treat = e.treatment || g.treatment || null;
  let status = '';
  if (o.result === 'correct') status = '<p class="res-status res-ok"><span class="sym" aria-hidden="true">○</span> 正解</p>';
  else if (o.result === 'all_correct') status = '<p class="res-status res-ok"><span class="sym" aria-hidden="true">○</span> 正解（全員正解として取扱い）</p>';
  else if (o.result === 'incorrect') status = '<p class="res-status res-ng"><span class="sym" aria-hidden="true">×</span> 不正解</p>';
  else if (o.result === 'unanswered') status = '<p class="res-status res-ng"><span class="sym" aria-hidden="true">×</span> 不正解（未解答）</p>';
  else status = '<p class="res-status res-ex"><span class="sym" aria-hidden="true">－</span> 採点対象外</p>';
  if (viewOnly) status = `<p class="res-status res-view"><span class="sym" aria-hidden="true">●</span> 公式正答を表示${g.type === 'excluded' ? '（採点対象外）' : ''}</p>`;

  const kind = inputKind(q);
  const yours = answer.length ? (kind === 'ordering' ? answer.join(' → ') : answer.join(', ')) : '（未解答）';
  let official = '';
  if (g.type === 'exact_numeric') {
    const printed = g.answerValuePrinted ?? '';
    official = `<div class="res-row"><span class="res-k">公式正答</span><span class="res-v"><span class="num-printed">${esc(printed)}</span> ${q.response?.format || q.response?.digits ? `<span class="res-grid" aria-label="解答欄での表記">${renderGridCells({ digits: q.response.digits, format: q.response.format, unit: q.response.unit }, Array.from(printed))}</span>` : ''}</span></div>`;
  } else if (g.type === 'accepted_sets') {
    official = `<div class="res-row"><span class="res-k">公式正答</span><span class="res-v">複数の正解が認められました<ul class="res-sets">${(g.acceptedLabelSets || []).map((s) => `<li>${esc(s.join(', '))}</li>`).join('')}</ul></span></div>`;
  } else if (g.type === 'exact_set' || g.type === 'exact_sequence') {
    official = `<div class="res-row"><span class="res-k">公式正答</span><span class="res-v">${esc(gradingAnswerText(e, q))}</span></div>`;
  }
  let numericYours = '';
  if (kind === 'numeric') {
    numericYours = `<span class="res-grid">${renderGridCells({ digits: q.response.digits, format: q.response.format, unit: q.response.unit }, Array.from(answer[0] || ''))}</span>`;
  }
  let panels = '';
  if (g.type === 'excluded') {
    panels += `<section class="panel panel-caution" aria-label="採点除外"><h2 class="panel-h">採点対象外</h2><p>この問題は公式に採点対象から除外されました。正誤は付けず、進捗・正答率の集計から外しています。</p></section>`;
  }
  if (g.type === 'all_correct') {
    panels += `<section class="panel panel-caution" aria-label="全員正解"><h2 class="panel-h">全員正解</h2><p>全員正解として取り扱われました。正解として数えます。</p></section>`;
  }
  if (treat && (treat.note || treat.correctOnlyScored || treat.multipleAnswersAccepted || treat.excludedFromScoring)) {
    const flags: string[] = [];
    if (treat.correctOnlyScored) flags.push('正解者のみ採点対象');
    panels += `<section class="panel panel-caution panel-treatment"><h2 class="panel-h">採点上の取扱い（公式資料） ${BADGE_OFFICIAL}</h2>${flags.map((f) => `<p class="treat-flag">${esc(f)}</p>`).join('')}${treat.note ? `<blockquote class="treat-note">${esc(treat.note)}</blockquote>` : ''}</section>`;
  }
  const kumaExpr = viewOnly ? 'normal' : o.result === 'correct' || o.result === 'all_correct' ? 'joy' : o.result === 'incorrect' || o.result === 'unanswered' ? 'encourage' : 'normal';
  // one line from KUMA: celebrate a correct answer, never punish a wrong one
  const cheer = viewOnly ? '' : o.result === 'correct' || o.result === 'all_correct' ? 'その調子。火が育っています。' : o.result === 'incorrect' || o.result === 'unanswered' ? '大丈夫。間違いは次の薪になります。' : '';
  const chip = milestone ? `<span class="chip chip-fire">${FLAME_SVG}${esc(milestone)}</span>` : '';
  return `<div class="res-head"><div class="res-say">${status}${cheer ? `<p class="res-cheer">${cheer}</p>` : ''}<p class="res-chips">${chip}${BADGE_OFFICIAL}</p></div><span class="kuma-stand kuma-stand-result"><img class="kuma kuma-result" src="/brand/expressions/${kumaExpr}.webp" alt="薪KUMA" width="120" height="120" onerror="this.onerror=null;this.src='/brand/kuma-256.png?v=glass-b2'"></span></div>
<div class="res-rows">${viewOnly ? '' : `<div class="res-row"><span class="res-k">あなたの解答</span><span class="res-v">${kind === 'numeric' ? `<span class="num-printed">${esc(answer[0] || '（未解答）')}</span> ${numericYours}` : esc(yours)}</span></div>`}${official}</div>${panels}`;
}

type QuestionSource = Pick<PublicQuestion, 'id' | 'block' | 'number'> & {
  session: number | string;
  anchor?: Partial<PublicQuestion['anchor']>;
};

export function sourceNote(q: QuestionSource, qualName: string, explicitConfig?: QualificationConfig) {
  const qual = explicitConfig?.id ?? parseQid(q.id).qual;
  const config = explicitConfig ?? qualificationConfig(qual);
  const a = q.anchor;
  const pages = a?.startPage == null ? ''
    : a.endPage == null || a.startPage === a.endPage ? `p.${a.startPage}` : `p.${a.startPage}–${a.endPage}`;
  const template = config?.attribution?.questionSourceTemplate ??
    ('出典: {session}{exam} {blockCode}問題 {pages}{sourcePdf}／{answerSourceLabel}' +
      (config?.authority ? ': {authority}公表の{answerSourceLabel}' : ''));
  const note = fillTemplate(template, {
    authority: config?.authority ?? '',
    exam: explicitConfig?.displayName ?? qualName,
    session: sessionLabel(q.session, config),
    sessionNumber: q.session,
    block: paperDisplayName(q.block, config),
    blockCode: blockDisplayName(qual, q.block, config),
    number: q.number,
    pages,
    sourcePdf: a?.sourcePdfName ? `（${a.sourcePdfName}）` : '',
    answerSourceLabel: config?.attribution?.answerSourceLabel ?? '正答',
  });
  return `<p class="source-note">${esc(note)}</p>`;
}
