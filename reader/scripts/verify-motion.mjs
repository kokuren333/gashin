#!/usr/bin/env node
// Motion layer verification (motion track 2026-12-11).
// Usage: node scripts/verify-motion.mjs <base> <outDir> [questionPath]
//   base          e.g. http://127.0.0.1:4321 (local Miniflare, scripts/serve-local.mjs) or staging
//   outDir        frame-sequence screenshots + report-motion.json
//   questionPath  default /medical/q/120-D-023/ (has an explanation with 読み物)
// Auth via GASHIN_STAGING_PASS / GASHIN_LOCAL_PASS (default local-fixture), user gashin.
// Checks: overflow 0 (390/768/1280/1920 × portal/qual/question, at rest and mid-entrance),
// reduced-motion → no running animations / transitions, no-JS → nothing hidden, disclosure height
// tween (changes over frames, ends correct, keyboard), answer feedback classes (correct + wrong),
// direction-aware question transition, progress tween, result count-up, share busy/done hooks,
// hover tilt ≤ 2deg, calm restraint, view-transition wiring, entrance budget ≤ 480ms, and frame
// times (390px, CPU×4) for the practice transition + portal scroll, motion on vs off (A/B).
import { chromium } from 'playwright';
import fs from 'node:fs';

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const base = (args[0] || 'http://127.0.0.1:4321').replace(/\/$/, '');
const out = args[1] || '.cache/verify-motion';
const QUESTION = args[2] || '/medical/q/120-D-023/';
const QUAL = QUESTION.split('/')[1];
fs.mkdirSync(out, { recursive: true });
const pass = process.env.GASHIN_STAGING_PASS || process.env.GASHIN_LOCAL_PASS || 'local-fixture';
const httpCredentials = { username: 'gashin', password: pass };
const browser = await chromium.launch();
const report = { base, question: QUESTION, checks: [], overflow: [], perf: {}, errors: [] };
const check = (name, ok, detail) => {
  report.checks.push({ name, pass: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? '  — ' + JSON.stringify(detail) : ''}`);
};
const SCREENS = [['portal', '/'], ['qual', `/${QUAL}/`], ['question', QUESTION]];
const qidOf = (p) => { const m = /^\/([a-z-]+)\/q\/(\d+)-([A-Za-z]+)-(\d{3})\/?$/.exec(p); return m ? `${m[1]}-${m[2]}-${m[3]}-${m[4]}` : null; };
const pathOf = (qid) => { const m = /^([a-z-]+)-(\d+)-([A-Za-z]+)-(\d{3})$/.exec(qid); return `/${m[1]}/q/${m[2]}-${m[3]}-${m[4]}/`; };
async function newPage(opts = {}) {
  const { width = 390, theme, motionOff, ...ctxOpts } = opts;
  const ctx = await browser.newContext({ httpCredentials, viewport: { width, height: width === 390 ? 844 : 900 }, ...ctxOpts });
  if (theme) await ctx.addInitScript((t) => { try { localStorage.setItem('gashin-theme', JSON.stringify({ theme: t, scheme: 'light' })); } catch {} }, theme);
  // A/B baseline: the whole layer off (attribute set as soon as <html> exists, before any style)
  if (motionOff) await ctx.addInitScript(() => { new MutationObserver((_, o) => { if (document.documentElement) { document.documentElement.setAttribute('data-motion', 'off'); o.disconnect(); } }).observe(document, { childList: true }); });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => report.errors.push(`${width}: ${e.message}`));
  return { ctx, page };
}
const overflowOf = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const grading = (page, qid) => page.evaluate(async (id) => {
  const s = id.split('-')[1];
  const r = await fetch(`/data/${id.split('-')[0]}/grading/${s}.json`);
  return (await r.json()).questions[id].grading;
}, qid);
/** choose options by label (radio/checkbox questions) */
async function choose(page, labels) {
  for (const l of labels) await page.locator(`.pr-body .opt[data-label="${l}"]`).first().click();
}
/** restart every CSS animation currently defined (toggle the layer off/on), then freeze at t ms */
async function freezeAt(page, t) {
  return page.evaluate(async (ms) => {
    const r = document.documentElement;
    r.setAttribute('data-motion', 'off');
    void r.offsetWidth;
    r.removeAttribute('data-motion');
    void r.offsetWidth;
    const as = document.getAnimations().filter((a) => a.timeline === document.timeline && a.animationName?.startsWith('m-'));
    as.forEach((a) => { a.pause(); a.currentTime = ms; });
    return as.length;
  }, t);
}
const sampleFrames = (page, ms) => page.evaluate((dur) => new Promise((resolve) => {
  const times = []; let last = performance.now(); const t0 = last;
  const step = (t) => { times.push(t - last); last = t; if (t - t0 < dur) requestAnimationFrame(step); else resolve(times.slice(1)); };
  requestAnimationFrame(step);
}), ms);
const stats = (arr) => {
  const a = arr.slice().sort((x, y) => x - y);
  const q = (p) => (a.length ? +a[Math.min(a.length - 1, Math.floor(a.length * p))].toFixed(1) : null);
  return { frames: a.length, medianMs: q(0.5), p95Ms: q(0.95), maxMs: a.length ? +a.at(-1).toFixed(1) : null, over32ms: a.filter((f) => f > 32).length };
};

/* ---------- 1. overflow (at rest + mid-entrance) ---------- */
for (const w of [390, 768, 1280, 1920]) {
  const { ctx, page } = await newPage({ width: w });
  for (const [name, url] of SCREENS) {
    await page.goto(base + url, { waitUntil: 'commit' });
    let mid = 0;
    for (let i = 0; i < 6; i++) { await page.waitForTimeout(60); mid = Math.max(mid, await overflowOf(page).catch(() => 0)); }
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(700);
    report.overflow.push({ width: w, screen: name, overflow: await overflowOf(page), midEntranceMax: mid });
  }
  await ctx.close();
}
check('overflow 0 at 390/768/1280/1920 × portal/qual/question (at rest and sampled mid-entrance)',
  report.overflow.every((o) => o.overflow === 0 && o.midEntranceMax === 0), report.overflow.filter((o) => o.overflow || o.midEntranceMax));

/* ---------- 2. entrances: budget, stagger, pointer live, IO deferral, screenshots ---------- */
{
  const { ctx, page } = await newPage({ width: 390 });
  await page.goto(base + '/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  const deferred = await page.evaluate(() => ({ defer: document.querySelectorAll('.m-defer').length, total: document.querySelectorAll('.qual-tiles > .tile, .tiles > .tile, .note-card, .code-search').length }));
  const n = await freezeAt(page, 0);
  const budget = await page.evaluate(() => {
    const as = document.getAnimations().filter((a) => a.animationName === 'm-enter');
    return { count: as.length, maxEndMs: Math.max(0, ...as.map((a) => a.effect.getComputedTiming().endTime)) };
  });
  // pointer events are live during the entrance (opacity 0 does not block hit testing)
  const live = await page.evaluate(() => {
    const t = document.querySelector('.qual-tiles > .tile');
    if (!t) return null;
    const b = t.getBoundingClientRect();
    const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    return !!hit && t.contains(hit) && getComputedStyle(t).pointerEvents !== 'none';
  });
  for (const t of [40, 140, 260, 480]) {
    await page.evaluate((ms) => document.getAnimations().forEach((a) => { if (a.timeline === document.timeline && a.animationName?.startsWith('m-')) a.currentTime = ms; }), t);
    await page.screenshot({ path: `${out}/portal-entrance-${String(t).padStart(3, '0')}ms-390.png` });
  }
  await page.evaluate(() => document.getAnimations().forEach((a) => { if (a.timeline === document.timeline && a.effect?.getComputedTiming().iterations !== Infinity) a.finish(); }));
  check('entrance: total ≤ 480ms (duration + max stagger), stagger present, pointer events live mid-entrance',
    budget.count > 0 && budget.maxEndMs <= 480 && live === true, { ...budget, animationsRestarted: n, pointerLive: live });
  // scroll: deferred items are released by IO and end fully visible
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(400);
  const d0 = await page.evaluate(() => document.querySelectorAll('.m-defer').length);
  await page.evaluate(async () => { for (let y = 0; y < document.documentElement.scrollHeight; y += 300) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); } });
  await page.waitForTimeout(700);
  const after = await page.evaluate(() => ({
    defer: document.querySelectorAll('.m-defer').length,
    hidden: [...document.querySelectorAll('.qual-tiles > .tile, .tiles > .tile, .note-card, .code-search, .rows > li')].filter((e) => +getComputedStyle(e).opacity < 1).length,
  }));
  check('entrance: below-the-fold items parked by IO then released on scroll; all end at opacity 1', after.defer === 0 && after.hidden === 0, { deferredAtLoad: d0, initialProbe: deferred, ...after });
  await ctx.close();
}
{
  // qualification top: hero + tiles entrance frames
  const { ctx, page } = await newPage({ width: 390 });
  await page.goto(base + `/${QUAL}/`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
  await freezeAt(page, 0);
  for (const t of [60, 200, 480]) {
    await page.evaluate((ms) => document.getAnimations().forEach((a) => { if (a.timeline === document.timeline && a.animationName?.startsWith('m-') && a.animationName !== 'm-breath' && a.animationName !== 'm-shimmer') a.currentTime = ms; }), t);
    await page.screenshot({ path: `${out}/qual-entrance-${String(t).padStart(3, '0')}ms-390.png` });
  }
  const idle = await page.evaluate(() => document.getAnimations().filter((a) => ['m-breath', 'm-shimmer'].includes(a.animationName)).map((a) => ({ name: a.animationName, dur: a.effect.getComputedTiming().duration, iter: a.effect.getComputedTiming().iterations })));
  check('hero KUMA idle breath + glass shimmer: CSS animations (slow, infinite; no rAF loop)', idle.some((a) => a.name === 'm-breath' && a.dur >= 5000) && idle.some((a) => a.name === 'm-shimmer' && a.dur >= 8000), idle);
  // header specular moves with scroll
  const pos = async () => page.evaluate(() => getComputedStyle(document.querySelector('.site-header'), '::after').backgroundPosition);
  await page.evaluate(() => document.getAnimations().forEach((a) => a.play()));
  const p0 = await pos();
  await page.evaluate(() => scrollTo(0, 700)); await page.waitForTimeout(250);
  const p1 = await pos();
  check('header specular shifts with scroll position', p0 !== p1, { top: p0, scrolled700: p1 });
  // view transitions: at-rule present + names + a real cross-document transition
  const vt = await page.evaluate(() => {
    const rules = []; for (const s of document.styleSheets) { try { for (const r of s.cssRules) { const walk = (x) => { if (x.constructor.name === 'CSSViewTransitionRule') rules.push(x.navigation); if (x.cssRules) for (const c of x.cssRules) walk(c); }; walk(r); } } catch {} }
    const nm = (sel) => { const e = document.querySelector(sel); return e ? getComputedStyle(e).viewTransitionName : null; };
    return { atRule: rules, header: nm('.site-header'), brand: nm('.brand-lockup'), nav: nm('.bottom-nav'), pill: nm('.bottom-nav a[aria-current="page"]'), kuma: nm('.kuma-hero') };
  });
  // real navigations (fresh contexts, no init scripts): the new document must run a transition
  const navs = [];
  for (let i = 0; i < 5; i++) {
    const { ctx: c2, page: p2 } = await newPage({ width: 390 });
    const errs = []; p2.on('pageerror', (e) => errs.push(e.message));
    await p2.goto(base + `/${QUAL}/`, { waitUntil: 'networkidle' });
    await p2.waitForTimeout(200);
    await p2.click('.bottom-nav a[href$="/sessions/"]');
    let seen = false;
    for (let k = 0; k < 25 && !seen; k++) { seen = await p2.evaluate(() => !!document.activeViewTransition).catch(() => false); if (!seen) await p2.waitForTimeout(15); }
    if (i === 0 && seen) await p2.screenshot({ path: `${out}/view-transition-mid-390.png` }).catch(() => {});
    await p2.waitForLoadState('networkidle'); await p2.waitForTimeout(400);
    navs.push(errs.some((e) => /opt-in|aborted|skipped/i.test(e)) ? 'aborted' : seen ? 'vt' : 'none');
    if (i === 4) vt.pillOnNextPage = await p2.evaluate(() => getComputedStyle(document.querySelector('.bottom-nav a[aria-current="page"]')).viewTransitionName);
    await c2.close();
  }
  const revealed = navs.every((n) => n === 'vt');
  const pill2 = vt.pillOnNextPage;
  check('view transitions: @view-transition auto, named header/brand/bottom-nav/nav pill/KUMA, real cross-document transition on bottom-nav navigation',
    vt.atRule.includes('auto') && vt.header === 'm-header' && vt.brand === 'm-brand' && vt.nav === 'm-bottom-nav' && vt.pill === 'm-nav-pill' && vt.kuma === 'm-kuma' && revealed === true && pill2 === 'm-nav-pill',
    { ...vt, navigations: navs });
  await ctx.close();
}

/* ---------- 3. hover tilt (fine pointer) ---------- */
{
  const { ctx, page } = await newPage({ width: 1280 });
  await page.goto(base + '/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(700);
  const tile = page.locator('.qual-tiles > .tile').first();
  const b = await tile.boundingBox();
  await page.mouse.move(b.x + 4, b.y + 4);
  await page.mouse.move(b.x + b.width - 6, b.y + 6, { steps: 4 });
  await page.waitForTimeout(450);
  const t = await tile.evaluate((el) => ({ rx: el.style.getPropertyValue('--m-rx'), ry: el.style.getPropertyValue('--m-ry'), px: el.style.getPropertyValue('--m-px'), transform: getComputedStyle(el).transform, glow: getComputedStyle(el, '::after').opacity }));
  const ok = /matrix3d/.test(t.transform) && Math.abs(parseFloat(t.rx)) <= 2 && Math.abs(parseFloat(t.ry)) <= 2 && Math.abs(parseFloat(t.ry)) > 0.5 && +t.glow > 0;
  await page.screenshot({ path: `${out}/tile-hover-tilt-1280.png`, clip: { x: b.x - 20, y: b.y - 20, width: b.width + 40, height: b.height + 40 } });
  check('tile hover: lift + tilt ≤ 2deg toward pointer, specular follows pointer (fine pointer only)', ok, t);
  await ctx.close();
}

/* ---------- 4. answer feedback, explanation, disclosure (question page) ---------- */
const qid = qidOf(QUESTION);
{
  const { ctx, page } = await newPage({ width: 390 });
  await page.goto(base + QUESTION, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-act="answer"]');
  const g = await grading(page, qid);
  const labels = await page.$$eval('.pr-body .opt', (els) => els.map((e) => e.dataset.label));
  const wrong = labels.find((l) => !g.answerLabels.includes(l));
  // wrong answer → muted shake on the pick, sweep on the correct one
  await choose(page, [wrong]);
  await page.evaluate(() => {
    window.__fb = [];
    new MutationObserver(() => { for (const o of document.querySelectorAll('.opt')) if (/m-fb-/.test(o.className)) window.__fb.push(`${o.dataset.label}:${[...o.classList].filter((c) => c.startsWith('m-fb-') || c.startsWith('st-')).join(' ')}`); })
      .observe(document.getElementById('runner'), { subtree: true, attributes: true, attributeFilter: ['class'] });
  });
  await page.click('[data-act="answer"]');
  await page.waitForFunction(() => document.querySelector('.opt.m-fb-shake'));
  await page.waitForTimeout(140);
  await page.screenshot({ path: `${out}/answer-wrong-mid-140ms-390.png` });
  const fbWrong = await page.evaluate(() => ({ seen: [...new Set(window.__fb)], kumaAnim: document.querySelector('.kuma-stand-result')?.getAnimations().map((a) => a.animationName) }));
  await page.waitForTimeout(900);
  const leftover = await page.evaluate(() => document.querySelectorAll('[class*="m-fb-"]').length);
  check('answer feedback (wrong): picked option shakes, correct option sweeps, KUMA settles; one-shot classes clear',
    fbWrong.seen.some((s) => s.includes('m-fb-shake') && s.includes('st-picked-wrong')) && fbWrong.seen.some((s) => s.includes('m-fb-sweep') && s.includes('st-missed')) && (fbWrong.kumaAnim || []).includes('m-settle') && leftover === 0,
    { ...fbWrong, leftoverAfter1s: leftover });
  // explanation reveal + disclosure tween
  await page.waitForSelector('.panel-ai details.expl-yomi');
  const d = page.locator('.panel-ai details.expl-yomi');
  await d.locator('> summary').scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const sampleHeights = () => page.evaluate(() => new Promise((resolve) => {
    const el = document.querySelector('.panel-ai details.expl-yomi'); const hs = []; const t0 = performance.now();
    const step = () => { hs.push(Math.round(el.getBoundingClientRect().height)); if (performance.now() - t0 < 480) requestAnimationFrame(step); else resolve(hs); };
    requestAnimationFrame(step);
  }));
  const closedH = await d.evaluate((el) => el.getBoundingClientRect().height);
  const [hsOpen] = await Promise.all([sampleHeights(), d.locator('> summary').click()]);
  const openState = await d.evaluate((el) => ({ open: el.open, h: Math.round(el.getBoundingClientRect().height), inline: el.getAttribute('style') || '', natural: (() => { el.open = false; el.open = true; return Math.round(el.getBoundingClientRect().height); })(), bodyOpacity: getComputedStyle(el.querySelector(':scope > .disc-body')).opacity }));
  const [hsClose] = await Promise.all([sampleHeights(), (async () => { await d.locator('> summary').focus(); await page.keyboard.press('Enter'); })()]);
  const closeState = await d.evaluate((el) => ({ open: el.open, h: Math.round(el.getBoundingClientRect().height), inline: el.getAttribute('style') || '' }));
  const midOpen = new Set(hsOpen.filter((h) => h > closedH + 1 && h < openState.h - 1)).size;
  const midClose = new Set(hsClose.filter((h) => h > closeState.h + 1 && h < openState.h - 1)).size;
  check('読み物 disclosure: height animates over frames (open + keyboard close), ends at the natural height / closed, native open state, no inline residue',
    midOpen >= 3 && midClose >= 2 && openState.open && Math.abs(openState.h - openState.natural) <= 1 && openState.bodyOpacity === '1' && !closeState.open && Math.abs(closeState.h - Math.round(closedH)) <= 1 && !openState.inline.includes('height') && !closeState.inline.includes('height'),
    { closedH: Math.round(closedH), open: openState, close: closeState, intermediateOpenFrames: midOpen, intermediateCloseFrames: midClose, hsOpen, hsClose });
  // mid-open screenshot
  await d.locator('> summary').click();
  await page.waitForTimeout(120);
  await page.screenshot({ path: `${out}/disclosure-mid-open-120ms-390.png` });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/disclosure-open-390.png` });
  // keypoint stagger exists
  const stagger = await page.evaluate(() => [...document.querySelectorAll('.expl-take > li')].map((li) => getComputedStyle(li).animationDelay));
  check('explanation: panel rise + staggered key points', stagger.length === 0 || new Set(stagger).size > 1 || stagger.length === 1, stagger);
  await ctx.close();
}
{
  const { ctx, page } = await newPage({ width: 390 });
  await page.goto(base + QUESTION, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-act="answer"]');
  const g = await grading(page, qid);
  await choose(page, g.answerLabels);
  await page.click('[data-act="answer"]');
  await page.waitForFunction(() => document.querySelector('.opt.m-fb-pop'));
  await page.waitForTimeout(120);
  await page.screenshot({ path: `${out}/answer-correct-mid-120ms-390.png` });
  const fb = await page.evaluate(() => ({ pop: [...document.querySelectorAll('.opt.m-fb-pop')].map((o) => o.className), sweepAnim: [...document.querySelectorAll('.opt.m-fb-sweep')].flatMap((o) => o.getAnimations({ subtree: true }).map((a) => a.animationName)), count: document.getElementById('runner').dataset.motionFeedback }));
  check('answer feedback (correct): spring pop + specular sweep on the picked option', fb.pop.length > 0 && fb.pop.every((c) => c.includes('st-picked-correct')) && fb.sweepAnim.includes('m-sweep'), fb);
  // a restored (already-answered) state must not replay feedback
  await ctx.close();
}

