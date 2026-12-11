#!/usr/bin/env node
// Motion demo evidence (motion track 2026-12-11): 390px screen recording + mid-animation frame PNGs.
// Usage: node scripts/motion-demo.mjs <base> <outDir> [--qual=medical] [--no-video] [--no-frames]
// Auth: Basic gashin / GASHIN_STAGING_PASS || GASHIN_LOCAL_PASS || local-fixture.
// Outputs (outDir): motion-demo-390.webm, frames/<scene>-<t>ms.png, scenes.json, README.md.
// Frames are deterministic: the animation is triggered, every document animation is paused, then
// scrubbed (currentTime = t) and screenshotted — so each PNG is a true mid-animation state.
// Target runtime < 3 min.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const pos = argv.filter((a) => !a.startsWith('--'));
const opt = (n, d) => (argv.find((a) => a.startsWith(`--${n}=`)) || '').split('=')[1] || d;
const flag = (n) => argv.includes(`--${n}`);
if (pos.length < 2) { console.error('usage: motion-demo.mjs <base> <outDir> [--qual=medical] [--no-video] [--no-frames]'); process.exit(2); }
const base = pos[0].replace(/\/$/, '');
const out = path.resolve(pos[1]);
const QUAL = opt('qual', 'medical');
const framesDir = path.join(out, 'frames');
fs.mkdirSync(framesDir, { recursive: true });
const pass = process.env.GASHIN_STAGING_PASS || process.env.GASHIN_LOCAL_PASS || 'local-fixture';
const httpCredentials = { username: 'gashin', password: pass };
const authHeader = { Authorization: 'Basic ' + Buffer.from(`gashin:${pass}`).toString('base64') };
const VP = { width: 390, height: 844 };
const t0 = Date.now();
const log = (m) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);

// ---------- targets: a block run whose first questions are single-answer (grading via data endpoints) ----------
async function getJson(p) {
  const r = await fetch(base + p, { headers: authHeader });
  if (r.status !== 200) throw new Error(`${p} → HTTP ${r.status}`);
  return r.json();
}
const sessHtml = (await (await fetch(`${base}/${QUAL}/sessions/`, { headers: authHeader })).text()).replace(/&#34;|&quot;/g, '"');
const session = Math.max(...[...sessHtml.matchAll(/"session":(\d+)/g)].map((m) => Number(m[1])));
const Q = (await getJson(`/data/${QUAL}/questions/${session}.json`)).questions;
const G = (await getJson(`/data/${QUAL}/grading/${session}.json`)).questions;
const E = (await getJson(`/data/${QUAL}/explanations/${session}.json`)).explanations || {};
const block = /^[a-z-]+-\d+-([A-Za-z]+)-/.exec(Q[0].id)[1];
const blockQs = Q.filter((q) => q.id.includes(`-${session}-${block}-`));
const radio = (q) => (q.response?.type || 'choice') === 'choice' && !q.response?.selectAll && (q.response?.selectCount ?? 1) === 1
  && G[q.id]?.grading?.type === 'exact_set' && G[q.id].grading.answerLabels?.length === 1;
const blockStartSel = `a[data-start*='"block":"${block}"'][data-start*='"session":${session}']`;
const slug = (qid) => { const m = /^([a-z-]+)-(\d+)-([A-Za-z]+)-(\d{3})$/.exec(qid); return `/${m[1]}/q/${m[2]}-${m[3]}-${m[4]}/`; };
const yomiQ = Q.find((q) => radio(q) && E[q.id]?.yomimono && !q.stimulusId);
log(`targets: session ${session} block ${block} (${blockQs.length} q), 読み物 q ${yomiQ?.id}`);

const browser = await chromium.launch();
const scenes = [];
const files = [];

// ---------- shared page actions ----------
async function choose(page, label) {
  await page.waitForSelector('#runner [data-act="answer"]');
  const opt = page.locator(`#runner .opt[data-label="${label}"]`);
  await opt.scrollIntoViewIfNeeded();
  const b = await opt.boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
}
async function clickSel(page, sel, steps = 10) {
  const el = page.locator(sel).first();
  await el.scrollIntoViewIfNeeded();
  const b = await el.boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps });
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
}
const qidOnPage = (page) => page.evaluate(() => {
  const m = /\/([a-z-]+)\/q\/(\d+)-([A-Za-z]+)-(\d{3})\//.exec(location.pathname);
  return m ? `${m[1]}-${m[2]}-${m[3]}-${m[4]}` : null;
});
/** advance with ▶ until the current question is single-answer radio (max 6 steps) */
async function nextRadio(page, pause = 900) {
  for (let i = 0; i < 6; i++) {
    await clickSel(page, '#runner [data-act="pnav-next"]', 6);
    await page.waitForTimeout(pause);
    const id = await qidOnPage(page);
    if (id && radio(Q.find((x) => x.id === id) || {})) return id;
  }
  return qidOnPage(page);
}
/** pause every running animation (CSS + WAAPI), scrub to each t, screenshot */
async function scrub(page, scene, times, clip) {
  for (const t of times) {
    const n = await page.evaluate((ms) => {
      // time-based only: scroll-driven ones (header sheen, animation-timeline: scroll()) can't take ms
      const as = document.getAnimations().filter((a) => !a.timeline || a.timeline instanceof DocumentTimeline);
      as.forEach((a) => { try { a.pause(); a.currentTime = ms; } catch { /* */ } });
      return as.length;
    }, t);
    const f = `frames/${scene}-${String(t).padStart(3, '0')}ms.png`;
    await page.screenshot({ path: path.join(out, f), clip, animations: 'allow' });
    files.push({ file: f, what: `${scene} @ ${t}ms (${n} animations scrubbed)` });
  }
  await page.evaluate(() => document.getAnimations().forEach((a) => { try { if (a.effect?.getTiming().iterations === Infinity) a.play(); else a.finish(); } catch { /* */ } }));
}
/** freeze animations at the moment they start: run `trigger`, then pause in the same task via rAF */
async function triggerAndFreeze(page, trigger) {
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.__freeze = () => document.getAnimations().forEach((a) => { try { a.pause(); } catch { /* */ } });
  });
  await trigger();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => { /** @type {any} */ (window).__freeze(); r(); })));
}

