#!/usr/bin/env node
// Themes verification (themes track 2026-12-10; Glass Max abolished 2026-12-11): theme × scheme
// (glass / calm × light / dark = 4 combos).
// Usage: node scripts/verify-themes.mjs <base> <outDir> [questionPath] [--perf-only]
//   base         e.g. http://127.0.0.1:4321 (local Miniflare) or the staging origin
//   outDir       screenshots + report-themes.json
//   questionPath default /medical/q/120-D-023/
// Auth via GASHIN_STAGING_PASS / GASHIN_LOCAL_PASS (default local-fixture), user gashin.
// Per combo (set via localStorage + reload): portal + question screenshots at 390, overflow at
// 390/768/1280/1920, token contrast (worst case, numeric), pre-paint attribute check. Then:
// switcher interaction (click → attribute + persistence + no reload + OS-follow while auto),
// storage-blocked and no-JS fallbacks, retired-theme migration (stored Glass Max → glass before
// first paint, scheme kept), and Glass vs Calm scroll perf (390px, CPU×4).
import { chromium } from 'playwright';
import fs from 'node:fs';

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const flags = new Set(process.argv.slice(2).filter((a) => a.startsWith('--')));
const base = (args[0] || 'http://127.0.0.1:4321').replace(/\/$/, '');
const out = args[1] || '.cache/verify-themes';
const QUESTION = args[2] || '/medical/q/120-D-023/';
const SESSIONS = QUESTION.replace(/\/q\/.*$/, '/sessions/');
fs.mkdirSync(out, { recursive: true });
const pass = process.env.GASHIN_STAGING_PASS || process.env.GASHIN_LOCAL_PASS || 'local-fixture';
const httpCredentials = { username: 'gashin', password: pass };
const KEY = 'gashin-theme';
const THEMES = ['glass', 'calm'];
const SCHEMES = ['light', 'dark'];
const COMBOS = THEMES.flatMap((t) => SCHEMES.map((s) => ({ theme: t, scheme: s })));
const META = { 'glass-light': '#EEF1F4', 'glass-dark': '#121821', 'calm-light': '#F3F4F6', 'calm-dark': '#1A1C1F' };
const browser = await chromium.launch();
const report = { base, question: QUESTION, combos: {}, overflow: [], contrast: {}, prepaint: [], switcher: null, fallbacks: {}, migration: {}, perf: [], errors: [] };
const fail = [];

// pre-paint probe: html attributes + theme-color at the moment <body> is created (before any body paint)
const PREPAINT_PROBE = () => {
  window.__thmAtBody = null;
  new MutationObserver((l, o) => {
    if (document.body) {
      const h = document.documentElement;
      window.__thmAtBody = { theme: h.getAttribute('data-theme'), scheme: h.getAttribute('data-scheme'), meta: document.querySelector('meta[name="theme-color"]')?.content || null };
      o.disconnect();
    }
  }).observe(document, { childList: true, subtree: true });
};

// set the preference the way a returning visitor has it: storage written, then a real reload
async function withPref(ctx, pref) {
  await ctx.addInitScript(([k, v]) => { try { if (!sessionStorage.getItem('__thm_set')) { localStorage.setItem(k, v); sessionStorage.setItem('__thm_set', '1'); } } catch {} }, [KEY, JSON.stringify(pref)]);
}