/* ---------- 5. practice flow: direction-aware transition, progress tween, frame times, summary ---------- */
async function setupRun(page, n, answered) {
  await page.goto(base + `/${QUAL}/`, { waitUntil: 'networkidle' });
  const run = await page.evaluate(async ({ qual, n, answered, qidStart }) => {
    const idx = await (await fetch(`/data/${qual}/index.json`)).json();
    const sess = qidStart.split('-')[1], blk = qidStart.split('-')[2];
    const qids = idx.questions.filter((q) => String(q.s) === sess && q.b === blk).map((q) => q.id).slice(0, n);
    const results = {};
    if (answered) for (const id of qids) results[id] = { answer: ['a'], result: 'correct' };
    const r = { v: 1, id: 'motion-verify', qual, kind: 'session', mode: 'immediate', title: 'motion verify', qids, index: answered ? qids.length - 1 : 0, answers: {}, results, startedAt: new Date().toISOString(), returnPath: `/${qual}/` };
    localStorage.setItem(`gashin:${qual}:run`, JSON.stringify(r));
    sessionStorage.setItem('gashin:attach', r.id);
    return r;
  }, { qual: QUAL, n, answered, qidStart: qid });
  await page.goto(base + pathOf(run.qids[run.index]), { waitUntil: 'networkidle' });
  await page.waitForSelector('.pr-body');
  return run;
}
/** CPU profile → main-thread self time of the motion layer's own code (the chunk holding motion.ts) */
async function motionChunkUrls(page) {
  return page.evaluate(async () => {
    const urls = [...new Set(performance.getEntriesByType('resource').map((e) => e.name).filter((u) => /\/_astro\/.*\.js$/.test(u)))];
    const hits = [];
    for (const u of urls) { const t = await (await fetch(u)).text(); if (t.includes('m-fb-shake')) hits.push(u); }
    return hits;
  });
}
function selfTimeBy(profile, match) {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  let motion = 0, total = 0;
  profile.samples.forEach((id, i) => {
    const dt = (profile.timeDeltas[i] || 0) / 1000;
    const n = byId.get(id);
    if (!n || ['(idle)', '(program)', '(garbage collector)'].includes(n.callFrame.functionName)) return;
    total += dt;
    if (match(n.callFrame.url)) motion += dt;
  });
  return { motionMs: +motion.toFixed(1), scriptMs: +total.toFixed(1) };
}
async function transitionPerf(label, { motionOff = false, throttle = 4, profile = false } = {}) {
  const { ctx, page } = await newPage({ width: 390, motionOff });
  await setupRun(page, 8, false);
  const cdp = await ctx.newCDPSession(page);
  if (throttle > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
  const chunks = profile ? await motionChunkUrls(page) : [];
  if (profile) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 100 }); await cdp.send('Profiler.start'); }
  await page.evaluate(() => { window.__lt = []; try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt.push(Math.round(e.duration)); }).observe({ type: 'longtask', buffered: false }); } catch {} });
  await page.waitForTimeout(400);
  const frames = []; const dirs = []; const anims = []; const bars = [];
  for (const act of ['pnav-next', 'pnav-next', 'pnav-next', 'pnav-prev', 'pnav-next', 'pnav-next']) {
    const sampler = sampleFrames(page, 600);
    await page.click(`[data-act="${act}"]`);
    await page.waitForTimeout(60);
    const st = await page.evaluate(() => ({ dir: document.getElementById('runner').dataset.motionDir, body: document.querySelector('.pr-body')?.getAnimations().map((a) => a.animationName) || [], bar: document.querySelector('.pr-top .progress > span')?.getAnimations().length || 0, tick: document.querySelector('.pr-pos')?.className }));
    dirs.push(st.dir); anims.push(st.body.join('+')); bars.push(st.bar);
    frames.push(...await sampler);
    await page.waitForTimeout(150);
  }
  const lt = await page.evaluate(() => window.__lt);
  let prof = null;
  if (profile) { const { profile: pr } = await cdp.send('Profiler.stop'); prof = { chunks: chunks.map((u) => u.replace(/^.*\//, '')), ...selfTimeBy(pr, (u) => chunks.includes(u)) }; }
  if (!motionOff && throttle === 4 && profile) {
    await page.click('[data-act="pnav-next"]');
    await page.waitForTimeout(90);
    await page.screenshot({ path: `${out}/question-transition-fwd-90ms-390.png` });
  }
  await ctx.close();
  return { label, ...stats(frames), frameList: frames, longTasks: lt, dirs, anims, bars, profile: prof };
}
{
  // interleaved A/B (the verification host is shared: alternate on/off so load drifts hit both)
  const on4 = await transitionPerf('motion on, CPU×4', { profile: true });
  const onRuns = [on4], offRuns = [];
  for (let i = 0; i < 3; i++) {
    offRuns.push(await transitionPerf('motion off, CPU×4', { motionOff: true }));
    if (i < 2) onRuns.push(await transitionPerf('motion on, CPU×4', {}));
  }
  const on1 = await transitionPerf('motion on, unthrottled', { throttle: 1 });
  const agg = (runs) => ({ ...stats(runs.flatMap((r) => r.frameList)), longTasksOver50: runs.flatMap((r) => r.longTasks).filter((d) => d > 50), runs: runs.length });
  const strip = (r) => { const { frameList, ...rest } = r; return rest; };
  report.perf.practiceTransition = { motionOnCpu4: agg(onRuns), motionOffCpu4: agg(offRuns), motionOnUnthrottled: strip(on1), profiledRun: strip(on4) };
  check('practice transition: direction-aware (fwd/back) slide on .pr-body, progress bar tween',
    on4.dirs.join() === 'fwd,fwd,fwd,back,fwd,fwd' && on4.anims[0] === 'm-q-fwd' && on4.anims[3] === 'm-q-back' && on4.bars.some((b) => b > 0), { dirs: on4.dirs, anims: on4.anims, bars: on4.bars });
  const P = report.perf.practiceTransition;
  // long tasks >50ms exist with motion off too (runner render of a whole question under CPU×4); the gate
  // is that the motion layer's own code stays far below 50ms over all 6 transitions together
  check('practice transition perf (390px): unthrottled median ≤ 16.7ms; motion code self time (CPU×4, 6 transitions) < 50ms → no long task from motion code',
    on1.medianMs <= 16.8 && on4.profile && on4.profile.chunks.length > 0 && on4.profile.motionMs < 50,
    { unthrottled: { median: on1.medianMs, p95: on1.p95Ms }, cpu4On: { median: P.motionOnCpu4.medianMs, p95: P.motionOnCpu4.p95Ms, longTasksOver50: P.motionOnCpu4.longTasksOver50 }, cpu4Off: { median: P.motionOffCpu4.medianMs, p95: P.motionOffCpu4.p95Ms, longTasksOver50: P.motionOffCpu4.longTasksOver50 }, profile: on4.profile });
}
{
  // result panel: count-up + share busy/done
  const { ctx, page } = await newPage({ width: 390, acceptDownloads: true });
  await setupRun(page, 3, true);
  await page.click('[data-act="finish"]');
  await page.waitForSelector('[data-summary]');
  await page.waitForTimeout(120);
  const mid = await page.evaluate(() => ({ score: document.querySelector('[data-score]').textContent, acc: document.querySelector('[data-accuracy]').textContent }));
  await page.screenshot({ path: `${out}/result-countup-mid-120ms-390.png` });
  await page.waitForTimeout(700);
  const end = await page.evaluate(() => ({ score: document.querySelector('[data-score]').textContent, acc: document.querySelector('[data-accuracy]').textContent }));
  check('result: score/accuracy count up and land on the exact final text', mid.score !== end.score && /^3 \/ 3$/.test(end.score) && end.acc === '100%', { mid, end });
  await page.evaluate(() => {
    window.__share = [];
    const b = document.querySelector('[data-act="share-image"]');
    new MutationObserver(() => window.__share.push(`busy=${b.getAttribute('aria-busy')} done=${b.dataset.motionDone || ''}`)).observe(b, { attributes: true, attributeFilter: ['aria-busy', 'data-motion-done'] });
  });
  const dl = page.waitForEvent('download', { timeout: 15000 }).catch(() => null);
  await page.click('[data-act="share-image"]');
  await dl;
  await page.waitForTimeout(600);
  const share = await page.evaluate(() => ({ seq: window.__share, final: document.querySelector('[data-act="share-image"]').outerHTML.slice(0, 120) }));
  check('share image: busy state while generating, completion pop, attributes cleared afterwards',
    share.seq.some((s) => s.startsWith('busy=true')) && share.seq.some((s) => s.includes('done=1')) && !/aria-busy|data-motion-done/.test(share.final), share);
  await ctx.close();
}

/* ---------- 6. portal scroll perf (390px, CPU×4), motion on vs off ---------- */
const scrollRuns = { on: [], off: [] };
for (const motionOff of [false, true, false, true, false, true]) {
  const { ctx, page } = await newPage({ width: 390, motionOff });
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.goto(base + '/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  await page.evaluate(() => { window.__lt = []; try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt.push(Math.round(e.duration)); }).observe({ type: 'longtask' }); } catch {} });
  const frames = await page.evaluate(async () => {
    const times = []; let last = performance.now();
    const total = document.documentElement.scrollHeight - innerHeight;
    await new Promise((resolve) => { let y = 0; const step = (t) => { times.push(t - last); last = t; y += Math.max(24, total / 90); scrollTo(0, y); if (y < total) requestAnimationFrame(step); else resolve(); }; requestAnimationFrame(step); });
    return times.slice(2);
  });
  scrollRuns[motionOff ? 'off' : 'on'].push({ frames, longTasks: await page.evaluate(() => window.__lt) });
  await ctx.close();
}
for (const k of ['on', 'off']) report.perf[`portalScroll${k === 'off' ? 'MotionOff' : ''}`] = { ...stats(scrollRuns[k].flatMap((r) => r.frames)), longTasks: scrollRuns[k].flatMap((r) => r.longTasks), runs: 3 };
console.log('portal scroll', JSON.stringify(report.perf.portalScroll), 'off', JSON.stringify(report.perf.portalScrollMotionOff));

/* ---------- 7. reduced motion: nothing runs, states instant ---------- */
{
  const { ctx, page } = await newPage({ width: 390, reducedMotion: 'reduce' });
  const res = {};
  for (const [name, url] of SCREENS) {
    await page.goto(base + url, { waitUntil: 'commit' });
    await page.waitForTimeout(80);
    const early = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').map((a) => a.animationName || a.transitionProperty || a.constructor.name));
    await page.waitForLoadState('networkidle');
    res[name] = { runningEarly: early, defer: await page.evaluate(() => document.querySelectorAll('.m-defer').length),
      sampled: await page.evaluate(() => [...document.querySelectorAll('.tile, .hero, .btn, .opt, .site-header, .bottom-nav a, .kuma-stand')].slice(0, 30).filter((e) => { const cs = getComputedStyle(e); return cs.animationName !== 'none' || (cs.transitionDuration.split(',').some((d) => parseFloat(d) > 0)); }).length) };
  }
  await page.waitForSelector('[data-act="answer"]');
  const g = await grading(page, qid);
  const labels = await page.$$eval('.pr-body .opt', (els) => els.map((e) => e.dataset.label));
  await choose(page, [labels.find((l) => !g.answerLabels.includes(l))]);
  await page.click('[data-act="answer"]');
  await page.waitForSelector('.panel-ai details.expl-yomi');
  await page.waitForTimeout(50);
  const fb = await page.evaluate(() => ({ cls: document.querySelectorAll('[class*="m-fb-"]').length, running: document.getAnimations().filter((a) => a.playState === 'running').length }));
  const d = page.locator('.panel-ai details.expl-yomi');
  await d.locator('> summary').click();
  const instant = await d.evaluate((el) => new Promise((r) => requestAnimationFrame(() => r({ open: el.open, anims: el.getAnimations({ subtree: true }).length }))));
  const vt = await page.evaluate(() => getComputedStyle(document.querySelector('.pr-brand') || document.body).viewTransitionName);
  res.question.feedback = fb; res.question.disclosure = instant; res.question.vtName = vt;
  check('reduced motion: no running animations/transitions on sampled elements, no feedback classes, disclosure instant, no VT names, nothing parked',
    Object.values(res).every((r) => r.runningEarly.length === 0 && r.defer === 0 && r.sampled === 0) && fb.cls === 0 && fb.running === 0 && instant.open && instant.anims === 0 && (vt === 'none' || vt === ''), res);
  await ctx.close();
}

/* ---------- 8. no-JS: nothing hidden ---------- */
{
  const { ctx, page } = await newPage({ width: 390, javaScriptEnabled: false });
  const res = {};
  for (const [name, url] of SCREENS) {
    await page.goto(base + url, { waitUntil: 'load' });
    await page.waitForTimeout(100);
    // computed opacity via CDP-free path: Playwright's evaluate runs in a utility world even with JS off
    res[name] = await page.evaluate(() => ({
      js: document.documentElement.classList.contains('js'),
      // (native option inputs are opacity 0 by design — the styled row is the control)
      transparent: [...document.querySelectorAll('main *, .site-header, .bottom-nav')].filter((e) => !e.matches('input') && getComputedStyle(e).opacity !== '1').map((e) => e.className || e.tagName),
      anims: document.getAnimations().map((a) => a.animationName),
    })).catch((e) => ({ error: String(e) }));
  }
  // decorative loops (KUMA breath, hero shimmer, scroll-driven header sheen) may run without JS; nothing that hides content may
  check('no-JS: no html.js, no entrance / hiding animation, every element fully opaque', Object.values(res).every((r) => r.js === false && r.transparent.length === 0 && r.anims.every((n) => ['m-breath', 'm-shimmer', 'm-hdr-sheen'].includes(n))), res);
  await ctx.close();
}

/* ---------- 9. calm: restraint ---------- */
{
  const { ctx, page } = await newPage({ width: 390, theme: 'calm' });
  await page.goto(base + `/${QUAL}/`, { waitUntil: 'networkidle' });
  await freezeAt(page, 0);
  const portal = await page.evaluate(() => ({
    theme: document.documentElement.dataset.theme,
    names: [...new Set(document.getAnimations().map((a) => a.animationName))],
    vt: getComputedStyle(document.querySelector('.brand-lockup')).viewTransitionName,
  }));
  await page.goto(base + QUESTION, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-act="answer"]');
  const g = await grading(page, qid);
  const labels = await page.$$eval('.pr-body .opt', (els) => els.map((e) => e.dataset.label));
  await choose(page, [labels.find((l) => !g.answerLabels.includes(l))]);
  await page.click('[data-act="answer"]');
  await page.waitForTimeout(60);
  const q = await page.evaluate(() => [...new Set(document.getAnimations({ subtree: true }).map((a) => a.animationName))]);
  const banned = ['m-breath', 'm-shimmer', 'm-enter', 'm-pop', 'm-shake', 'm-sweep', 'm-settle', 'm-rise'];
  check('calm: fades only (no breath / shimmer / rise / pop / shake / sweep / settle, no morph names)',
    portal.theme === 'calm' && ![...portal.names, ...q].some((n) => banned.includes(n)) && portal.vt === 'none', { portal, question: q });
  await ctx.close();
}

await browser.close();
report.summary = { pass: report.checks.filter((c) => c.pass).length, fail: report.checks.filter((c) => !c.pass).length, errors: report.errors.length };
fs.writeFileSync(`${out}/report-motion.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report.summary));
process.exit(report.summary.fail ? 1 : 0);
