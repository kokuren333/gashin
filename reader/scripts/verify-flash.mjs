// Flash regression check (FLASH fix 2026-12-10): the qualification top must never paint the
// first-visit hero (「まずは10問から」) for a user who has history, even while IndexedDB is slow.
// usage: node scripts/verify-flash.mjs [baseUrl] [label]   → .cache/flash/<label>/report.json + frames
// Method: every animation frame (rAF ≈ right before each paint) records the visible hero text,
// hero state, review-tile counts and nav badge. IndexedDB open() success is delayed by IDB_DELAY ms
// and the CPU is throttled ×6 during the measured navigation, which widens the old flash window.
// CDP screencast frames of the same navigation are saved next to the report as visual evidence.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const READER = path.resolve(HERE, '..');
const SD = path.resolve(READER, '..', 'site-data');
const B = process.argv[2] || 'http://127.0.0.1:4321';
const LABEL = process.argv[3] || 'run';
const OUT = path.join(READER, '.cache', 'flash', LABEL);
const IDB_DELAY = 1500;
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const urlOf = (qid) => { const m = /^([a-z-]+)-(\d+)-([A-Za-z]+)-(\d{3})$/.exec(qid); return `/${m[1]}/q/${m[2]}-${m[3]}-${m[4]}/`; };

// pick two plain single-answer medical questions (no figure / stimulus / table options)
const man = readJson(path.join(SD, 'publish-manifest.json'));
const Q = {}; const G = {};
for (const s of man.qualifications.medical.sessions.filter((s) => s.status === 'published')) {
  for (const q of readJson(path.join(SD, s.questionsFile)).questions) Q[q.id] = q;
  Object.assign(G, readJson(path.join(SD, s.gradingFile)).questions);
}
const plain = Object.keys(Q).sort().filter((id) => {
  const q = Q[id], g = G[id]?.grading;
  return g && g.type === 'exact_set' && (g.answerLabels || []).length === 1 && q.response?.selectCount === 1 && !q.stimulusId
    && ![...q.content, ...q.options.flatMap((o) => o.blocks)].some((b) => b.type === 'figure' || b.type === 'table');
});
const [qA, qB] = plain;

const FIRST = 'まずは10問から';
const PROBE = `
  window.__flashFrames = [];
  const t0 = performance.now();
  const vis = (el) => !!el && el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
  const txt = (el) => (el ? [...el.childNodes].map((n) => n.nodeType === 3 ? n.textContent : vis(n) ? n.textContent : '').join('').trim() : null);
  function sample() {
    const t = document.querySelector('[data-hero-title]');
    const w = document.querySelector('[data-wrong]');
    const nb = document.querySelector('.bottom-nav [data-nav-badge]');
    const pr = document.querySelector('[data-progress]');
    window.__flashFrames.push({
      t: Math.round(performance.now() - t0),
      state: document.querySelector('[data-hero]')?.dataset.state || null,
      title: t ? (vis(t) ? txt(t) : '(invisible)') : '(not parsed)',
      wrong: w ? (vis(w) ? w.textContent : '(invisible)') : '(not parsed)',
      badge: nb ? (nb.hidden ? '(hidden)' : nb.textContent) : '(not parsed)',
      progress: pr ? !pr.hidden : null,
    });
    if (window.__flashFrames.length < 600) requestAnimationFrame(sample);
  }
  requestAnimationFrame(sample);
`;
const DELAY_IDB = `
  (() => {
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (...a) {
      const req = open.apply(this, a);
      let h = null;
      Object.defineProperty(req, 'onsuccess', { configurable: true, get: () => h, set: (fn) => { h = fn; } });
      req.addEventListener('success', (ev) => setTimeout(() => h && h.call(req, ev), ${IDB_DELAY}));
      return req;
    };
  })();
`;

const browser = await chromium.launch();
const results = [];
const pageErrors = [];

async function answer(p, qid, correct) {
  await p.goto(B + urlOf(qid));
  await p.waitForSelector('[data-act="answer"]');
  const ans = G[qid].grading.answerLabels;
  const label = correct ? ans[0] : Q[qid].options.map((o) => o.label).find((l) => !ans.includes(l));
  await p.locator(`.pr-body .opt[data-label="${label}"]`).first().click();
  await p.click('[data-act="answer"]');
  await p.waitForSelector('.res-status');
  await p.waitForTimeout(200);
}

