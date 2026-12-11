// Per-qualification wording (session naming, block labels, curriculum + attribution copy).
//
// Every page/layout string that used to assume the MHLW exam shape (第N回 sessions, 午前/午後
// blocks, 出題基準, one authority) goes through this module. Values come from the qualification
// registry JSON (config/qualifications/*.json via publishedQuals()/registry()); the fields below
// are the backend contract (naming / structure / attribution / papers / compactCode) and may be
// absent until the backend track lands — every access is optional and the defaults reproduce the
// current copy for the 11 live qualifications exactly.
//
// The input is typed structurally (anything with an `id`) on purpose: lib/site.ts `Registry` does
// not declare the new fields yet, and this must compile both before and after it does.
import { blockDisplayName, QUAL_PREFIX } from '../lib/ids';

type Str = string | null | undefined;
interface PaperLike { id?: Str; displayName?: Str; label?: Str; order?: number | null }
interface BlockLike { id?: Str; label?: Str }
interface QualShape {
  id: string;
  displayName?: Str;
  authority?: Str;
  naming?: {
    sessionTemplate?: Str; sessionUnit?: Str; blockLabels?: Record<string, Str> | null;
    // proposed additions (not in the contract yet; see GENERALIZE_FE_REPORT.md)
    blockTitles?: Record<string, Str> | null; blockKind?: Str; sessionGroupLabel?: Str; bookletLabel?: Str;
  } | null;
  structure?: { blocks?: BlockLike[] | null; papers?: PaperLike[] | null; curriculumKind?: Str; curriculumLabel?: Str } | null;
  papers?: PaperLike[] | null;
  attribution?: { sourceTemplate?: Str; answerSourceLabel?: Str; licenseNote?: Str } | null;
  license?: Record<string, unknown> | null;
  compactCode?: { prefix?: Str } | null;
}
/** Anything registry-shaped. Kept minimal so Registry (before/after the backend fields) fits. */
export type QualInput = { id: string } | null | undefined;
const shape = (q: QualInput): QualShape | null => (q ? (q as QualShape) : null);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

// ---------- defaults (current behaviour for the 11 live qualifications) ----------
const DEFAULT_SESSION_TEMPLATE = '第{n}回';
const DEFAULT_SESSION_UNIT = '回';
/** default block labels, merged UNDER config naming.blockLabels */
const DEFAULT_BLOCK_LABELS: Record<string, string> = { AM: '午前', PM: '午後' };
const DEFAULT_CURRICULUM_LABEL = '出題基準';
const DEFAULT_SESSION_GROUP_LABEL = '年度別';
const DEFAULT_BOOKLET_LABEL = '冊子';
const DEFAULT_ANSWER_LABEL = '正答';
const DEFAULT_SOURCE_TEMPLATE = '出典: {authority}ウェブサイト';

// ---------- sessions ----------
function templateOf(q: QualInput): string {
  const t = str(shape(q)?.naming?.sessionTemplate);
  return t && t.includes('{n}') ? t : DEFAULT_SESSION_TEMPLATE;
}
/** prefix/suffix around the number when the template is exactly prefix + {n} + suffix. */
export function sessionPartsOf(q: QualInput): { prefix: string; suffix: string } | null {
  const parts = templateOf(q).split('{n}');
  if (parts.length !== 2 || /[{}]/.test(parts[0] + parts[1])) return null;
  return { prefix: parts[0], suffix: parts[1] };
}
/** e.g. 第120回 / 令和7年度 */
export function sessionLabelOf(q: QualInput, n: number | string): string {
  return templateOf(q).split('{n}').join(String(n));
}
/** e.g. 第120〜129回; falls back to 「label(min)〜label(max)」 when the template doesn't decompose. */
export function sessionRangeLabelOf(q: QualInput, min: number | string, max: number | string): string {
  const p = sessionPartsOf(q);
  return p ? `${p.prefix}${min}〜${max}${p.suffix}` : `${sessionLabelOf(q, min)}〜${sessionLabelOf(q, max)}`;
}
/** e.g. 第110・111回; falls back to joining full labels. */
export function sessionListLabelOf(q: QualInput, ns: ReadonlyArray<number | string>): string {
  const p = sessionPartsOf(q);
  return p ? `${p.prefix}${ns.join('・')}${p.suffix}` : ns.map((n) => sessionLabelOf(q, n)).join('・');
}
/** 回 (→ 回分, この回, 回ごと) */
export function sessionUnitOf(q: QualInput): string {
  return str(shape(q)?.naming?.sessionUnit) ?? DEFAULT_SESSION_UNIT;
}
/** Unit shared by all given qualifications (portal totals); default unit when they differ. */
export function commonSessionUnitOf(qs: ReadonlyArray<QualInput>): string {
  const units = new Set(qs.map(sessionUnitOf));
  return units.size === 1 ? [...units][0] : DEFAULT_SESSION_UNIT;
}
/** 「年度別」 — heading for the by-session list. Proposed field naming.sessionGroupLabel. */
export function sessionGroupLabelOf(q: QualInput): string {
  return str(shape(q)?.naming?.sessionGroupLabel) ?? DEFAULT_SESSION_GROUP_LABEL;
}
/** 「冊子」 — what one opens per session in the list. Proposed field naming.bookletLabel. */
export function bookletLabelOf(q: QualInput): string {
  return str(shape(q)?.naming?.bookletLabel) ?? DEFAULT_BOOKLET_LABEL;
}

