import { challengeEnabled, type Env } from './env';
import { all, first, publicSession, revision, rights, type SessionRow } from './index-db';
import { bundle } from './cache';
import type { PublicQuestion, Stimulus, QualificationConfig } from './types';

export interface Registry extends QualificationConfig {
  id: string; displayName: string; authority: string; urlSlug: string; publicationStatus: string;
  sessions: number[]; plannedSessions?: number[];
  curriculum: null | { file: string; assignmentsFile?: string; versionLabel: string; partial?: boolean };
  license: Record<string, unknown>; deploymentMode: string;
}
export interface ManifestSession {
  session: number; status: 'published' | 'withheld'; questionsFile?: string; gradingFile?: string; stimuliFile?: string;
  questionCount?: number; publishedQuestionCount?: number; excludedQuestionIds?: string[]; explanationIds?: string[]; reason?: string;
  gradingExcludedCount?: number; revision?: number;
}

const available = `${rights} AND EXISTS (SELECT 1 FROM sessions s WHERE s.qual = q.id AND s.status = 'published')`;
const decodeRegistry = (row: { registry_json: string }) => JSON.parse(row.registry_json) as Registry;

export async function publishedQuals(env?: Env): Promise<Registry[]> {
  return (await all<{ registry_json: string }>(env, `SELECT registry_json FROM qualifications q
    WHERE ${available} ORDER BY sort_order, id`)).map(decodeRegistry);
}
export async function registry(env: Env | undefined, qual: string): Promise<Registry | null> {
  const row = await first<{ registry_json: string }>(env, `SELECT registry_json FROM qualifications q WHERE id = ? AND ${available}`, qual);
  return row ? decodeRegistry(row) : null;
}
export async function publishedSessions(env: Env | undefined, qual: string): Promise<ManifestSession[]> {
  const rows = await all<SessionRow>(env, `SELECT s.* FROM sessions s JOIN qualifications q ON q.id = s.qual
    WHERE s.qual = ? AND s.status = 'published' AND ${rights} ORDER BY s.session DESC`, qual);
  return rows.map((s) => ({
    session: s.session, status: s.status, questionCount: s.question_count,
    publishedQuestionCount: s.published_count, gradingExcludedCount: s.grading_excluded_count,
    excludedQuestionIds: JSON.parse(s.excluded_question_ids_json), revision: s.revision,
  }));
}
export async function manifest(env?: Env) {
  const [quals, state] = await Promise.all([
    publishedQuals(env), first<{ updated_at: string }>(env, "SELECT updated_at FROM revisions WHERE scope = '*'"),
  ]);
  const entries = await Promise.all(quals.map(async ({ id }) => [id, { sessions: await publishedSessions(env, id) }] as const));
  return { qualifications: Object.fromEntries(entries), generatedAt: state?.updated_at ?? '', provisional: false };
}
export async function missingSessions(env: Env | undefined, qual: string) {
  const [reg, sessions] = await Promise.all([registry(env, qual), publishedSessions(env, qual)]);
  const published = new Set(sessions.map((s) => s.session));
  return (reg?.plannedSessions ?? []).filter((s) => !published.has(s));
}
export interface QualificationIndex {
  qualificationId: string;
  sessions: { session: number; questionCount: number; blocks: Record<string, number> }[];
  questions: { id: string; s: number; b: string; n: number; x: string; f: number; st: number; e: number }[];
}
export async function loadQualificationIndex(env: Env | undefined, qual: string) {
  const state = await first<{ revision: number }>(env, `SELECT r.revision FROM qualifications q
    JOIN revisions r ON q.id = r.scope WHERE q.id = ? AND ${available}`, qual);
  if (!state) return null;
  const index = await bundle<QualificationIndex>(env, `content/${qual}/index.json`, state.revision);
  return index ? { index, revision: state.revision } : null;
}
export async function sessionQuestions(env: Env | undefined, qual: string, session: number): Promise<PublicQuestion[]> {
  const row = await publicSession(env, qual, session);
  if (!row) return [];
  const data = await bundle<{ questions: PublicQuestion[] }>(env, `content/${qual}/questions/${session}.json`, row.revision);
  return data?.questions ?? [];
}
export async function sessionStimuli(env: Env | undefined, qual: string, session: number): Promise<Record<string, Stimulus>> {
  const row = await publicSession(env, qual, session);
  if (!row) return {};
  const data = await bundle<{ stimuli: Record<string, Stimulus> }>(env, `content/${qual}/stimuli/${session}.json`, row.revision);
  return data?.stimuli ?? {};
}
export async function hasExplanation(env: Env | undefined, qual: string, qid: string) {
  return !!(await first<{ has_explanation: number }>(env, `SELECT p.has_explanation FROM questions p
    JOIN qualifications q ON q.id = p.qual JOIN sessions s ON s.qual = p.qual AND s.session = p.session
    WHERE p.qid = ? AND p.qual = ? AND p.publication_status = 'published' AND s.status = 'published' AND ${rights}`, qid, qual))?.has_explanation;
}
export async function gradingExcludedCount(env: Env | undefined, qual: string) {
  return (await publishedSessions(env, qual)).reduce((n, s) => n + (s.gradingExcludedCount ?? 0), 0);
}
export async function publishedCount(env: Env | undefined, qual: string) {
  return (await publishedSessions(env, qual)).reduce((n, s) => n + (s.publishedQuestionCount ?? 0), 0);
}
export interface CurrNode { id: string; code?: string; name: string; level: string; children?: CurrNode[]; levelMark?: string; areaId?: string }
export interface CurrArea { id: string; code?: string; name: string; kind: string }
interface CurrTree { roots: CurrNode[]; areas?: CurrArea[]; note?: string; partial?: boolean; versionLabel: string; sourceDocument: Record<string, string> }
export async function curriculum(env: Env | undefined, qual: string) {
  const reg = await registry(env, qual);
  if (!reg?.curriculum) return null;
  const rev = await revision(env, qual);
  const [tree, data] = await Promise.all([
    bundle<CurrTree>(env, `curricula/${qual}.json`, rev),
    bundle<{ assignments: Record<string, string> }>(env, `curricula/${qual}-assignments.json`, rev),
  ]);
  return tree && data ? { tree, assignments: data.assignments } : null;
}
export interface Challenge { setId: string; version: number; title: string; qualificationId: string; questionIds: string[]; createdAt: string }
export async function challenges(env?: Env): Promise<Challenge[]> {
  // staging-only gate (Ren 2026-12-11): production gets no challenge section and
  // challenge URLs resolve to no set -> 404. Preset data is not deleted.
  if (!challengeEnabled(env)) return [];
  const [items, quals] = await Promise.all([
    revision(env).then((rev) => bundle<Challenge[]>(env, 'meta/challenges.json', rev)),
    publishedQuals(env),
  ]);
  const allowed = new Set(quals.map(({ id }) => id));
  return (items ?? []).filter((item) => allowed.has(item.qualificationId));
}
export interface CoverageQual { id: string; name: string; target: number[]; golden: number[]; published: number[] }
export async function coverage(env?: Env) {
  const state = await first<{ revision: number; updated_at: string }>(env, "SELECT revision, updated_at FROM revisions WHERE scope = '*'");
  const data = await bundle<{ generatedAt?: string; qualifications: CoverageQual[] }>(env, 'meta/coverage.json', state?.revision ?? 0);
  return { generatedAt: data?.generatedAt ?? state?.updated_at ?? '', qualifications: data?.qualifications ?? [] };
}