// =====================================================================================
// 1. VIDEO (playwright recordVideo, 390×844, webm)
// =====================================================================================
if (!flag('no-video')) {
  const vdir = path.join(out, '.video-tmp');
  const ctx = await browser.newContext({ httpCredentials, viewport: VP, recordVideo: { dir: vdir, size: VP } });
  const page = await ctx.newPage();
  const tv = Date.now();
  const mark = (name, note) => { scenes.push({ atSec: +((Date.now() - tv) / 1000).toFixed(1), scene: name, note }); log(`video: ${name}`); };

  mark('portal-entrance', 'portal load: staggered glass rise (m-enter), KUMA idle breath, hero sheen');
  await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1800);

  mark('card-hover-press', 'mouse hover over a qualification tile (lift + tilt ≤2°, specular follows pointer), then press-and-hold (press highlight at press point), release off-card');
  const tile = page.locator('.qual-tiles > a.tile, a.tile').first();
  await tile.scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  const tb = await tile.boundingBox();
  await page.mouse.move(tb.x + 8, tb.y + 8, { steps: 6 });
  await page.mouse.move(tb.x + tb.width - 8, tb.y + tb.height - 8, { steps: 30 });
  await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2, { steps: 15 });
  await page.waitForTimeout(300);
  await page.mouse.down();
  await page.waitForTimeout(450);
  await page.mouse.move(tb.x + tb.width / 2, tb.y - 120, { steps: 6 }); // leave before release → no navigation
  await page.mouse.up();
  await page.waitForTimeout(500);

  mark('portal-scroll', 'scroll: below-the-fold items released by IntersectionObserver (.m-defer → .m-in), header sheen follows scroll');
  for (let i = 0; i < 14; i++) { await page.mouse.wheel(0, 160); await page.waitForTimeout(120); }
  await page.waitForTimeout(500);

  mark('bottom-nav-switch', 'qualification top → bottom-nav セッション → 復習 → ホーム (cross-document view transition, nav pill morph)');
  await page.goto(`${base}/${QUAL}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1300);
  for (const href of [`/${QUAL}/sessions/`, `/${QUAL}/review/`, `/${QUAL}/`]) {
    await clickSel(page, `.bottom-nav a[href="${href}"]`, 8);
    await page.waitForLoadState('domcontentloaded');
    await page.waitForTimeout(1300);
  }

  mark('practice-start', `start 第${session}回 ${block}ブロック from the sessions list`);
  await page.goto(`${base}/${QUAL}/sessions/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(900);
  await clickSel(page, blockStartSel, 10);
  await page.waitForURL(/\/q\//);
  await page.waitForSelector('#runner [data-act="answer"]');
  await page.waitForTimeout(1000);

  let id = await qidOnPage(page);
  if (!radio(Q.find((x) => x.id === id) || {})) id = await nextRadio(page);
  mark('answer-correct', `${id}: pick the official answer → 解答する: option pop + specular sweep, result rise, KUMA settle, explanation rise`);
  await choose(page, G[id].grading.answerLabels[0]);
  await page.waitForTimeout(400);
  await clickSel(page, '#runner [data-act="answer"]', 6);
  await page.waitForTimeout(2200);

  if (await page.locator('#runner details.expl-yomi > summary').count()) {
    mark('disclosure-open', '読み物 summary click: height tween + body fade (native <details>), then close');
    await clickSel(page, '#runner details.expl-yomi > summary', 12);
    await page.waitForTimeout(1300);
    await page.mouse.wheel(0, 260); await page.waitForTimeout(500);
    await clickSel(page, '#runner details.expl-yomi > summary', 8);
    await page.waitForTimeout(900);
  } else mark('disclosure-open', 'SKIPPED: this question has no 読み物');

  mark('question-transition', '▶ next question: body slides in from the right (m-q-fwd), progress bar grows, counter ticks');
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
  await page.waitForTimeout(600);
  id = await nextRadio(page, 1200);

  mark('answer-wrong', `${id}: pick a wrong option → shake on the pick, sweep on the official answer, explanation rise`);
  const right = G[id].grading.answerLabels[0];
  const wrong = Q.find((x) => x.id === id).options.map((o) => o.label).find((l) => l !== right);
  await choose(page, wrong);
  await page.waitForTimeout(400);
  await clickSel(page, '#runner [data-act="answer"]', 6);
  await page.waitForTimeout(2200);

  mark('question-transition-2', '◀ previous question: slides in from the left (m-q-back)');
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
  await page.waitForTimeout(500);
  await clickSel(page, '#runner [data-act="pnav-prev"]', 6);
  await page.waitForTimeout(1500);
  mark('end', '');

  const video = page.video();
  await ctx.close();
  const dest = path.join(out, 'motion-demo-390.webm');
  await video.saveAs(dest);
  await video.delete();
  fs.rmSync(vdir, { recursive: true, force: true });
  files.unshift({ file: 'motion-demo-390.webm', what: `screen recording 390×844, ${scenes.at(-1).atSec}s — see scene index` });
}

// =====================================================================================
// 2. FRAME SEQUENCES (paused + scrubbed animations → exact mid-animation PNGs)
// =====================================================================================
if (!flag('no-frames')) {
  const ctx = await browser.newContext({ httpCredentials, viewport: VP });
  const page = await ctx.newPage();
  const top = { x: 0, y: 0, width: VP.width, height: VP.height };

  log('frames: portal entrance');
  await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => document.getAnimations().forEach((a) => { try { a.pause(); } catch { /* */ } }));
  await page.waitForLoadState('load');
  await page.waitForTimeout(300); // images/fonts in; animations held at 0
  await scrub(page, 'portal-entrance', [0, 80, 160, 240, 320, 480]);

  log('frames: card press highlight');
  await page.waitForTimeout(300);
  const tile = page.locator('.qual-tiles > a.tile, a.tile').first();
  const tb = await tile.boundingBox();
  await page.mouse.move(tb.x + tb.width * 0.3, tb.y + tb.height * 0.5, { steps: 4 });
  await page.waitForTimeout(250);
  const clipT = { x: 0, y: Math.max(0, tb.y - 24), width: VP.width, height: Math.min(VP.height - Math.max(0, tb.y - 24), tb.height + 48) };
  await page.screenshot({ path: path.join(out, 'frames/card-hover.png'), clip: clipT });
  files.push({ file: 'frames/card-hover.png', what: 'tile under a fine pointer: lift + tilt, specular at pointer' });
  await page.mouse.down();
  await page.waitForTimeout(120);
  await page.screenshot({ path: path.join(out, 'frames/card-press.png'), clip: clipT });
  files.push({ file: 'frames/card-press.png', what: 'tile pressed: press scale + glass highlight at the press point' });
  await page.mouse.move(tb.x + tb.width / 2, tb.y - 150); await page.mouse.up();

  log('frames: practice answer correct / wrong, disclosure, transition');
  await page.goto(`${base}/${QUAL}/sessions/`, { waitUntil: 'networkidle' });
  await page.click(blockStartSel);
  await page.waitForURL(/\/q\//);
  await page.waitForSelector('#runner [data-act="answer"]');
  await page.waitForTimeout(800);
  let id = await qidOnPage(page);
  if (!radio(Q.find((x) => x.id === id) || {})) id = await nextRadio(page, 700);

  // correct
  await page.click(`#runner .opt[data-label="${G[id].grading.answerLabels[0]}"]`);
  await triggerAndFreeze(page, async () => {
    await page.click('#runner [data-act="answer"]');
    await page.waitForSelector('#runner .opt.m-fb-pop', { timeout: 5000 });
  });
  const optBox = await page.locator('#runner .opts').boundingBox();
  const clipO = { x: 0, y: Math.max(0, optBox.y - 12), width: VP.width, height: Math.min(VP.height - Math.max(0, optBox.y - 12), optBox.height + 24) };
  await scrub(page, 'answer-correct', [0, 90, 180, 270, 360], clipO);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(out, 'frames/answer-correct-result.png'), fullPage: false });
  files.push({ file: 'frames/answer-correct-result.png', what: 'settled result after a correct answer (viewport)' });

  // disclosure
  const sum = page.locator('#runner details.expl-yomi > summary');
  if (await sum.count()) {
    await page.waitForSelector('#runner .panel-ai');
    await sum.scrollIntoViewIfNeeded();
    await page.evaluate(() => { const d = document.querySelector('#runner details.expl-yomi'); window.scrollBy(0, d.getBoundingClientRect().top - 120); });
    await page.waitForTimeout(400);
    await triggerAndFreeze(page, () => sum.click());
    await scrub(page, 'disclosure-open', [0, 60, 120, 180, 240, 300], top);
    await page.waitForTimeout(300);
  }

  // question transition (▶)
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  await triggerAndFreeze(page, async () => {
    await page.click('#runner [data-act="pnav-next"]');
    await page.waitForFunction(() => !!document.querySelector('#runner > .pr-body')?.getAnimations().some((a) => a.animationName === 'm-q-fwd'), null, { polling: 'raf', timeout: 5000 });
  });
  await scrub(page, 'question-transition', [0, 70, 140, 210, 280], top);
  await page.waitForTimeout(400);
  id = await qidOnPage(page);
  if (!radio(Q.find((x) => x.id === id) || {})) id = await nextRadio(page, 700);

  // wrong
  const right = G[id].grading.answerLabels[0];
  const wrong = Q.find((x) => x.id === id).options.map((o) => o.label).find((l) => l !== right);
  await page.click(`#runner .opt[data-label="${wrong}"]`);
  await triggerAndFreeze(page, async () => {
    await page.click('#runner [data-act="answer"]');
    await page.waitForSelector('#runner .opt.m-fb-shake', { timeout: 5000 });
  });
  const ob2 = await page.locator('#runner .opts').boundingBox();
  const clipW = { x: 0, y: Math.max(0, ob2.y - 12), width: VP.width, height: Math.min(VP.height - Math.max(0, ob2.y - 12), ob2.height + 24) };
  await scrub(page, 'answer-wrong', [0, 70, 140, 210, 280, 400], clipW);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(out, 'frames/answer-wrong-result.png') });
  files.push({ file: 'frames/answer-wrong-result.png', what: 'settled result after a wrong answer (viewport)' });
  await ctx.close();
}