// ---------- blocks / papers ----------
function papersOf(q: QualInput): PaperLike[] {
  const s = shape(q);
  // both locations are accepted; top-level entries win on id lookups (find() hits them first)
  const top = s?.papers, nested = s?.structure?.papers;
  return [...(Array.isArray(top) ? top : []), ...(Array.isArray(nested) ? nested : [])];
}
/** Label from config only: naming.blockLabels > papers[] (top-level or structure.papers) > structure.blocks. */
function configBlockLabel(q: QualInput, id: string): string | undefined {
  const s = shape(q);
  const named = str(s?.naming?.blockLabels?.[id]);
  if (named) return named;
  const paper = papersOf(q).find((p) => p?.id === id);
  const fromPaper = str(paper?.displayName) ?? str(paper?.label);
  if (fromPaper) return fromPaper;
  const blocks = s?.structure?.blocks;
  return Array.isArray(blocks) ? str(blocks.find((b) => b?.id === id)?.label) : undefined;
}
/** Label used today when no config exists. TRANSITIONAL: the blockDisplayName fallback carries the
 *  pharmacist 必須/理論/実践 special case from lib/ids until backend config provides blockLabels. */
function legacyBlockLabel(q: QualInput, id: string): string {
  return DEFAULT_BLOCK_LABELS[id] ?? (q ? blockDisplayName(q.id, id) : id);
}
/** Block link label: AM→午前, PM→午後, pharmacist hissu→必須, medical A→A. Config wins. */
export function blockLabelOf(q: QualInput, id: string): string {
  return configBlockLabel(q, id) ?? legacyBlockLabel(q, id);
}
/** Run title suffix for one block: 「第115回 午前」 / 「第102回 必須問題」 / 「第120回 Aブロック」.
 *  Priority: naming.blockTitles (proposed) > config label that differs from today's label (as-is)
 *  > today's title rule (TRANSITIONAL: sectioned blocks → 「…問題」, AM/PM → label, else 「…ブロック」). */
export function blockTitleOf(q: QualInput, id: string): string {
  const explicit = str(shape(q)?.naming?.blockTitles?.[id]);
  if (explicit) return explicit;
  const legacy = legacyBlockLabel(q, id);
  const configured = configBlockLabel(q, id);
  if (configured && configured !== legacy) return configured;
  if (DEFAULT_BLOCK_LABELS[id]) return legacy;
  return legacy !== id ? `${legacy}問題` : `${id}ブロック`;
}
/** 「ブロック」 or 「区分」 — heading word for the per-block links. Proposed field naming.blockKind.
 *  TRANSITIONAL default: 区分 when the qualification has named sections (blockDisplayName ≠ id). */
export function blockKindOf(q: QualInput, ids: ReadonlyArray<string>): string {
  const k = str(shape(q)?.naming?.blockKind);
  if (k) return k;
  return q && ids.some((id) => blockDisplayName(q.id, id) !== id) ? '区分' : 'ブロック';
}
/** Block ids in papers[] order when papers carry an order; otherwise unchanged. */
export function blockOrderOf(q: QualInput, ids: ReadonlyArray<string>): string[] {
  const papers = papersOf(q);
  if (!papers.length) return [...ids];
  const rank = (id: string) => {
    const i = papers.findIndex((p) => p?.id === id);
    if (i < 0) return Number.MAX_SAFE_INTEGER;
    const o = papers[i]?.order;
    return typeof o === 'number' ? o : i;
  };
  return ids.map((id, i) => ({ id, i, r: rank(id) })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.id);
}

