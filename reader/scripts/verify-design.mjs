#!/usr/bin/env node
// Design-language v4 verification (design-language-v4 §2–§3 readability / glass contrast, §6 responsive).
// Usage: node scripts/verify-design.mjs [baseUrl] [outDir]
// For each of 390/768/1280/1920: screenshots of portal / qualification top / question /
// result (+ a few secondary screens), horizontal-overflow measurement, and measured font
// sizes, line heights, line lengths and text/background contrast ratios.
// Writes <outDir>/report.json and exits 1 if any gate fails.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const READER = path.resolve(HERE, '..');
const SD = path.resolve(READER, '..', 'site-data');
const B = process.argv[2] || 'http://127.0.0.1:4321';
const OUT = path.resolve(process.argv[3] || path.join(READER, '..', 'design-v4-shots', 'all'));
fs.mkdirSync(OUT, { recursive: true });
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const WIDTHS = [390, 768, 1280, 1920];
const QID = 'medical-120-D-023'; // has an explanation (AI panel + table)
const urlOf = (qid) => { const m = /^([a-z-]+)-(\d+)-([A-Za-z]+)-(\d{3})$/.exec(qid); return `/${m[1]}/q/${m[2]}-${m[3]}-${m[4]}/`; };
const man = readJson(path.join(SD, 'publish-manifest.json'));
const G = {};
for (const s of man.qualifications.medical.sessions.filter((s) => s.status === 'published' && s.session === 120)) Object.assign(G, readJson(path.join(SD, s.gradingFile)).questions);
const hasPharm = (man.qualifications.pharmacist?.sessions || []).some((s) => s.status === 'published');
const ch = readJson(path.join(SD, 'challenges/medical-beginner-10/v1.json'));
for (const s of man.qualifications.medical.sessions.filter((s) => s.status === 'published')) Object.assign(G, readJson(path.join(SD, s.gradingFile)).questions);

