// Learning history in IndexedDB — spec §6. One database (= store) per qualification:
//   DB "gashin-history-{qualId}", object store "records", key = questionId, value = record.
// Record shape (frozen): { lastAnswer: string[], lastResult, attempts, correctCount, bookmarked, updatedAt }
// lastResult: "correct" | "incorrect" | "excluded" | "all_correct"; null only for bookmark-only
// records that have never been answered (attempts === 0) — see ledger decision.
import type { LastResult } from '../lib/types';
import { SUMMARY_KEY, SUMMARY_VERSION, type HistSummary } from '../lib/summary';

export const HISTORY_SCHEMA_VERSION = 1;
export const HISTORY_FORMAT = 'gashin-history';

export interface HistRecord {
  lastAnswer: string[];
  lastResult: LastResult | null;
  attempts: number;
  correctCount: number;
  bookmarked: boolean;
  updatedAt: string;
}
export interface HistoryFile {
  format: 'gashin-history';
  schemaVersion: number;
  qualificationId: string;
  exportedAt: string;
  records: Record<string, HistRecord>;
}

const RESULTS = new Set(['correct', 'incorrect', 'excluded', 'all_correct']);

/** ISO-8601 with the local UTC offset, e.g. 2026-12-10T11:58:00+09:00 */
export function nowIso(d = new Date()) {
  const pad = (n: number) => String(Math.abs(Math.trunc(n))).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(off / 60)}:${pad(off % 60)}`;
}

const dbs = new Map<string, Promise<IDBDatabase>>();
function open(qual: string): Promise<IDBDatabase> {
  if (!dbs.has(qual)) {
    dbs.set(qual, new Promise((resolve, reject) => {
      const req = indexedDB.open(`gashin-history-${qual}`, 1);
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains('records')) req.result.createObjectStore('records'); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }));
  }
  return dbs.get(qual)!;
}
function tx<T>(qual: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return open(qual).then((db) => new Promise((resolve, reject) => {
    const t = db.transaction('records', mode);
    const s = t.objectStore('records');
    const r = fn(s);
    let val: T | undefined;
    if (r) r.onsuccess = () => { val = r.result; };
    t.oncomplete = () => resolve(val);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

export async function getRecord(qual: string, qid: string): Promise<HistRecord | undefined> {
  return tx<HistRecord>(qual, 'readonly', (s) => s.get(qid));
}
export async function getAll(qual: string): Promise<Record<string, HistRecord>> {
  const db = await open(qual);
  return new Promise((resolve, reject) => {
    const out: Record<string, HistRecord> = {};
    const t = db.transaction('records', 'readonly');
    const req = t.objectStore('records').openCursor();
    req.onsuccess = () => {
      const c = req.result;
      if (c) { out[String(c.key)] = c.value; c.continue(); }
    };
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
  });
}
function blank(): HistRecord {
  return { lastAnswer: [], lastResult: null, attempts: 0, correctCount: 0, bookmarked: false, updatedAt: nowIso() };
}
export async function recordAnswer(qual: string, qid: string, answer: string[], result: LastResult) {
  const prev = await getRecord(qual, qid);
  const r = prev ? { ...prev } : blank();
  r.lastAnswer = answer.map(String);
  r.lastResult = result;
  r.attempts += 1;
  if (result === 'correct' || result === 'all_correct') r.correctCount += 1;
  r.updatedAt = nowIso();
  await tx(qual, 'readwrite', (s) => s.put(r, qid));
  await bumpSummary(qual, qid, prev, r);
  return r;
}
export async function setBookmark(qual: string, qid: string, on: boolean) {
  const prev = await getRecord(qual, qid);
  const r = prev ? { ...prev } : blank();
  r.bookmarked = on;
  r.updatedAt = nowIso();
  await tx(qual, 'readwrite', (s) => s.put(r, qid));
  await bumpSummary(qual, qid, prev, r);
  return r;
}
export async function clearAll(qual: string) {
  await tx(qual, 'readwrite', (s) => s.clear());
  await refreshSummary(qual);
}
export async function putMany(qual: string, recs: Record<string, HistRecord>, replace: boolean) {
  const db = await open(qual);
  await new Promise<void>((resolve, reject) => {
    const t = db.transaction('records', 'readwrite');
    const s = t.objectStore('records');
    if (replace) s.clear();
    for (const [k, v] of Object.entries(recs)) s.put(v, k);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
  await refreshSummary(qual);
}

export async function exportFile(qual: string): Promise<HistoryFile> {
  return { format: HISTORY_FORMAT, schemaVersion: HISTORY_SCHEMA_VERSION, qualificationId: qual, exportedAt: nowIso(), records: await getAll(qual) };
}

/** Validate + migrate an import file. Returns records or throws Error with a specific message. */
export function validateImport(qual: string, data: unknown): Record<string, HistRecord> {
  const errs: string[] = [];
  if (!data || typeof data !== 'object') throw new Error('JSON のオブジェクトではありません。');
  const d = data as Record<string, unknown>;
  if (d.format !== HISTORY_FORMAT) throw new Error(`format が "${HISTORY_FORMAT}" ではありません（値: ${JSON.stringify(d.format)}）。`);
  if (typeof d.schemaVersion !== 'number') throw new Error('schemaVersion がありません。');
  if (d.schemaVersion > HISTORY_SCHEMA_VERSION) throw new Error(`このファイルの形式（v${d.schemaVersion}）はこのサイトの対応版（v${HISTORY_SCHEMA_VERSION}）より新しいため読み込めません。`);
  if (d.qualificationId !== qual) throw new Error(`別の資格の履歴です（ファイル: ${String(d.qualificationId)}、この画面: ${qual}）。`);
  if (!d.records || typeof d.records !== 'object' || Array.isArray(d.records)) throw new Error('records がオブジェクトではありません。');
  const out: Record<string, HistRecord> = {};
  const idRe = new RegExp(`^${qual}-[0-9]+-[A-Za-z]+-[0-9]{3}$`);
  for (const [id, raw] of Object.entries(d.records as Record<string, unknown>)) {
    if (!idRe.test(id)) { errs.push(`${id}: 問題IDの形式が不正`); continue; }
    const r = raw as Record<string, unknown>;
    if (!r || typeof r !== 'object') { errs.push(`${id}: レコードがオブジェクトではない`); continue; }
    if (typeof r.updatedAt !== 'string' || isNaN(Date.parse(r.updatedAt))) { errs.push(`${id}: updatedAt が不正`); continue; }
    const attempts = typeof r.attempts === 'number' ? r.attempts : 0;
    if (!(r.lastResult === null && attempts === 0) && !RESULTS.has(String(r.lastResult))) { errs.push(`${id}: lastResult が不正（${JSON.stringify(r.lastResult)}）`); continue; }
    out[id] = {
      lastAnswer: Array.isArray(r.lastAnswer) ? r.lastAnswer.map(String) : [],
      lastResult: (r.lastResult ?? null) as LastResult | null,
      attempts,
      correctCount: typeof r.correctCount === 'number' ? r.correctCount : 0,
      bookmarked: r.bookmarked === true,
      updatedAt: r.updatedAt,
    };
  }
  if (errs.length) throw new Error(`${errs.length}件のレコードが不正です:\n` + errs.slice(0, 10).join('\n') + (errs.length > 10 ? `\n…ほか${errs.length - 10}件` : ''));
  return out;
}

/** merge: newer updatedAt wins per record */
export async function mergeImport(qual: string, incoming: Record<string, HistRecord>) {
  const cur = await getAll(qual);
  const merged: Record<string, HistRecord> = {};
  let taken = 0;
  for (const [id, r] of Object.entries(incoming)) {
    const c = cur[id];
    if (!c || Date.parse(r.updatedAt) > Date.parse(c.updatedAt)) { merged[id] = r; taken++; }
  }
  await putMany(qual, merged, false);
  return { taken, total: Object.keys(incoming).length };
}

// ---------- synchronous summary mirror (FLASH fix 2026-12-10) ----------
// IndexedDB is async, so pages that render history-dependent UI (qualification top hero,
// review counts, nav badge, per-session progress) would paint the "no history" state first.
// A small derived summary is mirrored into localStorage (key gashin-summary-{qual}) after
// every mutation, and re-written from the real records whenever a page reads them
// (self-healing), so inline scripts can paint the right state before first paint.
// The mirror is a cache only; IndexedDB stays the source of truth.
const isOk = (r: HistRecord) => r.lastResult === 'correct' || r.lastResult === 'all_correct';
export function summarize(recs: Record<string, HistRecord>): HistSummary {
  const sum: HistSummary = { v: SUMMARY_VERSION, attempted: 0, solved: 0, ok: 0, ng: 0, wrong: 0, bm: 0, by: {}, updatedAt: nowIso() };
  for (const [id, r] of Object.entries(recs)) {
    if (!r) continue;
    if (r.attempts > 0) sum.attempted++;
    if (r.bookmarked) sum.bm++;
    const ok = isOk(r), ng = r.lastResult === 'incorrect';
    if (!ok && !ng) continue;
    sum.solved++;
    if (ok) sum.ok++; else { sum.ng++; sum.wrong++; }
    const m = /-([0-9]+)-[A-Za-z]+-[0-9]{3}$/.exec(id);
    if (m) {
      const b = (sum.by[m[1]] ||= [0, 0, 0]);
      b[0]++;
      if (ok) b[1]++; else b[2]++;
    }
  }
  return sum;
}
function readSummary(qual: string): HistSummary | null {
  try {
    const s = JSON.parse(localStorage.getItem(SUMMARY_KEY(qual)) || 'null');
    return s && s.v === SUMMARY_VERSION && s.by ? s : null;
  } catch { return null; }
}
/** O(1) update after a single-record mutation (mock submit records hundreds in a row);
 *  falls back to a full recount when there is no mirror yet. */
async function bumpSummary(qual: string, qid: string, prev: HistRecord | undefined, next: HistRecord) {
  const sum = readSummary(qual);
  if (!sum) return refreshSummary(qual);
  const sess = /-([0-9]+)-[A-Za-z]+-[0-9]{3}$/.exec(qid)?.[1];
  const apply = (r: HistRecord | undefined, k: 1 | -1) => {
    if (!r) return;
    if (r.attempts > 0) sum.attempted += k;
    if (r.bookmarked) sum.bm += k;
    const ok = isOk(r), ng = r.lastResult === 'incorrect';
    if (!ok && !ng) return;
    sum.solved += k;
    if (ok) sum.ok += k; else { sum.ng += k; sum.wrong += k; }
    if (sess) {
      const b = (sum.by[sess] ||= [0, 0, 0]);
      b[0] += k;
      if (ok) b[1] += k; else b[2] += k;
    }
  };
  apply(prev, -1);
  apply(next, 1);
  if ([sum.attempted, sum.bm, sum.solved, sum.ok, sum.ng].some((n) => n < 0)) return refreshSummary(qual);
  sum.updatedAt = nowIso();
  try { localStorage.setItem(SUMMARY_KEY(qual), JSON.stringify(sum)); } catch { /* */ }
}
export function writeSummary(qual: string, recs: Record<string, HistRecord>) {
  const sum = summarize(recs);
  try { localStorage.setItem(SUMMARY_KEY(qual), JSON.stringify(sum)); } catch { /* storage full / unavailable */ }
  return sum;
}
export async function refreshSummary(qual: string) {
  try { writeSummary(qual, await getAll(qual)); }
  catch { try { localStorage.removeItem(SUMMARY_KEY(qual)); } catch { /* */ } }
}
/** Mark that history-dependent numbers on this page are final (un-hides [data-hist-num]). */
export function markHistReady() { document.documentElement.dataset.hist = 'ready'; }