// ---------- curriculum ----------
/** 出題基準 / 試験科目・出題範囲 … */
export function curriculumLabelOf(q: QualInput): string {
  return str(shape(q)?.structure?.curriculumLabel) ?? DEFAULT_CURRICULUM_LABEL;
}

// ---------- code-search prefixes ----------
/** compactCode.prefix from config, else lib/ids QUAL_PREFIX (read-only). */
export function codePrefixOf(q: QualInput): string {
  return (q && (str(shape(q)?.compactCode?.prefix) ?? QUAL_PREFIX[q.id])) || '';
}
/** Distinct prefixes in the given (published) order. */
export function codePrefixListOf(qs: ReadonlyArray<QualInput>): string[] {
  return [...new Set(qs.map(codePrefixOf).filter(Boolean))];
}

// ---------- attribution / license ----------
const fill = (tpl: string, q: QualInput) => {
  const s = shape(q);
  return tpl.split('{authority}').join(str(s?.authority) ?? '').split('{displayName}').join(str(s?.displayName) ?? '');
};
export function licenseOf(q: QualInput): Record<string, unknown> {
  const l = shape(q)?.license;
  return l && typeof l === 'object' ? l : {};
}
export const termsUrlOf = (q: QualInput) => str(licenseOf(q).terms_url);
export const pdlUrlOf = (q: QualInput) => str(licenseOf(q).pdl_url);
export const termsCoverageOf = (q: QualInput) => str(licenseOf(q).terms_coverage);
export const licenseVerifiedAtOf = (q: QualInput) => str(licenseOf(q).verified_at);
/** Proposed license.terms_title; while absent, a PDL-licensed qualification uses the title of the
 *  terms page verified on 2026-12-10 (the only PDL authority today). */
export function termsTitleOf(q: QualInput): string | undefined {
  return str(licenseOf(q).terms_title) ?? (pdlUrlOf(q) ? '利用規約・リンク・著作権等' : undefined);
}
/** 公共データ利用規約（第1.0版）-style name, version read from license.pdl_url (…_v1.0). */
export function pdlNameOf(q: QualInput, open = '（', close = '）'): string | undefined {
  const u = pdlUrlOf(q);
  if (!u) return undefined;
  const v = /_v(\d+(?:\.\d+)*)\/?$/.exec(u)?.[1];
  return v ? `公共データ利用規約${open}第${v}版${close}` : '公共データ利用規約';
}
/** 正答 / 解答例 … — what the official answer document is called. */
export function answerSourceLabelOf(q: QualInput): string {
  return str(shape(q)?.attribution?.answerSourceLabel) ?? DEFAULT_ANSWER_LABEL;
}
/** 「出典: {authority}ウェブサイト」 */
export function sourceLabelOf(q: QualInput): string {
  return fill(str(shape(q)?.attribution?.sourceTemplate) ?? DEFAULT_SOURCE_TEMPLATE, q);
}
/** License note: attribution.licenseNote, else derived from license.pdl_url presence, else none. */
export function licenseNoteOf(q: QualInput): string | undefined {
  const note = str(shape(q)?.attribution?.licenseNote);
  if (note) return fill(note, q);
  const pdl = pdlNameOf(q, ' ', '');
  return pdl ? `${pdl}に基づき、転記・レイアウト変更等の加工を行っています` : undefined;
}
/** Footer sentence on a qualification page. Reproduces today's MHLW/PDL sentence for the 11. */
export function footerAttributionOf(q: QualInput): string {
  const authority = str(shape(q)?.authority);
  if (!q || !authority) return SITE_ATTRIBUTION;
  const note = licenseNoteOf(q);
  return `問題と${answerSourceLabelOf(q)}は${authority}の公式公表資料から転記し、原本と照合しています。${sourceLabelOf(q)}${note ? `（${note}）` : ''}。`;
}
/** Footer sentence outside a qualification (portal, about, changelog, 404). */
export const SITE_ATTRIBUTION = '問題と正答（公表されている場合）は各試験実施機関の公式公表資料から転記し、原本と照合しています。出典と利用条件は資格ごとに「このサイトについて」に明記しています。';