/* ---------- in-page token contrast (worst case) ---------- */
const CONTRAST_FN = () => {
  const cs = getComputedStyle(document.documentElement);
  const tok = (n) => cs.getPropertyValue(n).trim();
  const probe = document.createElement('i');
  document.body.append(probe);
  const col = (v) => {
    probe.style.color = 'rgba(0, 0, 0, 0)';
    if (v) probe.style.color = v;
    const m = /rgba?\(([^)]+)\)/.exec(getComputedStyle(probe).color);
    if (!m) return null;
    const p = m[1].split(/[,\s/]+/).filter(Boolean).map(parseFloat);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const over = (fg, bg) => ({ r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1 });
  const stack = (bg, ...layers) => layers.filter(Boolean).reduce((acc, l) => over(l, acc), bg);
  const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const cr = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  // first colour stop of every gradient layer = its peak (all our light layers fade out from there)
  const peaks = (v) => (v || '').split(/(?=(?:linear|radial)-gradient\()/).map((l) => /rgba?\([^)]+\)/.exec(l)?.[0]).filter(Boolean).map(col).filter((c) => c && c.a > 0);
  const BLACK = { r: 0, g: 0, b: 0, a: 1 }, WHITE = { r: 255, g: 255, b: 255, a: 1 };
  const bg = col(tok('--bg'));
  const grounds = [{ k: 'bg', c: bg }, ...peaks(tok('--bg-light')).map((p, i) => ({ k: `bg+pool${i + 1}`, c: over(p, bg) }))];
  const sheen = peaks(tok('--sheen')), sheenF = peaks(tok('--sheen-float'));
  const glow = [col(tok('--pointer-glow'))].filter((c) => c && c.a > 0);
  const ink = col(tok('--ink')), inkSub = col(tok('--ink-sub'));
  const inkSubFloat = col(tok('--ink-sub-float')) || inkSub; // V4.3: secondary text on floating glass
  const rows = [];
  // every backdrop variant: light layers at peak ON (worst for light ink) and OFF (worst for dark ink).
  // layers = bottom → top, in paint order; a nested array is a light stack (sheen / glow) that is
  // switched on/off as a whole. A face painted above a light attenuates it, as on screen.
  const variants = (name, unders, layers, sub = inkSub) => {
    const hasLights = layers.some(Array.isArray);
    for (const u of unders) for (const on of [false, true]) {
      const flat = layers.flatMap((l) => (Array.isArray(l) ? (on ? l : []) : [l]));
      const c = stack(u.c, ...flat);
      rows.push({ surface: name, backdrop: `${u.k}${on && hasLights ? '+lights@peak' : ''}`, ink: +cr(ink, c).toFixed(2), inkSub: +cr(sub, c).toFixed(2) });
    }
  };
  const floatU = [{ k: 'pure-black', c: BLACK }, { k: 'pure-white', c: WHITE }];
  // all light layers of a face stacked at their peaks at one point (they peak at different places on
  // screen, so this is stricter than any real pixel)
  variants('floating glass (header/nav/practice bars)', floatU, [col(tok('--glass-strong')), [...sheenF, ...glow]], inkSubFloat);
  variants('ground (page text)', grounds, []);
  variants('in-flow glass (tiles/rows/cards)', grounds, [col(tok('--glass')), sheen]);
  variants('in-flow glass, float stack (hero/summary/prog-card)', grounds, [col(tok('--glass')), sheenF]);
  variants('reading surface (--surface)', grounds, [col(tok('--surface'))]);
  // state pairs (text colour on its face, face composited over the darkest/lightest reading backdrop)
  const readBase = grounds.map((g) => ({ k: g.k, c: stack(g.c, col(tok('--surface'))) }));
  const pairs = [
    ['--accent-ink', null], ['--ink', '--accent-face'], ['--correct-ink', '--correct-face'], ['--incorrect-ink', '--incorrect-face'],
    ['--caution-ink', '--caution-face'], ['--ai-ink', '--ai-face'], ['--flame-ink', '--flame-face'], ['--correct-ink', '--res-ok-face'],
    ['--incorrect-ink', '--res-ng-face'], ['--accent-ink', '--res-view-face'], ['--accent-ink', '--info-face'],
    ['--on-accent', '--accent-fill'], ['--on-accent', '--correct-fill'], ['--on-accent', '--incorrect-fill'], ['--on-accent', '--flame-fill'],
  ];
  const states = [];
  for (const [t, f] of pairs) {
    let worst = Infinity, where = '';
    for (const b of readBase) {
      const c = f ? over(col(tok(f)), b.c) : b.c;
      const v = cr(col(tok(t)), c);
      if (v < worst) { worst = v; where = b.k; }
    }
    states.push({ text: t, face: f || '(reading surface)', min: +worst.toFixed(2), at: where });
  }
  probe.remove();
  const min = (k) => rows.reduce((m, r) => (r[k] < m.v ? { v: r[k], at: `${r.surface} / ${r.backdrop}` } : m), { v: Infinity, at: '' });
  return { tokens: { bg: tok('--bg'), ink: tok('--ink'), inkSub: tok('--ink-sub'), glass: tok('--glass'), glassStrong: tok('--glass-strong'), surface: tok('--surface') }, minInk: min('ink'), minInkSub: min('inkSub'), rows, states };
};