const report = { base: B, startedAt: new Date().toISOString(), overflow: [], readability: [], gates: [] };
const gate = (name, pass, detail) => { report.gates.push({ name, pass: !!pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? '  — ' + JSON.stringify(detail) : ''}`); };

// ---- in-page measurement helpers ----
const measureOverflow = () => {
  const iw = document.documentElement.clientWidth;
  const sw = document.documentElement.scrollWidth;
  // elements whose box sticks out of the viewport horizontally (ignoring clipped/scrollable ancestors and off-screen sr-only)
  const out = [];
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    if (r.right <= iw + 0.5 && r.left >= -0.5) continue;
    let clipped = false;
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const o = getComputedStyle(p).overflowX;
      if (o !== 'visible') { clipped = true; break; }
    }
    if (clipped || el.closest('.sr-only, dialog:not([open])')) continue;
    out.push(`${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]}[${Math.round(r.left)}..${Math.round(r.right)}]`);
  }
  return { innerWidth: iw, scrollWidth: sw, offenders: out.slice(0, 5) };
};
const measureText = (specs) => {
  const parse = (c) => { const m = c.match(/[\d.]+/g).map(Number); return { r: m[0], g: m[1], b: m[2], a: m.length > 3 ? m[3] : 1 }; };
  const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const over = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
  // effective background: composite every ancestor background. FLOATING glass (backdrop-filter
  // on a fixed / sticky / absolute layer: header, bottom nav, practice bars, lightbox bar, popups)
  // has arbitrary page content scrolling underneath it — e.g. a dark figure under the practice
  // footer — so the composite stops at that layer and is evaluated over both a white and a
  // near-black (#14181E) backdrop; the worse ratio is reported. In-flow glass (hero, tiles,
  // panels) only ever sits on the page ground, so it is composited over its real ancestors.
  const floating = (cs) => (cs.backdropFilter && cs.backdropFilter !== 'none' || cs.webkitBackdropFilter && cs.webkitBackdropFilter !== 'none') && ['fixed', 'sticky', 'absolute'].includes(cs.position);
  const bgOf = (el, base) => {
    const layers = [];
    for (let p = el; p; p = p.parentElement) {
      const cs = getComputedStyle(p);
      const c = parse(cs.backgroundColor);
      if (c.a > 0) { layers.push(c); if (c.a === 1) break; }
      if (floating(cs)) break;
    }
    let acc = layers.length && layers[layers.length - 1].a === 1 ? layers.pop() : base;
    while (layers.length) acc = over(layers.pop(), acc);
    return acc;
  };
  const hex = (c) => '#' + [c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();
  const res = [];
  for (const [name, sel, floor] of specs) {
    const el = [...document.querySelectorAll(sel)].find((e) => e.getBoundingClientRect().height > 0 && e.textContent.trim());
    if (!el) { res.push({ name, sel, missing: true }); continue; }
    const cs = getComputedStyle(el);
    const fg = parse(cs.color);
    const fs = parseFloat(cs.fontSize);
    const ratios = [{ r: 255, g: 255, b: 255, a: 1 }, { r: 20, g: 24, b: 30, a: 1 }].map((base) => {
      const bg = bgOf(el, base); const f = fg.a < 1 ? over(fg, bg) : fg;
      const a = lum(f), b = lum(bg);
      return { ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), bg: hex(bg) };
    });
    const worst = ratios.sort((x, y) => x.ratio - y.ratio)[0];
    const w = el.getBoundingClientRect().width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    res.push({ name, sel, fontSize: fs, lineHeight: +(parseFloat(cs.lineHeight) / fs).toFixed(2), fontWeight: cs.fontWeight, color: hex(fg), background: worst.bg, contrast: +worst.ratio.toFixed(2), charsPerLine: +(w / (fs * (1 + (parseFloat(cs.letterSpacing) || 0) / fs))).toFixed(1), floor });
  }
  return res;
};

const browser = await chromium.launch();
const pageErrors = [];
async function shot(page, w, name, full = true) {
  const f = path.join(OUT, `${name}-${w}.png`);
  // full-page captures paint fixed bars mid-page; keep a viewport capture of the main screens too
  if (name === 'result') { await page.evaluate(() => { const r = document.querySelector('.pr-result').getBoundingClientRect(); window.scrollTo(0, scrollY + r.top - 260); }); await page.waitForTimeout(300); }
  if (['home', 'qualtop', 'question', 'result'].includes(name)) await page.screenshot({ path: path.join(OUT, `${name}-viewport-${w}.png`) });
  await page.screenshot({ path: f, fullPage: full });
  const m = await page.evaluate(measureOverflow);
  const ok = m.scrollWidth <= m.innerWidth && m.offenders.length === 0;
  report.overflow.push({ screen: name, width: w, url: page.url().replace(B, ''), ...m, ok, file: path.basename(f) });
  if (!ok) console.log('OVERFLOW', name, w, m);
}
async function read(page, w, screen, specs) {
  const r = await page.evaluate(measureText, specs);
  for (const x of r) report.readability.push({ screen, width: w, ...x });
}
async function answer(page, qid, correct = true) {
  const labels = G[qid].grading.answerLabels;
  const pick = correct ? labels : [(await page.locator('.pr-body .opt').evaluateAll((os) => os.map((o) => o.dataset.label))).find((l) => !labels.includes(l))];
  for (const l of pick) await page.locator(`.pr-body .opt[data-label="${l}"]`).first().click();
  await page.click('[data-act="answer"]');
  await page.waitForSelector('.res-status');
}

for (const w of WIDTHS) {
  const ctx = await browser.newContext({ viewport: { width: w, height: w < 768 ? 844 : 900 }, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push(`${w}: ${e.message}`));
  // 1. portal (home)
  await page.goto(B + '/'); await page.waitForLoadState('networkidle');
  await shot(page, w, 'home');
  await read(page, w, 'home', [['portal title', '.portal-title', 4.5], ['portal roman', '.portal-roman', 4.5], ['eyebrow', '.eyebrow', 4.5], ['portal lead', '.portal-lead', 4.5], ['stat chip label (glass)', '.stat-chips .chip', 4.5], ['stat chip number (glass)', '.stat-chips .chip b', 4.5], ['section heading', 'h2.h2', 4.5], ['qual tile title', '.tile-lg .tile-title', 4.5], ['qual tile number', '.tile-lg .tile-num b', 4.5], ['qual tile count text', '.tile-lg .tile-num', 4.5], ['tile sub', '.tile-sub', 4.5], ['body', '.prose li', 4.5], ['header link', '.header-link', 4.5], ['search label', '.code-search label', 4.5], ['primary button', '.btn-primary', 4.5], ['footer', '.site-footer p', 4.5], ['brand name (header glass)', '.brand-name', 4.5], ['brand sub-line (lockup)', '.brand-sub', 4.5]]);
  report[`portal-${w}`] = await page.evaluate(() => { const t = document.querySelector('.portal-title'); const k = document.querySelector('.portal-top .kuma'); const cs = getComputedStyle(t); return { titlePx: parseFloat(cs.fontSize), titleWeight: cs.fontWeight, kumaCount: document.querySelectorAll('main .kuma, .portal-top .kuma').length, kuma: k ? Math.round(k.getBoundingClientRect().width) : 0, tileChips: document.querySelectorAll('.tile-lg .tile-ic').length }; });
  // 2. qualification top — first visit
  await page.goto(B + '/medical/'); await page.waitForSelector('[data-hero][data-state]');
  await shot(page, w, 'qualtop-first');
  await read(page, w, 'qualtop-first', [['page title', '.page-title', 4.5], ['eyebrow', '.eyebrow', 4.5], ['hero title', '.hero h2', 4.5], ['hero sub', '.hero-meta', 4.5], ['hero CTA', '.hero .btn-primary', 4.5], ['tile number', '.tile-num b', 4.5], ['row title', '.row-title', 4.5], ['row sub', '.row-sub', 4.5], [w >= 1024 ? 'nav item' : 'bottom nav item', w >= 1024 ? '.pc-nav a:not([aria-current])' : '.bottom-nav a:not([aria-current])', 4.5], [w >= 1024 ? 'nav current' : 'bottom nav current', w >= 1024 ? '.pc-nav a[aria-current]' : '.bottom-nav a[aria-current]', 4.5], ['qual switch', '.qual-switch summary', 4.5]]);
  // 3. question (unanswered)
  await page.goto(B + urlOf(QID)); await page.waitForSelector('[data-act="answer"]');
  await shot(page, w, 'question');
  await read(page, w, 'question', [['question stem', '.q-stem .para', 4.5], ['question number', '.q-num', 4.5], ['option text', '.opt .opt-body', 4.5], ['option label', '.opt .opt-label', 4.5], ['select instruction', '.counter', 4.5], ['source note', '.pr-body .source-note', 4.5], ['top bar title (floating glass)', '.pr-title', 4.5], ['top bar exit (floating glass)', '.pr-exit', 4.5], ['top bar position', '.pr-pos', 4.5], ['top bar tool (floating glass)', '.pr-tools .icon-btn', 4.5], ['footer main button (disabled, on glass)', '.pr-foot .btn-primary', 4.5], ['footer sub button (on glass)', '.pr-foot .btn-foot-sub', 4.5], ['footer ◀▶ (on glass)', '.pr-foot .btn-nav:not(:disabled)', 4.5]]);
  report[`controls-${w}`] = await page.evaluate(() => { const b = document.querySelector('.pr-foot .btn-cta'); const cs = getComputedStyle(b); return { skip: document.querySelectorAll('[data-act="skip"]').length, skipText: document.body.innerText.includes('スキップ'), reveal: document.querySelectorAll('[data-act="reveal"]').length, cta: { h: Math.round(b.getBoundingClientRect().height), fontSize: parseFloat(cs.fontSize), fontWeight: cs.fontWeight } }; });
  await page.locator('.pr-body .opt').first().click();
  await read(page, w, 'question-selected', [['selected option text (accent face)', '.opt.is-selected .opt-body', 4.5], ['selected option label chip', '.opt.is-selected .opt-label', 4.5], ['option label chip', '.opt:not(.is-selected) .opt-label', 4.5], ['footer main button (enabled, on glass)', '.pr-foot .btn-primary', 4.5]]);
  if (w === 390 || w === 1280) await shot(page, w, 'question-selected', false);
  await page.locator('.pr-body .opt').first().click().catch(() => {});
  // 4. result (correct, with explanation)
  await page.goto(B + urlOf(QID)); await page.waitForSelector('[data-act="answer"]');
  await answer(page, QID, true);
  await page.waitForSelector('.panel-ai').catch(() => {});
  await page.waitForFunction(() => { const i = document.querySelector('.kuma-result'); return i && i.complete; });
  await shot(page, w, 'result');
  await read(page, w, 'result-correct', [['result status', '.res-status', 4.5], ['result cheer line', '.res-cheer', 4.5], ['flame milestone chip', '.chip-fire', 4.5], ['result row key', '.res-k', 4.5], ['result row value', '.res-v', 4.5], ['AI advice text', '.advice-body p', 4.5], ['AI advice heading', '.advice-body .expl-h', 4.5], ['graded option state (correct)', '.opt.st-picked-correct .opt-state', 4.5], ['graded option text (correct face)', '.opt.st-picked-correct .opt-body', 4.5], ['explanation text', '.panel-ai p', 4.5], ['explanation option note', '.panel-ai dd', 4.5], ['AI badge', '.badge-ai', 4.5], ['official badge', '.badge-official', 4.5], ['source note in result', '.pr-result .source-note', 4.5], ['footer next button (on glass)', '.pr-foot .btn-primary', 4.5]]);
  const kuma = await page.evaluate(() => { const i = document.querySelector('.kuma-result'); const r = i.getBoundingClientRect(); const cs = getComputedStyle(i); const st = getComputedStyle(i.parentElement); return { w: Math.round(r.width), h: Math.round(r.height), radius: cs.borderRadius, border: cs.borderTopWidth, wrapRadius: st.borderRadius, src: i.getAttribute('src'), loaded: i.naturalWidth > 0 }; });
  const states = await page.evaluate(() => ({ status: document.querySelector('.res-status').textContent.trim(), optStates: [...document.querySelectorAll('.opt .opt-state')].map((e) => e.textContent.trim()).filter(Boolean) }));
  report[`result-${w}`] = { kuma, states };
  // surface rule (design-language-v4 §3): glass = floating things, opaque = things you read
  report[`surfaces-${w}`] = await page.evaluate(() => {
    const info = (sel) => { const e = document.querySelector(sel); if (!e) return null; const cs = getComputedStyle(e); const a = (cs.backgroundColor.match(/[\d.]+/g) || []).map(Number); return { bf: cs.backdropFilter || cs.webkitBackdropFilter || 'none', alpha: a.length > 3 ? a[3] : (a.length ? 1 : 0) }; };
    return { glass: Object.fromEntries(['.pr-top', '.pr-foot', '.pr-result'].map((s) => [s, info(s)])), opaque: Object.fromEntries(['.qv', '.opt', '.panel-ai', '.res-row'].map((s) => [s, info(s)])) };
  });
  // 4b. result (incorrect) on another question → hero "review" state afterwards
  const q2 = ch.questionIds[1];
  await page.goto(B + urlOf(q2)); await page.waitForSelector('[data-act="answer"]');
  await answer(page, q2, false);
  await page.waitForFunction(() => { const i = document.querySelector('.kuma-result'); return i && i.complete; });
  await shot(page, w, 'result-incorrect');
  await read(page, w, 'result-incorrect', [['result status', '.res-status', 4.5], ['result cheer line', '.res-cheer', 4.5], ['graded option state (wrong)', '.opt.st-picked-wrong .opt-state', 4.5], ['graded option text (wrong face)', '.opt.st-picked-wrong .opt-body', 4.5], ['graded option state (missed)', '.opt.st-missed .opt-state', 4.5], ['result row key', '.res-k', 4.5]]);
  report[`result-incorrect-${w}`] = await page.evaluate(() => ({ status: document.querySelector('.res-status').textContent.trim(), optStates: [...document.querySelectorAll('.opt .opt-state')].map((e) => e.textContent.trim()).filter(Boolean) }));
  // 5. qualification top with history (hero = review, progress card visible, badge)
  await page.goto(B + '/medical/'); await page.waitForSelector('[data-hero][data-state="review"]'); await page.waitForSelector('[data-nav-badge]:not([hidden])', { state: 'attached' });
  await shot(page, w, 'qualtop');
  await read(page, w, 'qualtop', [['hero title', '.hero h2', 4.5], ['hero sub', '.hero-meta', 4.5], ['progress percent', '.prog-pct', 4.5], ['progress heading', '.prog-card .h2', 4.5], ['progress figures', '.prog-fig', 4.5], ['progress number', '.stat-num', 4.5], ['progress rest', '.prog-rest', 4.5], ['progress meta', '.prog-card .meta', 4.5], ['review badge', w >= 1024 ? '.pc-nav .nav-badge' : '.bottom-nav .nav-badge', 4.5]]);
  report[`qualtop-${w}`] = await page.evaluate(() => {
    const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) }; };
    return { hero: r('.hero'), progress: r('.prog-card'), heroState: document.querySelector('.hero').dataset.state, badge: document.querySelector('[data-nav-badge]:not([hidden])')?.textContent };
  });
  // 6. secondary screens
  for (const [name, u, sel] of [['sessions', '/medical/sessions/', '#sess'], ['search', '/medical/search/', '[data-cs-input]'], ['review', '/medical/review/', '.rv-row, .empty'], ['fields', '/medical/fields/', 'h1'], ['data', '/medical/data/', '[data-export]'], ['about', '/about/', 'h1'], ...(hasPharm ? [['pharmacist-top', '/pharmacist/', '[data-hero][data-state]'], ['pharmacist-sessions', '/pharmacist/sessions/', '#sess']] : [])]) {
    await page.goto(B + u); await page.waitForSelector(sel); await page.waitForTimeout(200);
    await shot(page, w, name);
    if (name === 'about') await read(page, w, 'about', [['prose paragraph', '.prose > p', 4.5], ['prose list item', '.prose > ul > li', 4.5]]);
    if (name === 'review') await read(page, w, 'review', [['review mark', '.rv-mark', 4.5], ['review excerpt', '.rv-ex', 4.5], ['tab (selected)', '.tab[aria-selected="true"]', 4.5], ['tab', '.tab[aria-selected="false"]', 4.5]]);
    if (name === 'sessions') await read(page, w, 'sessions', [['segment (checked)', '.seg label:has(input:checked)', 4.5], ['segment', '.seg label:not(:has(input:checked))', 4.5], ['block link', '.blk-links a', 4.5], ['progress text', '.prog-line', 4.5]]);
  }
  // 7. lightbox bar (glass over the dark stage) and result summary
  await page.goto(B + urlOf(QID)); await page.waitForSelector('[data-act="answer"]');
  await answer(page, QID, true); await page.waitForSelector('.panel-ai .tbl-fig');
  await page.locator('.panel-ai .tbl-fig').first().click(); await page.waitForSelector('dialog.lightbox[open]');
  await read(page, w, 'lightbox', [['lightbox bar button (on glass)', 'dialog.lightbox[open] .lb-btn', 4.5]]);
  await shot(page, w, 'lightbox', false);
  await page.keyboard.press('Escape');
  if (w === 390 || w === 1280) {
    await page.goto(B + '/challenge/medical-beginner-10/v1/');
    await page.click('[data-challenge-start]');
    for (let i = 0; i < ch.questionIds.length; i++) {
      await page.waitForSelector(`.qv[data-qid="${ch.questionIds[i]}"]`);
      await answer(page, ch.questionIds[i], i % 3 !== 2);
      await page.click(i === ch.questionIds.length - 1 ? '[data-act="finish"]' : '[data-act="next"]');
    }
    await page.waitForSelector('[data-summary]');
    await page.waitForFunction(() => { const i = document.querySelector('.kuma-sm'); return i && i.complete; });
    await shot(page, w, 'summary');
    await read(page, w, 'summary', [['score number', '.score-n', 4.5], ['score accuracy', '.score-acc', 4.5], ['score accuracy number', '.score-acc strong', 4.5], ['summary heading', '.sum-head .h1', 4.5], ['summary meta', '.sum-head .meta', 4.5], ['summary mark (ok)', '.sum-row.st-ok .sum-mark', 4.5], ['summary mark (ng)', '.sum-row.st-ng .sum-mark', 4.5], ['summary label', '.sum-label', 4.5]]);
  }
  await ctx.close();
}
await browser.close();

// ---- gates ----
const R = report.readability.filter((r) => !r.missing);
const of = report.overflow;
gate(`horizontal overflow: 0 of ${of.length} screen×width measurements (${WIDTHS.join('/')})`, of.every((o) => o.ok), of.filter((o) => !o.ok));
const lowContrast = R.filter((r) => r.contrast < r.floor);
gate(`contrast ≥ floor (4.5:1 text; 3:1 icons) on all ${R.length} measured samples (floating glass measured over white AND #14181E)`, lowContrast.length === 0, lowContrast.map((r) => `${r.screen}@${r.width} ${r.name} ${r.contrast} (${r.color} on ${r.background})`));
const by = (name) => R.filter((r) => r.name === name);
const stem = by('question stem'), expl = by('explanation text'), opt = by('option text');
gate('question stem ≥ 17.5px / line-height ≥ 1.85 at every width', stem.length === WIDTHS.length && stem.every((r) => r.fontSize >= 17.5 && r.lineHeight >= 1.85), stem.map((r) => `${r.width}: ${r.fontSize}px/${r.lineHeight}`));
gate('explanation ≥ 16.5px / line-height ≥ 1.85 at every width', expl.length === WIDTHS.length && expl.every((r) => r.fontSize >= 16.5 && r.lineHeight >= 1.85), expl.map((r) => `${r.width}: ${r.fontSize}px/${r.lineHeight}`));
gate('option text ≥ 16px at every width', opt.length === WIDTHS.length && opt.every((r) => r.fontSize >= 16), opt.map((r) => `${r.width}: ${r.fontSize}px/${r.lineHeight}`));
const small = R.filter((r) => r.fontSize < 12 && !r.name.startsWith('brand sub-line'));
gate('no measured text below 12px (brand lockup sub-line excluded, reported separately)', small.length === 0, small.map((r) => `${r.screen}@${r.width} ${r.name} ${r.fontSize}px`));
const longLines = R.filter((r) => ['question stem', 'explanation text', 'prose paragraph'].includes(r.name) && r.charsPerLine > 46);
gate('line length ≤ 46 chars for question / explanation / prose at every width', longLines.length === 0, longLines.map((r) => `${r.screen}@${r.width} ${r.name} ${r.charsPerLine}`));
const st = WIDTHS.map((w) => [report[`result-${w}`], report[`result-incorrect-${w}`]]);
gate('graded states are not colour-only: status has ○/× + word; graded options carry a text state', st.every(([a, b]) => /○\s*正解/.test(a.states.status) && a.states.optStates.length > 0 && /×\s*不正解/.test(b.status) && b.optStates.length >= 2), { correct: st[0][0].states, incorrect: st[0][1] });
gate('result KUMA: medium (96–128px), no medallion (no radius / border), expression image loaded', WIDTHS.every((w) => { const k = report[`result-${w}`].kuma; return k.w >= 96 && k.w <= 128 && k.radius === '0px' && k.wrapRadius === '0px' && k.border === '0px' && k.loaded && k.src.includes('/expressions-'); }), report['result-390'].kuma);
gate('portal: title 34–44px, KUMA appears once (medium), no initial chips on qualification tiles', WIDTHS.every((w) => { const p = report[`portal-${w}`]; return p.titlePx >= 34 && p.titlePx <= 44 && p.kumaCount === 1 && p.kuma >= 96 && p.tileChips === 0; }), Object.fromEntries(WIDTHS.map((w) => [w, report[`portal-${w}`]])));
gate('desktop (≥1024): hero and progress summary sit side by side; below: stacked', WIDTHS.every((w) => { const q = report[`qualtop-${w}`]; return q.hero && q.progress && (w >= 1024 ? q.hero.y === q.progress.y && q.progress.x > q.hero.x : q.progress.y > q.hero.y); }), Object.fromEntries(WIDTHS.map((w) => [w, report[`qualtop-${w}`]])));
gate('skip control removed: 0 [data-act="skip"] and no 「スキップ」 text on the question screen at every width', WIDTHS.every((w) => report[`controls-${w}`] && report[`controls-${w}`].skip === 0 && report[`controls-${w}`].skipText === false && report[`controls-${w}`].reveal === 1), Object.fromEntries(WIDTHS.map((w) => [w, report[`controls-${w}`]])));
gate('main CTA: ≥52px tall, ≥17px / ≥700', WIDTHS.every((w) => { const c = report[`controls-${w}`]; return c && c.cta.h >= 52 && c.cta.fontSize >= 17 && Number(c.cta.fontWeight) >= 700; }), report['controls-390']?.cta);
gate('surface rule: practice bars + result panel are glass (backdrop-filter, translucent); question / options / explanation are opaque without backdrop-filter', WIDTHS.every((w) => { const x = report[`surfaces-${w}`]; return Object.values(x.glass).every((g) => g && g.bf !== 'none' && g.alpha < 1) && Object.values(x.opaque).every((o) => o && o.bf === 'none' && o.alpha === 1); }), report['surfaces-390']);
gate('no uncaught page errors', pageErrors.length === 0, pageErrors.slice(0, 5));
report.finishedAt = new Date().toISOString();
report.summary = { pass: report.gates.filter((g) => g.pass).length, fail: report.gates.filter((g) => !g.pass).length, screenshots: of.length };
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 1));
console.log(`\n${report.summary.pass} gates passed, ${report.summary.fail} failed; ${of.length} screenshots → ${OUT}`);
process.exit(report.summary.fail ? 1 : 0);
