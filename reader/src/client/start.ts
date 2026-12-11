// Start buttons on list pages. Each start element is a normal link to the first question
// (works without JS: single-question mode). With JS, it builds a run and launches it.
import { newRun, launch, loadIndex, seededDraw, byOfficialOrder, type RunKind, type RunMode } from './run';

export interface StartSpec {
  qual: string; kind: RunKind; mode?: RunMode; title: string;
  session?: number; block?: string; qids?: string[]; limit?: number; count?: number;
}

export async function startFromSpec(spec: StartSpec) {
  let qids: string[] = [];
  let seed: number | undefined;
  if (spec.qids) qids = spec.qids.slice();
  else {
    const idx = await loadIndex(spec.qual);
    let pool = idx.questions;
    if (spec.session) pool = pool.filter((q) => q.s === spec.session);
    if (spec.block) pool = pool.filter((q) => q.b === spec.block);
    qids = pool.map((q) => q.id);
    if (spec.kind === 'random') {
      seed = (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0;
      qids = seededDraw(qids, spec.count || 10, seed).sort(byOfficialOrder);
    }
  }
  if (spec.kind !== 'random') qids.sort(byOfficialOrder);
  if (spec.limit && spec.limit > 0) qids = qids.slice(0, spec.limit);
  if (!qids.length) return;
  launch(newRun({ qual: spec.qual, kind: spec.kind, mode: spec.mode || 'immediate', title: spec.title, qids, seed, returnPath: location.pathname }));
}

export function wireStarts(root: ParentNode = document) {
  root.querySelectorAll<HTMLElement>('[data-start]').forEach((el) => {
    if (el.dataset.wired) return;
    el.dataset.wired = '1';
    el.addEventListener('click', (e) => {
      // a page may retarget the element (e.g. the home hero) by removing data-start
      if (!el.dataset.start) return;
      e.preventDefault();
      const spec = JSON.parse(el.dataset.start!) as StartSpec;
      const lim = el.closest('[data-limit-scope]')?.querySelector<HTMLInputElement>('input[name="limit"]:checked');
      if (lim && spec.kind === 'field') spec.limit = Number(lim.value) || 0;
      const mode = document.querySelector<HTMLInputElement>('[data-mode-scope] input[name="mode"]:checked');
      if (mode && !spec.mode) spec.mode = mode.value === 'mock' ? 'mock' : 'immediate';
      void startFromSpec(spec);
    });
  });
}