await browser.close();
const runtime = ((Date.now() - t0) / 1000).toFixed(1);
fs.writeFileSync(path.join(out, 'scenes.json'), JSON.stringify({ base, qual: QUAL, session, block, runtimeSec: +runtime, scenes, files }, null, 2));
const md = [
  '# Motion demo evidence (臥薪嘗胆 Reader, motion track 2026-12-11)',
  '',
  `Generated by \`scripts/motion-demo.mjs\` against \`${base}\` on ${new Date().toISOString()} (runtime ${runtime}s).`,
  'Viewport 390×844 (Chromium headless, fine pointer so hover/tilt is visible). Data: ' + `${QUAL} 第${session}回 ${block}ブロック.`,
  '',
  '## Video scene index (motion-demo-390.webm)',
  '',
  scenes.length ? '| t (s) | scene | what to look for |\n|---|---|---|\n' + scenes.filter((s) => s.scene !== 'end').map((s) => `| ${s.atSec} | ${s.scene} | ${s.note} |`).join('\n') : '_video not recorded (--no-video)_',
  '',
  '## Files',
  '',
  '`frames/<scene>-<t>ms.png` are deterministic mid-animation captures: the animation is triggered, every',
  'document animation is paused, then scrubbed to `t` ms and screenshotted. (Hover/press frames are live.)',
  '',
  '| file | content |\n|---|---|\n' + files.map((f) => `| \`${f.file}\` | ${f.what} |`).join('\n'),
  '',
  '`scenes.json` — machine-readable copy of the above.',
  '',
].join('\n');
fs.writeFileSync(path.join(out, 'README.md'), md);
log(`done → ${out} (${files.length} files)`);