/* ---------- 1. per combo: prepaint, screenshots, overflow, contrast ---------- */
const PERF_ONLY = flags.has('--perf-only');   // section 4 only
for (const { theme, scheme } of PERF_ONLY ? [] : COMBOS) {
  const id = `${theme}-${scheme}`;
  for (const w of [390, 768, 1280, 1920]) {
    const ctx = await browser.newContext({ httpCredentials, viewport: { width: w, height: w === 390 ? 844 : 900 }, colorScheme: 'light' });
    await withPref(ctx, { theme, scheme });
    await ctx.addInitScript(PREPAINT_PROBE);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => report.errors.push(`${id}@${w}: ${e.message}`));
    for (const [name, url] of [['portal', '/'], ['question', QUESTION]]) {
      await page.goto(base + url, { waitUntil: 'networkidle' });
      await page.waitForTimeout(500);
      const st = await page.evaluate(() => ({
        atBody: window.__thmAtBody,
        theme: document.documentElement.dataset.theme, scheme: document.documentElement.dataset.scheme,
        colorScheme: getComputedStyle(document.documentElement).colorScheme,
        meta: document.querySelector('meta[name="theme-color"]')?.content,
        sw: document.documentElement.scrollWidth, iw: document.documentElement.clientWidth,
      }));
      report.overflow.push({ combo: id, width: w, screen: name, overflow: st.sw - st.iw });
      if (st.sw - st.iw > 0) fail.push(`overflow ${id} ${name} @${w}: ${st.sw - st.iw}px`);
      if (w === 390) {
        report.prepaint.push({ combo: id, screen: name, atBody: st.atBody });
        const ok = st.atBody && st.atBody.theme === theme && st.atBody.scheme === scheme && st.atBody.meta === META[id];
        if (!ok) fail.push(`prepaint ${id} ${name}: ${JSON.stringify(st.atBody)}`);
        if (st.colorScheme !== scheme) fail.push(`color-scheme ${id}: ${st.colorScheme}`);
        (report.combos[id] ??= {})[name] = { theme: st.theme, scheme: st.scheme, meta: st.meta, colorScheme: st.colorScheme };
        await page.screenshot({ path: `${out}/${id}-${name}-390.png` });
        if (name === 'question') {
          await page.evaluate(() => window.scrollTo(0, 420));
          await page.waitForTimeout(350);
          await page.screenshot({ path: `${out}/${id}-${name}-scrolled-390.png` });
        }
        if (name === 'portal') {
          report.contrast[id] = await page.evaluate(CONTRAST_FN);
          const c = report.contrast[id];
          if (c.minInk.v < 4.5) fail.push(`contrast ink ${id}: ${c.minInk.v} at ${c.minInk.at}`);
          if (c.minInkSub.v < 4.5) fail.push(`contrast ink-sub ${id}: ${c.minInkSub.v} at ${c.minInkSub.at}`);
          for (const s of c.states) if (s.min < 4.5) fail.push(`contrast state ${id}: ${s.text} on ${s.face} = ${s.min} (${s.at})`);
          await page.evaluate(() => document.querySelector('[data-theme-switch]')?.scrollIntoView({ block: 'center' }));
          await page.waitForTimeout(200);
          await page.screenshot({ path: `${out}/${id}-footer-390.png` });
        }
      }
      if (w === 1280) await page.screenshot({ path: `${out}/${id}-${name}-1280.png` });
    }
    await ctx.close();
  }
}