// ---------- [FE] additions required by the SSR pages (frontend track, append-only) ----------
export interface SessionBlocks { session: number; count: number; blocks: { block: string; first: number }[] }
/** Per published session (newest first): question count and the first question number of each
 *  block, blocks in official order. One indexed D1 query instead of parsing every ~0.9 MB
 *  session bundle (list pages: /{qual}/sessions/, qualification top's no-JS random link). */
export async function sessionBlocks(env: Env | undefined, qual: string): Promise<SessionBlocks[]> {
  const [rows, sessions] = await Promise.all([
    all<{ session: number; block: string; first: number; n: number }>(env, `SELECT p.session, p.block, MIN(p.number) AS first, COUNT(*) AS n
      FROM questions p WHERE p.qual = ? AND p.publication_status = 'published' GROUP BY p.session, p.block`, qual),
    publishedSessions(env, qual),
  ]);
  return sessions.map((s) => {
    const bl = rows.filter((r) => r.session === s.session).sort((a, b) => a.first - b.first || a.block.localeCompare(b.block));
    return { session: s.session, count: bl.reduce((t, r) => t + r.n, 0), blocks: bl.map((r) => ({ block: r.block, first: r.first })) };
  });
}

/** Ids of published questions that have an explanation, from the published index bundle
 *  (content/{qual}/index.json rows carry `e` = hasExplanation). Empty set when the index is
 *  unavailable, so coverage displays degrade to question counts only. */
export async function explanationIdSet(env: Env | undefined, qual: string): Promise<Set<string>> {
  const data = await loadQualificationIndex(env, qual);
  return new Set((data?.index.questions ?? []).filter((q) => q.e).map((q) => q.id));
}
/** How many of `ids` have a published explanation (see explanationIdSet). */
export function countExplained(ids: Iterable<string>, explained: ReadonlySet<string>): number {
  let n = 0;
  for (const id of ids) if (explained.has(id)) n++;
  return n;
}

/** Published questions that have an explanation, per qualification (portal 資格を選ぶ).
 *  ONE grouped COUNT over D1 questions (indexed by questions_session (qual, session)), with the same
 *  publication / session / rights gate as hasExplanation — no index bundles are loaded.
 *  Quals with zero explained questions are absent from the map (callers default to 0). */
export async function explanationCounts(env: Env | undefined): Promise<Map<string, number>> {
  const rows = await all<{ qual: string; n: number }>(env, `SELECT p.qual AS qual, COUNT(*) AS n FROM questions p
    JOIN qualifications q ON q.id = p.qual JOIN sessions s ON s.qual = p.qual AND s.session = p.session
    WHERE p.has_explanation <> 0 AND p.publication_status = 'published' AND s.status = 'published' AND ${rights}
    GROUP BY p.qual`);
  return new Map(rows.map((r) => [r.qual, Number(r.n) || 0]));
}