/** Measure portal → /medical/ with slow IDB + CPU ×6 in a fresh tab of the same context. */
async function measure(ctx, name, expect) {
  const p = await ctx.newPage();
  p.on('pageerror', (e) => pageErrors.push(`${name}: ${e.message}`));
  await p.goto(B + '/');
  await p.addInitScript(PROBE + DELAY_IDB);
  const cdp = await ctx.newCDPSession(p);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
  const frames = [];
  cdp.on('Page.screencastFrame', async (f) => { frames.push(f.data); cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 60, everyNthFrame: 1 });
  await p.click('a[href="/medical/"]');
  await p.waitForURL(B + '/medical/');
  await p.waitForFunction((n) => (window.__flashFrames || []).length >= n, 120, { timeout: 30000 }).catch(() => {});
  await p.waitForTimeout(IDB_DELAY + 800);
  await cdp.send('Page.stopScreencast');
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  const samples = await p.evaluate(() => window.__flashFrames);
  const dir = path.join(OUT, name);
  fs.mkdirSync(dir, { recursive: true });
  frames.forEach((d, i) => fs.writeFileSync(path.join(dir, `frame-${String(i).padStart(3, '0')}.jpg`), Buffer.from(d, 'base64')));
  // collapse consecutive identical samples into a timeline
  const timeline = [];
  for (const s of samples) {
    const key = JSON.stringify({ ...s, t: 0 });
    if (!timeline.length || timeline[timeline.length - 1].key !== key) timeline.push({ key, ...s });
  }
  const sawFirst = samples.some((s) => s.title && s.title.includes(FIRST));
  const finalS = samples[samples.length - 1];
  const wrongValues = [...new Set(samples.map((s) => s.wrong).filter((w) => !/^\(/.test(w)))];
  const firstVisible = samples.find((s) => !/^\(/.test(s.title));
  const r = { name, sawFirstVisitCopy: sawFirst, finalState: finalS?.state, finalTitle: finalS?.title, wrongTileValuesPainted: wrongValues,
    firstVisibleHeroAtMs: firstVisible?.t ?? null, firstVisibleHeroState: firstVisible?.state ?? null,
    samples: samples.length, screencastFrames: frames.length, timeline: timeline.map(({ key, ...s }) => s) };
  r.pass = expect(r);
  results.push(r);
  console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${name}: sawFirstVisitCopy=${sawFirst} final=${r.finalState} firstVisible=${r.firstVisibleHeroState}@${r.firstVisibleHeroAtMs}ms wrongTile=${JSON.stringify(wrongValues)}`);
  await p.close();
  return r;
}

const viewports = [{ width: 390, height: 844 }, { width: 1280, height: 900 }];
for (const vp of viewports) {
  const tag = `${vp.width}`;
  // 1. one wrong answer → review state, wrong tile 1, never the first-visit copy
  {
    const ctx = await browser.newContext({ viewport: vp });
    const p = await ctx.newPage();
    await answer(p, qA, false);
    await measure(ctx, `wrong-${tag}`, (r) => !r.sawFirstVisitCopy && r.finalState === 'review' && r.wrongTileValuesPainted.join() === '1');
    // 2. same history but the mirror removed (history written by an older build) → neutral until IDB
    await p.evaluate(() => localStorage.removeItem('gashin-summary-medical'));
    await measure(ctx, `legacy-no-mirror-${tag}`, (r) => !r.sawFirstVisitCopy && r.finalState === 'review' && r.wrongTileValuesPainted.join() === '1');
    await ctx.close();
  }
  // 3. one correct answer only → today state
  {
    const ctx = await browser.newContext({ viewport: vp });
    const p = await ctx.newPage();
    await answer(p, qB, true);
    await measure(ctx, `correct-${tag}`, (r) => !r.sawFirstVisitCopy && r.finalState === 'today' && r.wrongTileValuesPainted.join() === '0');
    await ctx.close();
  }
  // 4. unfinished run (block started, one answered) → resume
  {
    const ctx = await browser.newContext({ viewport: vp });
    const p = await ctx.newPage();
    await p.goto(B + '/medical/sessions/');
    await p.locator('#s120 .blk-links a', { hasText: 'B' }).first().click();
    await p.waitForSelector('[data-act="answer"]');
    await p.locator('.pr-body .opt, .pr-body tr.opt-tr .opt-tr-label').first().click();
    await p.click('[data-act="answer"]');
    await p.waitForSelector('.res-status');
    await p.waitForTimeout(200);
    await measure(ctx, `run-${tag}`, (r) => !r.sawFirstVisitCopy && r.finalState === 'resume');
    await ctx.close();
  }
  // 5. genuine first visit → first state, shown without waiting for the (delayed) IDB
  {
    const ctx = await browser.newContext({ viewport: vp });
    await measure(ctx, `fresh-${tag}`, (r) => r.finalState === 'first' && r.firstVisibleHeroState === 'first');
    await ctx.close();
  }
}
// 6. sessions page: history-backed progress line never paints 未演習 for a session with answers
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage();
  await answer(p, qA, false);
  const s = /^medical-(\d+)-/.exec(qA)[1];
  const p2 = await ctx.newPage();
  await p2.addInitScript(`window.__prog=[];const s=${s};(function f(){const e=document.querySelector('#s'+s+' [data-prog]');const l=e&&e.closest('.prog-line');window.__prog.push(e?(l.checkVisibility({visibilityProperty:true})?e.textContent:'(invisible)'):'(not parsed)');if(window.__prog.length<400)requestAnimationFrame(f);})();` + DELAY_IDB);
  const cdp = await ctx.newCDPSession(p2);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
  await p2.goto(B + '/medical/sessions/');
  await p2.waitForTimeout(IDB_DELAY + 1500);
  const seq = [...new Set(await p2.evaluate(() => window.__prog))];
  const pass = !seq.includes('未演習') && seq.some((x) => /^解いた 1\//.test(x));
  results.push({ name: 'sessions-progress-390', pass, painted: seq });
  console.log(`${pass ? 'PASS' : 'FAIL'}  sessions-progress-390: ${JSON.stringify(seq)}`);
  await ctx.close();
}
await browser.close();
const report = { base: B, label: LABEL, idbDelayMs: IDB_DELAY, cpuThrottle: 6, questions: { wrong: qA, correct: qB }, pageErrors, results };
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 1));
const failed = results.filter((r) => !r.pass).length;
console.log(`${results.length - failed}/${results.length} passed; pageErrors=${pageErrors.length}; report → ${path.relative(READER, path.join(OUT, 'report.json'))}`);
process.exitCode = failed || pageErrors.length ? 1 : 0;