/* ---------- 2. switcher interaction ---------- */
if (!PERF_ONLY) {
  const ctx = await browser.newContext({ httpCredentials, viewport: { width: 390, height: 844 }, colorScheme: 'light' });
  const page = await ctx.newPage();
  let navs = 0;
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) navs++; });
  await page.goto(base + '/', { waitUntil: 'networkidle' });
  const navs0 = navs;
  await page.evaluate(() => { window.__noReload = 1; });
  const state = () => page.evaluate((k) => ({
    theme: document.documentElement.dataset.theme, scheme: document.documentElement.dataset.scheme,
    stored: localStorage.getItem(k), meta: document.querySelector('meta[name="theme-color"]')?.content,
    alive: window.__noReload === 1,
    pressed: [...document.querySelectorAll('[data-theme-switch] button[aria-pressed="true"]')].map((b) => b.textContent.trim()),
    targets: [...document.querySelectorAll('[data-theme-switch] button')].map((b) => { const r = b.getBoundingClientRect(); return Math.min(r.width, r.height); }),
    themeButtons: [...document.querySelectorAll('[data-theme-switch] [data-set-theme]')].map((b) => `${b.dataset.setTheme}:${b.textContent.trim()}`),
  }), KEY);
  const steps = [];
  const initial = await state();
  steps.push({ step: 'initial (no storage, OS light)', ...initial });
  if (initial.theme !== 'glass' || initial.scheme !== 'light') fail.push('switcher: first visit is not glass/light');
  if (initial.themeButtons.join() !== 'glass:ガラス,calm:Calm') fail.push(`switcher: theme buttons ${initial.themeButtons.join()} (expected exactly ガラス / Calm)`);
  if (Math.min(...initial.targets) < 44) fail.push(`switcher: target < 44px (${Math.min(...initial.targets)})`);
  for (const [label, expect] of [['ダーク', { scheme: 'dark' }], ['Calm', { theme: 'calm' }], ['ライト', { scheme: 'light' }], ['ガラス', { theme: 'glass' }]]) {
    await page.locator('[data-theme-switch] button', { hasText: new RegExp(`^${label}$`) }).first().click();
    await page.waitForTimeout(250);
    const s = await state();
    steps.push({ step: `click ${label}`, ...s });
    for (const k in expect) if (s[k] !== expect[k]) fail.push(`switcher ${label}: ${k}=${s[k]}`);
    if (!s.alive) fail.push(`switcher ${label}: page reloaded`);
    if (!s.pressed.includes(label)) fail.push(`switcher ${label}: aria-pressed not set`);
    if (s.meta !== META[`${s.theme}-${s.scheme}`]) fail.push(`switcher ${label}: theme-color ${s.meta}`);
    const st = JSON.parse(s.stored || '{}');
    if (expect.theme && st.theme !== expect.theme) fail.push(`switcher ${label}: not persisted`);
  }
  // auto follows the OS only while auto
  await page.locator('[data-theme-switch] button', { hasText: /^自動$/ }).click();
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(200);
  const autoDark = await state();
  steps.push({ step: 'auto + OS dark', ...autoDark });
  if (autoDark.scheme !== 'dark') fail.push('auto does not follow OS dark');
  await page.locator('[data-theme-switch] button', { hasText: /^ライト$/ }).click();
  await page.emulateMedia({ colorScheme: 'light' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(200);
  const explicit = await state();
  steps.push({ step: 'explicit light + OS dark', ...explicit });
  if (explicit.scheme !== 'light') fail.push('explicit light overridden by OS');
  // persistence across reload + navigation count
  await page.locator('[data-theme-switch] button', { hasText: /^Calm$/ }).click();
  await page.locator('[data-theme-switch] button', { hasText: /^ダーク$/ }).click();
  const navsBeforeReload = navs;
  await page.reload({ waitUntil: 'networkidle' });
  const reloaded = await state();
  steps.push({ step: 'reload', ...reloaded });
  if (reloaded.theme !== 'calm' || reloaded.scheme !== 'dark') fail.push('preference not persisted across reload');
  report.switcher = { steps, navigationsDuringClicks: navsBeforeReload - navs0 };
  if (navsBeforeReload - navs0 !== 0) fail.push('switcher caused a navigation');
  await ctx.close();
}

/* ---------- 3. fallbacks: storage blocked, no JS; retired-theme migration ---------- */
if (!PERF_ONLY) {
  const ctx = await browser.newContext({ httpCredentials, viewport: { width: 390, height: 844 }, colorScheme: 'dark' });
  await ctx.addInitScript(() => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } }); });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(base + '/', { waitUntil: 'networkidle' });
  const s = await page.evaluate(() => ({ theme: document.documentElement.dataset.theme, scheme: document.documentElement.dataset.scheme }));
  report.fallbacks.storageBlocked = { ...s, errors: errs };
  if (s.theme !== 'glass' || s.scheme !== 'dark') fail.push(`storage blocked: ${JSON.stringify(s)}`);
  await page.screenshot({ path: `${out}/fallback-storage-blocked-osdark-390.png` });
  await ctx.close();
}
if (!PERF_ONLY) {
  const ctx = await browser.newContext({ httpCredentials, viewport: { width: 390, height: 844 }, javaScriptEnabled: false, colorScheme: 'dark' });
  const page = await ctx.newPage();
  await page.goto(base + '/', { waitUntil: 'load' });
  const s = await page.evaluate(() => ({ attr: document.documentElement.getAttribute('data-theme'), bg: getComputedStyle(document.documentElement).backgroundColor, ink: getComputedStyle(document.body).color, switcherVisible: !!document.querySelector('[data-theme-switch]')?.getClientRects().length }));
  report.fallbacks.noJs = s;
  if (s.attr !== null || s.bg !== 'rgb(238, 241, 244)' || s.switcherVisible) fail.push(`no-JS: ${JSON.stringify(s)}`);
  await page.screenshot({ path: `${out}/fallback-nojs-390.png` });
  await ctx.close();
}
// a returning visitor who had picked the retired Glass Max theme: that stored theme value must paint
// as glass from the first frame (pre-paint), keep the stored scheme, and stay glass after theme.ts init
const RETIRED_THEME = 'glass-max';   // intentional: migration test fixture (the only occurrence left)
for (const pref of PERF_ONLY ? [] : [...SCHEMES, 'auto'].map((scheme) => ({ theme: RETIRED_THEME, scheme }))) {
  const ctx = await browser.newContext({ httpCredentials, viewport: { width: 390, height: 844 }, colorScheme: 'dark' });
  await withPref(ctx, pref);
  await ctx.addInitScript(PREPAINT_PROBE);
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(base + '/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(300);
  const s = await page.evaluate((k) => ({
    atBody: window.__thmAtBody,
    theme: document.documentElement.dataset.theme, scheme: document.documentElement.dataset.scheme,
    schemePref: document.documentElement.dataset.schemePref,
    meta: document.querySelector('meta[name="theme-color"]')?.content,
    pressed: [...document.querySelectorAll('[data-theme-switch] button[aria-pressed="true"]')].map((b) => b.textContent.trim()),
    stored: localStorage.getItem(k),
  }), KEY);
  const scheme = pref.scheme === 'auto' ? 'dark' : pref.scheme;   // context OS = dark
  report.migration[pref.scheme] = { ...s, errors: errs };
  const tag = `migration ${RETIRED_THEME}/${pref.scheme}`;
  if (!s.atBody || s.atBody.theme !== 'glass' || s.atBody.scheme !== scheme || s.atBody.meta !== META[`glass-${scheme}`]) fail.push(`${tag}: pre-paint ${JSON.stringify(s.atBody)}`);
  if (s.theme !== 'glass' || s.scheme !== scheme || s.schemePref !== pref.scheme) fail.push(`${tag}: after init ${s.theme}/${s.scheme}/${s.schemePref}`);
  if (s.meta !== META[`glass-${scheme}`]) fail.push(`${tag}: theme-color ${s.meta}`);
  if (!s.pressed.includes('ガラス')) fail.push(`${tag}: ガラス not pressed (${s.pressed})`);
  if (errs.length) fail.push(`${tag}: page errors ${errs.join(' | ')}`);
  await ctx.close();
}

/* ---------- 4. scroll perf: Glass vs Calm (390px, CPU×4) ---------- */
const SCROLL_FN = async () => {
  const times = [];
  let last = performance.now();
  const total = document.documentElement.scrollHeight - innerHeight;
  await new Promise((resolve) => {
    let y = 0;
    const step = (t) => {
      times.push(t - last); last = t;
      y += Math.max(24, total / 90);
      window.scrollTo(0, y);
      if (y < total) requestAnimationFrame(step); else resolve();
    };
    requestAnimationFrame(step);
  });
  return times.slice(2);
};
const summarize = (frames) => {
  frames.sort((a, b) => a - b);
  const pick = (q) => (frames.length ? +frames[Math.min(frames.length - 1, Math.floor(frames.length * q))].toFixed(1) : null);
  return { frames: frames.length, medianMs: pick(0.5), p95Ms: pick(0.95), maxMs: frames.length ? +frames.at(-1).toFixed(1) : null, over32ms: frames.filter((f) => f > 32).length };
};
for (const theme of THEMES) {
  for (const scheme of SCHEMES) {
    for (const [name, url] of [['portal', '/'], ['sessions', SESSIONS], ['question', QUESTION]]) {
      const ctx = await browser.newContext({ httpCredentials, viewport: { width: 390, height: 844 } });
      await withPref(ctx, { theme, scheme });
      const page = await ctx.newPage();
      const cdp = await ctx.newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      await page.goto(base + url, { waitUntil: 'networkidle' });
      await page.waitForTimeout(900);
      const runs = [];
      for (let i = 0; i < 2; i++) { await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(300); runs.push(...await page.evaluate(SCROLL_FN)); }
      report.perf.push({ theme, scheme, screen: name, ...summarize(runs) });
      await ctx.close();
    }
  }
}

await browser.close();
report.failures = fail;
fs.writeFileSync(`${out}/report-themes.json`, JSON.stringify(report, null, 2));
const brief = {
  contrast: Object.fromEntries(Object.entries(report.contrast).map(([k, v]) => [k, { ink: v.minInk, inkSub: v.minInkSub, statesMin: Math.min(...v.states.map((s) => s.min)) }])),
  overflowMax: report.overflow.length ? Math.max(...report.overflow.map((o) => o.overflow)) : null,
  perf: report.perf.map((p) => `${p.theme}/${p.scheme}/${p.screen}: med ${p.medianMs} p95 ${p.p95Ms} >32ms ${p.over32ms}/${p.frames}`),
  migration: Object.fromEntries(Object.entries(report.migration).map(([k, v]) => [`${RETIRED_THEME}/${k}`, v.atBody])),
  errors: report.errors.slice(0, 10), failures: fail,
};
console.log(JSON.stringify(brief, null, 2));
process.exitCode = fail.length ? 1 : 0;
