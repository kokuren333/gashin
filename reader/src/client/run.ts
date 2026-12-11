// Practice-set state ("run"). Kept on the device (localStorage), never in the URL (design §1.1).
import { questionPath } from '../lib/ids';
import type { LastResult } from '../lib/types';

export type RunKind = 'session' | 'block' | 'field' | 'random' | 'review' | 'challenge' | 'single';
export type RunMode = 'immediate' | 'mock';
export interface RunResult { answer: string[]; result: LastResult | 'unanswered' }
export interface Run {
  v: 1;
  id: string;
  qual: string;
  kind: RunKind;
  mode: RunMode;
  title: string;
  qids: string[];
  index: number;
  seed?: number;
  challenge?: { setId: string; version: number; title: string; path: string };
  answers: Record<string, string[]>; // mock: tentative answers
  results: Record<string, RunResult>;
  startedAt: string;
  finishedAt?: string;
  submitted?: boolean;
  elapsedMs?: number;
  returnPath: string;
}

const key = (qual: string) => `gashin:${qual}:run`;
const ATTACH = 'gashin:attach';
const REVIEW = 'gashin:review';

export function loadRun(qual: string): Run | null {
  try {
    const r = JSON.parse(localStorage.getItem(key(qual)) || 'null');
    return r && r.v === 1 ? r : null;
  } catch { return null; }
}
export function saveRun(run: Run) {
  if (run.kind === 'single') return;
  localStorage.setItem(key(run.qual), JSON.stringify(run));
}
export function clearRun(qual: string) { localStorage.removeItem(key(qual)); }

export function newRun(p: Omit<Run, 'v' | 'id' | 'index' | 'answers' | 'results' | 'startedAt'>): Run {
  return {
    v: 1, id: Math.random().toString(36).slice(2) + Date.now().toString(36), index: 0, answers: {}, results: {},
    startedAt: new Date().toISOString(), ...p,
  };
}
/** Persist and navigate to the host page of the run (question page, or the challenge page). */
export function launch(run: Run) {
  saveRun(run);
  sessionStorage.setItem(ATTACH, run.id);
  location.href = run.challenge ? run.challenge.path : questionPath(run.qids[run.index]);
}
export function resume(run: Run) { launch(run); }
export function attachedRunId() { return sessionStorage.getItem(ATTACH); }
export function setAttached(id: string) { sessionStorage.setItem(ATTACH, id); }
export function detach() { sessionStorage.removeItem(ATTACH); }

export function openReview(qid: string) {
  sessionStorage.setItem(REVIEW, qid);
  location.href = questionPath(qid);
}
export function takeReviewMarker(qid: string) {
  const v = sessionStorage.getItem(REVIEW);
  if (v === qid) { sessionStorage.removeItem(REVIEW); return true; }
  return false;
}

// ---------- public index (no grading data) ----------
export interface IndexQ { id: string; s: number; b: string; n: number; x: string; f: number; st: number; e: number }
export interface QualIndex { qualificationId: string; sessions: { session: number; questionCount: number; blocks: Record<string, number> }[]; questions: IndexQ[] }
const idxCache = new Map<string, Promise<QualIndex>>();
export function loadIndex(qual: string): Promise<QualIndex> {
  if (!idxCache.has(qual)) idxCache.set(qual, fetch(`/data/${qual}/index.json`).then((r) => { if (!r.ok) throw new Error('index ' + r.status); return r.json(); }));
  return idxCache.get(qual)!;
}

// ---------- seeded draw (mulberry32) ----------
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function seededDraw<T>(items: T[], n: number, seed: number): T[] {
  const rnd = mulberry32(seed);
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, n);
}
export const byOfficialOrder = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
