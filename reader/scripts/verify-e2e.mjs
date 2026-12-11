#!/usr/bin/env node
// End-to-end verification against the built site served locally (default http://127.0.0.1:4321).
// Usage: node scripts/verify-e2e.mjs [baseUrl]
// Writes reader/verify-report.json. Uses playwright chromium (devDependency).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import sharp from 'sharp';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const READER = path.resolve(HERE, '..');
const SD = process.env.GASHIN_SITE_DATA || path.resolve(READER, '..', 'site-data');
const B = process.argv[2] || 'http://127.0.0.1:4321';
const SHOTS = process.env.GASHIN_VERIFY_SHOTS || path.join(READER, '.cache', 'verify-shots');
const REPORT = process.env.GASHIN_VERIFY_REPORT || path.join(READER, 'verify-report.json');
fs.mkdirSync(SHOTS, { recursive: true });
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const report = { base: B, startedAt: new Date().toISOString(), checks: [], responsive: [] };
const check = (name, pass, detail) => { report.checks.push({ name, pass: !!pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''}`); };
const urlOf = (qid) => { const m = /^([a-z-]+)-(\d+)-([A-Za-z]+)-(\d{3})$/.exec(qid); return `/${m[1]}/q/${m[2]}-${m[3]}-${m[4]}/`; };

// ---------- pick test questions from site-data ----------
const man = readJson(path.join(SD, 'publish-manifest.json'));
const Q = {}; const G = {}; const ST = {};
for (const [qual, qm] of Object.entries(man.qualifications)) for (const s of qm.sessions.filter((s) => s.status === 'published')) {
  for (const q of readJson(path.join(SD, s.questionsFile)).questions) Q[q.id] = q;
  Object.assign(G, readJson(path.join(SD, s.gradingFile)).questions);
  Object.assign(ST, readJson(path.join(SD, s.stimuliFile)).stimuli);
}
const allBlocks = (q) => [...q.content, ...q.options.flatMap((o) => o.blocks)];
const noFig = (q) => !allBlocks(q).some((b) => b.type === 'figure');
const ids = Object.keys(Q).sort();
const ch = readJson(path.join(SD, 'challenges/medical-beginner-10/v1.json'));
const qCorrect = ch.questionIds[0];
const qWrong = ch.questionIds[1];
const qMulti = ids.find((id) => id.startsWith('medical-120') && Q[id].response.selectCount === 2 && noFig(Q[id]) && !Q[id].stimulusId && G[id].grading.type === 'exact_set');
const numerics = ids.filter((id) => G[id]?.grading.type === 'exact_numeric');
const qNum = numerics.find((id) => id.startsWith('medical') && G[id].grading.answerValuePrinted.startsWith('0')) || numerics.find((id) => id.startsWith('medical')) || numerics[0];
const qWithheld = ids.find((id) => allBlocks(Q[id]).some((b) => b.type === 'figure' && b.linkStatus !== 'resolved'));
const qFigure = ids.find((id) => id.startsWith('medical-113') && allBlocks(Q[id]).some((b) => b.type === 'figure' && b.linkStatus === 'resolved'));
const qStrip = ids.find((id) => id.startsWith('dentist') && allBlocks(Q[id]).some((b) => b.type === 'figure' && (b.assetFiles || []).some((f) => f.includes('-stitched'))));
const qMultiFig = ids.find((id) => Q[id].content.filter((b) => b.type === 'figure' && b.linkStatus === 'resolved').length >= 2);
const stim = Object.values(ST).find((s) => s.layout === 'reference' && s.appliesTo[0].startsWith('medical-120'));
const qOrder = ids.find((id) => G[id]?.grading.type === 'exact_sequence');
const qTable = ids.find((id) => Q[id].content.some((b) => b.type === 'table' && b.optionRows && (b.rows || []).length > 0));
report.picked = { qCorrect, qWrong, qMulti, qNum, qWithheld, qFigure, qStrip, qMultiFig, stimulus: stim?.id, qOrder, qTable };
console.log('picked', report.picked);

const browser = await chromium.launch();
const httpCredentials = process.env.GASHIN_STAGING_PASS ? {
  username: process.env.GASHIN_STAGING_USER || 'gashin',
  password: process.env.GASHIN_STAGING_PASS,
  origin: new URL(B).origin,
} : undefined;
const ctx = await browser.newContext({ httpCredentials, viewport: { width: 390, height: 844 }, acceptDownloads: true });
const page = await ctx.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
page.on('dialog', (d) => d.accept());
const gradingRequests = [];
page.on('request', (r) => { if (r.url().includes('/grading/')) gradingRequests.push({ url: r.url(), t: Date.now() }); });

async function choose(labels) {
  // click the option row (label) like a user; table-option rows via their label cell
  for (const l of labels) {
    const row = page.locator(`.pr-body .opt[data-label="${l}"], .pr-body tr.opt-tr[data-label="${l}"] .opt-tr-label`).first();
    await row.scrollIntoViewIfNeeded();
    await row.click();
  }
}
const otherLabel = (id, notIn) => Q[id].options.map((o) => o.label).find((l) => !notIn.includes(l));
async function idbRecords(qual) {
  return page.evaluate((qual) => new Promise((res, rej) => {
    const r = indexedDB.open(`gashin-history-${qual}`, 1);
    r.onsuccess = () => {
      const out = {}; const t = r.result.transaction('records', 'readonly');
      const c = t.objectStore('records').openCursor();
      c.onsuccess = () => { const cur = c.result; if (cur) { out[cur.key] = cur.value; cur.continue(); } };
      t.oncomplete = () => res(out);
    };
    r.onerror = () => rej(r.error);
  }), qual);
}

// 1. correct answer
{
  const before = gradingRequests.length;
  await page.goto(B + urlOf(qCorrect));
  await page.waitForSelector('[data-act="answer"]');
  const leakBefore = gradingRequests.length - before;
  await choose(G[qCorrect].grading.answerLabels);
  await page.click('[data-act="answer"]');
  await page.waitForSelector('.res-status');
  const status = await page.textContent('.res-status');
  const badge = await page.locator('.pr-result .badge-official').count();
  check('question page: correct answer → 正解 + 公式原本照合済み badge', /○\s*正解/.test(status) && badge > 0 && leakBefore === 0, { status: status.trim(), badge, gradingFetchesBeforeAnswer: leakBefore });
  await page.screenshot({ path: path.join(SHOTS, 'correct.png'), fullPage: true });
  // UI round 2 — Item 1: KUMA images have rounded corners
  const radius = await page.evaluate(() => getComputedStyle(document.querySelector('.kuma-result')).borderRadius);
  check('KUMA radius: .kuma-result has rounded corners after answering', radius && radius !== '0px', { borderRadius: radius });
}
// 1b. explanation pilot (medical-120-D-023: summary + options + AI ADVICE +
// yomimono + a structured table; label 「AI生成」 only, no review status text)
{
  const qid = 'medical-120-D-023';
  await page.goto(B + urlOf(qid));
  await page.waitForSelector('[data-act="answer"]');
  await choose(G[qid].grading.answerLabels);
  await page.click('[data-act="answer"]');
  await page.waitForSelector('.panel-ai');
  const panel = await page.locator('.panel-ai').innerText();
  // UI round 2 — Item 7: tables are build-time SVG figures (no horizontal scroll), tap → lightbox
  const svgs = await page.locator('.panel-ai .expl-table svg').count();
  const textAlt = await page.locator('.panel-ai .expl-table details.expl-table-text table').count();
  const kuma = await page.locator('.panel-ai .kuma-teaching').count();
  const fit = await page.evaluate(() => { const f = document.querySelector('.expl-table'); const sv = f?.querySelector('svg'); return f && sv ? { fig: Math.round(f.getBoundingClientRect().width), svg: Math.round(sv.getBoundingClientRect().width), scrollW: f.scrollWidth, clientW: f.clientWidth } : null; });
  await page.locator('.panel-ai .expl-table').first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(SHOTS, 'expl-table.png') });
  await page.locator('.panel-ai .tbl-fig').first().click();
  await page.waitForSelector('dialog.lightbox[open]');
  const lbSvg = await page.locator('dialog.lightbox[open] .lb-img svg').count();
  const navHidden = await page.evaluate(() => getComputedStyle(document.querySelector('dialog.lightbox [data-nav="prev"]')).display === 'none' && (() => { const c = document.querySelector('dialog.lightbox .lb-close').getBoundingClientRect(); return c.right <= innerWidth && c.left >= 0; })());
  await page.screenshot({ path: path.join(SHOTS, 'expl-table-lightbox.png') });
  await page.keyboard.press('Escape');
  check('explanation pilot: 要旨/選択肢解説/AI ADVICE/読み物/表 render with AI生成 label only; tables are SVG figures + text <details>; tap opens lightbox with the SVG',
    panel.includes('要旨') && panel.includes('選択肢ごとの解説') && panel.includes('AI ADVICE') && panel.includes('読み物')
    && panel.includes('AI生成') && svgs >= 1 && textAlt >= 1 && lbSvg === 1 && navHidden && kuma >= 1
    && fit && fit.scrollW <= fit.clientW && fit.svg <= fit.fig
    && !/査読/.test(panel) && !panel.includes('AI生成・AI検証'),
    { svgFigures: svgs, textTables: textAlt, lightboxSvg: lbSvg, lightboxNavHidden: navHidden, fit, kuma, head: panel.slice(0, 80) });
  await page.screenshot({ path: path.join(SHOTS, 'explanation-pilot.png'), fullPage: true });
  // V4.3: 読み物 reads as an openable disclosure — native <details>, ≥52px full-width summary,
  // a trailing 「開く」/「閉じる」 state word + a chevron that turns, a visibly different open face
  const discState = () => page.evaluate(() => {
    const d = document.querySelector('.panel-ai details.expl-yomi');
    if (!d) return null;
    const s = d.querySelector(':scope > summary'), ctl = s.querySelector('.disc-ctl'), chev = s.querySelector('.disc-chev'), body = d.querySelector(':scope > .disc-body');
    const sr = s.getBoundingClientRect(), dr = d.getBoundingClientRect();
    return { open: d.open, h: Math.round(sr.height), fullWidth: Math.abs(sr.width - dr.width) <= 1, label: getComputedStyle(ctl, '::before').content,
      chev: getComputedStyle(chev).transform, face: getComputedStyle(d).boxShadow.slice(0, 60),
      // closed <details> content keeps a layout rect in Chromium (content-visibility), so
      // visibility must be asked directly rather than inferred from the rect height
      bodyVisible: !!body && body.checkVisibility({ contentVisibilityAuto: true, opacityProperty: true, visibilityProperty: true }),
      marker: getComputedStyle(s).listStyleType, ariaHidden: ctl.getAttribute('aria-hidden') };
  });
  await page.locator('.panel-ai details.expl-yomi > summary').scrollIntoViewIfNeeded();
  const closed = await discState();
  await page.screenshot({ path: path.join(SHOTS, 'yomi-closed.png') });
  await page.locator('.panel-ai details.expl-yomi > summary').click();
  await page.waitForTimeout(350);
  const opened = await discState();
  await page.screenshot({ path: path.join(SHOTS, 'yomi-open.png') });
  await page.locator('.panel-ai details.expl-yomi > summary').focus();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(350);
  const reclosed = await discState();
  const tableDisc = await page.evaluate(() => { const s = document.querySelector('.panel-ai details.expl-table-text > summary'); return s ? { h: Math.round(s.getBoundingClientRect().height), label: getComputedStyle(s.querySelector('.disc-ctl'), '::before').content } : null; });
  check('読み物 disclosure: ≥52px full-width summary, 「開く」→「閉じる」 state word, chevron turns, open face differs, body only when open, keyboard toggles; 表をテキストで読む has the same cues (≥44px)',
    !!closed && !!opened && !!reclosed && closed.open === false && closed.h >= 52 && closed.fullWidth && closed.label.includes('開く') && closed.ariaHidden === 'true'
    && !closed.bodyVisible && opened.open === true && opened.bodyVisible && opened.label.includes('閉じる') && opened.chev !== closed.chev && opened.face !== closed.face
    && reclosed.open === false && reclosed.label.includes('開く') && !!tableDisc && tableDisc.h >= 44 && tableDisc.label.includes('開く'),
    { closed, opened, reclosed, tableDisc });
}
// 2. incorrect answer
{
  await page.goto(B + urlOf(qWrong));
  await page.waitForSelector('[data-act="answer"]');
  const wrong = otherLabel(qWrong, G[qWrong].grading.answerLabels);
  await choose([wrong]);
  await page.click('[data-act="answer"]');
  await page.waitForSelector('.res-status');
  const status = await page.textContent('.res-status');
  const official = await page.locator('.res-row', { hasText: '公式正答' }).textContent();
  check('incorrect answer → 不正解 + official answer shown', /×\s*不正解/.test(status) && official.includes(G[qWrong].grading.answerLabels.join(', ')), { status: status.trim(), official: official.trim(), chose: wrong });
}
// 3. multi-select
{
  await page.goto(B + urlOf(qMulti));
  await page.waitForSelector('[data-act="answer"]');
  const ans = G[qMulti].grading.answerLabels;
  const btn = page.locator('[data-act="answer"]');
  const d0 = await btn.isDisabled();
  await choose([ans[0]]);
  const d1 = await btn.isDisabled();
  const counter1 = (await page.textContent('[data-counter]')).trim();
  await choose([ans[1]]);
  const d2 = await btn.isDisabled();
  const extra = otherLabel(qMulti, ans);
  await choose([extra]);
  const d3 = await btn.isDisabled();
  await choose([extra]); // toggles it off again
  await btn.click();
  await page.waitForSelector('.res-status');
  const status = await page.textContent('.res-status');
  const states = await page.locator('.opt .opt-state').allTextContents();
  check('multi-select: disabled until count matches (0/1/3 disabled, 2 enabled), counter shows あとN個選択, then grades', d0 && d1 && !d2 && d3 && /あと1個選択/.test(counter1) && /正解/.test(status), { qid: qMulti, disabled: { zero: d0, one: d1, two: d2, three: d3 }, counter1, status: status.trim(), optionStates: states });
}
// 4. numeric with leading zero via keypad
{
  await page.goto(B + urlOf(qNum));
  await page.waitForSelector('[data-keypad]');
  const want = G[qNum].grading.answerValuePrinted;
  for (const d of want) await page.click(`[data-key="${d}"]`);
  const cells = await page.locator('.pr-body .q-stem [data-answer-grid] .cell, .pr-body > [data-answer-grid] .cell').allTextContents();
  await page.click('[data-act="answer"]');
  await page.waitForSelector('.res-status');
  const status = await page.textContent('.res-status');
  const rec = (await idbRecords('medical'))[qNum];
  check('numeric: keypad entry keeps leading zero, graded as printed string, history stores string', /正解/.test(status) && cells.join('') === want && JSON.stringify(rec?.lastAnswer) === JSON.stringify([want]), { qid: qNum, printed: want, cells, status: status.trim(), lastAnswer: rec?.lastAnswer });
  await page.screenshot({ path: path.join(SHOTS, 'numeric.png'), fullPage: true });
}
// 4b. physical keyboard numeric
{
  await page.goto(B + urlOf(qNum));
  await page.waitForSelector('[data-keypad]');
  const want = G[qNum].grading.answerValuePrinted;
  await page.keyboard.type(want);
  const cells = await page.locator('[data-answer-grid] .cell').first().textContent();
  check('numeric: physical keyboard accepted', cells === want[0], { first: cells });
}
// 5. withheld figure
if (qWithheld) {
  await page.goto(B + urlOf(qWithheld));
  await page.waitForSelector('.qv');
  const panel = await page.locator('.fig-panel').allTextContents();
  const broken = await page.evaluate(() => [...document.images].filter((i) => i.complete && i.naturalWidth === 0).map((i) => i.src));
  check('withheld/missing figure → explicit 非公表 panel, no broken image', panel.some((t) => t.includes('公式資料で非公表')) && broken.length === 0, { qid: qWithheld, panel, broken });
} else check('withheld/missing figure → explicit panel', false, 'no published question with a non-resolved figure was found');
// 5b. resolved figure + lightbox; stitched strip figure (dentist: tiles stitched to ONE WebP)
for (const [label, qid] of [['resolved figure (medical-113, via join-map)', qFigure], ['stitched figure (dentist, single WebP)', qStrip]]) {
  if (!qid) { check(label, false, 'none found'); continue; }
  await page.goto(B + urlOf(qid));
  await page.waitForSelector('.qv');
  await page.evaluate(async () => { for (const i of document.images) { i.loading = 'eager'; } await new Promise((r) => setTimeout(r, 1500)); });
  const imgs = await page.evaluate(() => [...document.querySelectorAll('.fig img')].map((i) => ({ ok: i.complete && i.naturalWidth > 0, h: i.naturalHeight, src: i.getAttribute('src') })));
  await page.locator('a[data-lightbox]').first().click();
  const lb = await page.locator('dialog.lightbox[open] .lb-img img').count();
  await page.keyboard.press('Escape');
  const stitchedOk = label.startsWith('resolved') || (imgs.length === 1 && imgs[0].src.includes('-stitched') && imgs[0].h > 1000);
  check(`${label}: images load, lightbox opens`, imgs.length > 0 && imgs.every((i) => i.ok) && lb > 0 && stitchedOk, { qid, images: imgs.length, broken: imgs.filter((i) => !i.ok).map((i) => i.src).slice(0, 5), lightboxImages: lb, printFiles: imgs.filter((i) => i.src.includes('-print')).length });
}
// 5c. Package C: lightbox prev/next across a question's figures; badge at heading; R2 asset host
if (qMultiFig) {
  await page.goto(B + urlOf(qMultiFig));
  await page.waitForSelector('.qv');
  const badge = await page.locator('.q-head .badge-official').textContent().catch(() => '');
  const hosts = await page.evaluate(() => [...document.querySelectorAll('.fig img')].map((i) => new URL(i.src).host));
  await page.locator('a[data-lightbox]').first().click();
  await page.waitForSelector('dialog.lightbox[open]');
  const c1 = (await page.locator('.lb-count').textContent()).trim();
  const src1 = await page.locator('dialog.lightbox .lb-img img').first().getAttribute('src');
  await page.locator('[data-nav="next"]').click();
  const c2 = (await page.locator('.lb-count').textContent()).trim();
  const src2 = await page.locator('dialog.lightbox .lb-img img').first().getAttribute('src');
  await page.keyboard.press('Escape');
  check('lightbox: prev/next moves between figures of the question; badge at heading; images served from assets host',
    /公式原本照合済み/.test(badge || '') && /^1 \//.test(c1) && /^2 \//.test(c2) && src1 !== src2 && hosts.length > 0 && hosts.every((h) => h === 'assets.gashin.slophilia.com'),
    { qid: qMultiFig, badge: (badge || '').trim(), counts: [c1, c2], hosts: [...new Set(hosts)] });
  await page.screenshot({ path: path.join(SHOTS, 'lightbox-nav.png'), fullPage: true });
} else check('lightbox navigation (Package C)', false, 'no question with >=2 resolved figures found');
// 6. stimulus group
if (stim) {
  const follower = stim.panelFor[0];
  await page.goto(B + urlOf(follower));
  await page.waitForSelector('.qv');
  const panel = await page.locator('details.stim').count();
  const chips = await page.locator('details.stim .chip-q').allTextContents();
  const target = stim.appliesTo.find((id) => id !== follower);
  await page.locator('details.stim summary').click();
  await page.locator(`details.stim .chip-q[data-qid="${target}"]`).click();
  await page.waitForURL(B + urlOf(target));
  const cur = await page.locator('.chip-q.is-current').first().textContent();
  check('stimulus group: panel shown on follower, chips navigate within group', panel === 1 && chips.length === stim.appliesTo.length && page.url().endsWith(urlOf(target)), { stimulus: stim.id, follower, chips, navigatedTo: page.url().replace(B, ''), currentChip: cur });
  await page.screenshot({ path: path.join(SHOTS, 'stimulus.png'), fullPage: true });
}
// 6b. ordering (dentist exact_sequence)
if (qOrder) {
  await page.goto(B + urlOf(qOrder));
  await page.waitForSelector('[data-act="answer"]');
  const seq = G[qOrder].grading.answerSequence;
  await choose(seq);
  const badges = await page.locator('.opt-order').allTextContents();
  await page.click('[data-act="answer"]');
  await page.waitForSelector('.res-status');
  check('ordering question (exact_sequence): tap order → graded', /正解/.test(await page.textContent('.res-status')), { qid: qOrder, seq, badges });
}
// 6c. table optionRows
if (qTable) {
  await page.goto(B + urlOf(qTable));
  await page.waitForSelector('tr.opt-tr');
  const lab = G[qTable].grading.answerLabels?.[0] || 'a';
  await page.locator(`tr.opt-tr[data-label="${lab}"] td`).first().click();
  const sel = await page.locator(`tr.opt-tr[data-label="${lab}"]`).getAttribute('class');
  check('optionRows table: row tap selects', /is-selected/.test(sel || ''), { qid: qTable, cls: sel });
}

// 7. mock mode: no grading fetch before final submit
{
  await page.goto(B + '/medical/sessions/');
  await page.locator('input[name="mode"][value="mock"]').check({ force: true });
  const before = gradingRequests.length;
  await page.locator('#s120 .blk-links a', { hasText: 'F' }).click();
  await page.waitForSelector('[data-timer]');
  const run = await page.evaluate(() => JSON.parse(localStorage.getItem('gashin:medical:run')));
  // answer the first 3 questions (first option / digits), move with 次へ
  for (let i = 0; i < 3; i++) {
    const q = Q[run.qids[i]];
    if (q.response.type === 'numeric') { await page.click('[data-key="1"]'); }
    else { const n = q.response.selectCount || 1; await choose(q.options.slice(0, n).map((o) => o.label)); }
    await page.click('[data-act="next"]');
    await page.waitForSelector(`.qv[data-qid="${run.qids[i + 1]}"]`);
  }
  const timer = await page.textContent('[data-timer]');
  const timerSane = /^\d\d:\d\d$/.test(timer.trim()) && Number(timer.trim().slice(0, 2)) < 10;
  const resultsVisible = await page.locator('.res-status').count();
  const fetchedBefore = gradingRequests.length - before;
  await page.locator('.pr-top [data-act="submit"]').click();
  await page.waitForSelector('[data-summary]');
  const fetchedAfter = gradingRequests.length - before;
  const score = await page.textContent('[data-score]');
  const rows = await page.locator('.sum-row').count();
  const recs = await idbRecords('medical');
  const recorded = run.qids.slice(0, 3).filter((id) => recs[id]).length;
  check('mock mode: no grading fetch / no feedback before submit; summary after submit; history for answered', fetchedBefore === 0 && resultsVisible === 0 && fetchedAfter >= 1 && rows === run.qids.length && recorded === 3 && timerSane,
    { block: '120-F', questions: run.qids.length, gradingFetchesBeforeSubmit: fetchedBefore, gradingFetchesAfterSubmit: fetchedAfter, feedbackElementsBeforeSubmit: resultsVisible, timer, score, summaryRows: rows, historyRecordsForAnswered: recorded });
  await page.screenshot({ path: path.join(SHOTS, 'mock-summary.png'), fullPage: true });
}

// 8. history shape + export file
{
  const recs = await idbRecords('medical');
  const keys = ['lastAnswer', 'lastResult', 'attempts', 'correctCount', 'bookmarked', 'updatedAt'];
  const shapeOk = Object.values(recs).every((r) => keys.every((k) => k in r) && Object.keys(r).length === keys.length && Array.isArray(r.lastAnswer) && r.lastAnswer.every((x) => typeof x === 'string') && ['correct', 'incorrect', 'excluded', 'all_correct', null].includes(r.lastResult));
  await page.goto(B + '/medical/data/');
  await page.waitForSelector('[data-export]');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-export]')]);
  const fp = path.join(SHOTS, dl.suggestedFilename());
  await dl.saveAs(fp);
  const ex = readJson(fp);
  const topOk = ex.format === 'gashin-history' && ex.schemaVersion === 1 && ex.qualificationId === 'medical' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/.test(ex.exportedAt) && typeof ex.records === 'object';
  const recOk = Object.values(ex.records).every((r) => keys.every((k) => k in r));
  check('history (IndexedDB) records follow spec §6; export file matches §6 shape', shapeOk && topOk && recOk && Object.keys(ex.records).length === Object.keys(recs).length,
    { idbRecords: Object.keys(recs).length, exportFile: dl.suggestedFilename(), topLevelKeys: Object.keys(ex), sample: Object.entries(ex.records)[0] });
  report.exportSample = { ...ex, records: Object.fromEntries(Object.entries(ex.records).slice(0, 3)) };
  // import validation: broken file is rejected without touching data
  await page.setInputFiles('[data-file]', { name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ format: 'gashin-history', schemaVersion: 99, qualificationId: 'medical', records: {} })) });
  const msg = await page.textContent('[data-import-msg]');
  await page.setInputFiles('[data-file]', fp);
  await page.waitForSelector('[data-import-choice]:not([hidden])');
  await page.click('[data-merge]');
  await page.waitForSelector('[data-import-msg].msg-ok');
  const msg2 = await page.textContent('[data-import-msg]');
  check('import: newer-version file rejected with reason; valid file merges', /読み込めません/.test(msg) && /統合しました/.test(msg2), { reject: msg.trim(), merge: msg2.trim() });
}

// 9. challenge
{
  await page.goto(B + '/challenge/medical-beginner-10/v1/');
  await page.click('[data-challenge-start]');
  await page.waitForSelector('[data-act="answer"]');
  const run = await page.evaluate(() => JSON.parse(localStorage.getItem('gashin:medical:run')));
  const same = JSON.stringify(run.qids) === JSON.stringify(ch.questionIds);
  for (let i = 0; i < run.qids.length; i++) {
    const id = run.qids[i];
    const ans = i % 3 === 2 ? [otherLabel(id, G[id].grading.answerLabels)] : G[id].grading.answerLabels;
    await choose(ans);
    await page.click('[data-act="answer"]');
    await page.waitForSelector('.res-status');
    await page.click(i === run.qids.length - 1 ? '[data-act="finish"]' : '[data-act="next"]');
    if (i < run.qids.length - 1) await page.waitForSelector(`.qv[data-qid="${run.qids[i + 1]}"]`);
  }
  await page.waitForSelector('[data-summary]');
  const score = await page.textContent('[data-score]');
  const post = await page.textContent('[data-post-text]');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-act="share-image"]')]);
  const fp = path.join(SHOTS, 'share.png');
  await dl.saveAs(fp);
  const meta = await sharp(fp).metadata();
  // KUMA region (drawn at bottom-right 240×240): must not be flat background
  const region = await sharp(await sharp(fp).extract({ left: 1200 - 240 - 64, top: 630 - 240 - 48, width: 240, height: 240 }).toBuffer()).stats();
  const bg = await sharp(await sharp(fp).extract({ left: 600, top: 470, width: 200, height: 40 }).toBuffer()).stats();
  const kumaVar = region.channels.reduce((t, c) => t + c.stdev, 0) / 3;
  check('challenge: same 10 questions; result screen; share PNG 1200×630 with KUMA; post text has versioned URL',
    same && meta.width === 1200 && meta.height === 630 && meta.format === 'png' && kumaVar > 20 && post.includes('https://gashin.slophilia.com/challenge/medical-beginner-10/v1/') && /7\/10問正解/.test(post),
    { sameQuestions: same, score, post: post.trim(), png: { width: meta.width, height: meta.height, format: meta.format, bytes: fs.statSync(fp).size }, kumaRegionStdev: +kumaVar.toFixed(1), flatBackgroundStdev: +(bg.channels.reduce((t, c) => t + c.stdev, 0) / 3).toFixed(1) });
  await page.screenshot({ path: path.join(SHOTS, 'challenge-summary.png'), fullPage: true });
}

// 10. review list
{
  await page.goto(B + '/medical/review/');
  await page.waitForSelector('.rv-row, .empty');
  const wrongIds = await page.locator('.rv-row').evaluateAll((as) => as.map((a) => a.dataset.qid));
  const lastWrong = ch.questionIds[2];
  check('review: wrong question listed under 誤答', wrongIds.includes(lastWrong), { wrongCount: wrongIds.length, expected: lastWrong, listed: wrongIds.includes(lastWrong) });
  await page.locator(`.rv-row[data-qid="${lastWrong}"]`).click();
  await page.waitForSelector('.review-note');
  const prevAns = await page.locator('.res-row', { hasText: 'あなたの解答' }).textContent();
  await page.click('[data-act="retry"]');
  await page.waitForSelector('[data-act="answer"]');
  const fresh = await page.locator('.res-status').count();
  check('review display: previous + official answer, もう一度解く resets', fresh === 0 && prevAns.length > 0, { previous: prevAns.trim() });
  // dashboard progress
  await page.goto(B + '/medical/');
  await page.waitForSelector('[data-progress]:not([hidden])');
  const solved = await page.textContent('[data-solved]');
  const acc = await page.textContent('[data-acc]');
  check('dashboard: progress from history', Number(solved) > 0, { solved, accuracy: acc });
}

// 10b. JavaScript disabled: question text, options and source readable from static HTML
{
  const njs = await browser.newContext({ httpCredentials, javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  const p3 = await njs.newPage();
  const qid = qMulti;
  await p3.goto(B + urlOf(qid));
  const stemOk = await p3.locator('.q-stem').innerText();
  const opts = await p3.locator('.opt .opt-body').allInnerTexts();
  const src = await p3.locator('.source-note').count();
  const firstPara = Q[qid].content.find((b) => b.type === 'paragraph').text;
  const html = await p3.content();
  const gradingKeys = ['answerLabels', 'answerValuePrinted', 'acceptedLabelSets', 'answerSequence', '"grading"'].filter((k) => html.includes(k));
  check('JS disabled: question text + options + source readable; no grading keys in HTML', stemOk.includes(firstPara.slice(0, 20)) && opts.length === Q[qid].options.length && src === 1 && gradingKeys.length === 0, { qid, options: opts.length, gradingKeysInHtml: gradingKeys });
  await njs.close();
}

// ---------- UI round 2 checks ----------
async function idbSafe(p, qual) {
  // never create the DB from the test (an empty v1 DB without the store would break the app)
  return p.evaluate(async (qual) => {
    const dbs = indexedDB.databases ? await indexedDB.databases() : [];
    if (!dbs.some((d) => d.name === `gashin-history-${qual}`)) return {};
    return new Promise((res, rej) => {
      const r = indexedDB.open(`gashin-history-${qual}`);
      r.onsuccess = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains('records')) { db.close(); res({}); return; }
        const out = {}; const t = db.transaction('records', 'readonly');
        const c = t.objectStore('records').openCursor();
        c.onsuccess = () => { const cur = c.result; if (cur) { out[cur.key] = cur.value; cur.continue(); } };
        t.oncomplete = () => { db.close(); res(out); };
      };
      r.onerror = () => rej(r.error);
    });
  }, qual);
}
// 12. 解答だけ見る / prev-next side buttons; the skip control is gone in V3 (fresh browser context)
{
  const c2 = await browser.newContext({ httpCredentials, viewport: { width: 390, height: 844 } });
  const p = await c2.newPage();
  p.on('pageerror', (e) => pageErrors.push(e.message));
  p.on('dialog', (d) => d.accept());
  const gr = [];
  p.on('request', (r) => { if (r.url().includes('/grading/')) gr.push(r.url()); });
  await p.goto(B + '/medical/sessions/');
  await p.locator('#s120 .blk-links a', { hasText: 'A' }).first().click();
  await p.waitForSelector('[data-act="reveal"]');
  const run0 = await p.evaluate(() => JSON.parse(localStorage.getItem('gashin:medical:run')));
  const [q0, q1] = run0.qids;
  await p.waitForSelector(`.qv[data-qid="${q0}"]`);
  const ctl = { skipControls: await p.locator('[data-act="skip"]').count(), skipText: (await p.locator('body').innerText()).includes('スキップ'), reveal: await p.locator('[data-act="reveal"]').innerText(), prevDisabled: await p.locator('[data-act="pnav-prev"]').isDisabled(), prevLabel: await p.locator('[data-act="pnav-prev"]').getAttribute('aria-label'), nextLabel: await p.locator('[data-act="pnav-next"]').getAttribute('aria-label') };
  const navBox = await p.locator('[data-act="pnav-next"]').boundingBox();
  await p.screenshot({ path: path.join(SHOTS, 'footer-390.png') });
  await p.click('[data-act="pnav-next"]');
  await p.waitForSelector(`.qv[data-qid="${q1}"]`);
  const gAfterSkip = gr.length;
  const recs1 = await idbSafe(p, 'medical');
  const run1 = await p.evaluate(() => JSON.parse(localStorage.getItem('gashin:medical:run')));
  check('no skip control (V3): ▶ moves to the next question without answering — 0 grading requests, no IndexedDB record, no run.results entry',
    gAfterSkip === 0 && !recs1[q0] && !run1.results[q0] && run1.index === 1 && ctl.skipControls === 0 && !ctl.skipText && /解答だけ見る/.test(ctl.reveal) && ctl.prevDisabled && ctl.prevLabel === '前の問題' && ctl.nextLabel === '次の問題' && navBox.width >= 48 && navBox.height >= 48,
    { from: q0, to: q1, gradingRequests: gAfterSkip, idbRecord: !!recs1[q0], runResult: !!run1.results[q0], controls: ctl, nextButtonBox: navBox });
  // 解答だけ見る on the 2nd question
  const gBefore = gr.length;
  await p.click('[data-act="reveal"]');
  await p.waitForSelector('.res-status');
  const gAfterReveal = gr.length - gBefore;
  const status = (await p.textContent('.res-status')).trim();
  const official = await p.locator('.res-row', { hasText: '公式正答' }).count();
  const yours = await p.locator('.res-row', { hasText: 'あなたの解答' }).count();
  const note = await p.locator('.view-only-note').textContent().catch(() => '');
  const subGone = await p.locator('[data-act="skip"], [data-act="reveal"]').count();
  const mainAct = await p.locator('.pr-foot-c [data-act]').last().getAttribute('data-act');
  await p.waitForTimeout(300);
  const recs2 = await idbSafe(p, 'medical');
  const run2 = await p.evaluate(() => JSON.parse(localStorage.getItem('gashin:medical:run')));
  await p.screenshot({ path: path.join(SHOTS, 'reveal-390.png'), fullPage: true });
  check('解答だけ見る: the tap is the only grading fetch; official answer shown; view-only note; NO history record / run.results',
    gAfterReveal === 1 && gBefore === 0 && official === 1 && yours === 0 && (note || '').includes('解答だけを表示しています。この問題は未回答として扱われ、履歴には記録されません。') && !recs2[q1] && !run2.results[q1] && subGone === 0 && mainAct === 'next',
    { qid: q1, gradingRequestsBeforeTap: gBefore, gradingRequestsCausedByTap: gAfterReveal, status, officialRow: official, yourAnswerRow: yours, note: (note || '').trim(), idbRecord: !!recs2[q1], runResult: !!run2.results[q1], mainAction: mainAct });
  // prev / next side buttons: move without answering
  const gNav = gr.length;
  await p.click('[data-act="pnav-prev"]');
  await p.waitForSelector(`.qv[data-qid="${q0}"]`);
  const backUnanswered = (await p.locator('[data-act="answer"]').count()) === 1 && (await p.locator('.res-status').count()) === 0;
  await p.click('[data-act="pnav-next"]');
  await p.waitForSelector(`.qv[data-qid="${q1}"]`);
  const fwdUnanswered = (await p.locator('[data-act="answer"]').count()) === 1;
  const recs3 = await idbSafe(p, 'medical');
  const idLine = (await p.textContent('[data-qid-text]')).trim();
  check('prev/next side buttons (◀/▶): navigate without answering or recording; questions stay 未解答',
    backUnanswered && fwdUnanswered && gr.length === gNav && Object.keys(recs3).length === 0 && idLine === q1,
    { idLine, back: q0, forward: q1, backUnanswered, fwdUnanswered, gradingRequestsDuringNav: gr.length - gNav, idbRecords: Object.keys(recs3).length });
  // footer must not hide content at 390px: last content line sits above the fixed footer when scrolled to the bottom
  await p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await p.waitForTimeout(200);
  const clr = await p.evaluate(() => {
    const foot = document.querySelector('.pr-foot').getBoundingClientRect();
    const items = [...document.querySelectorAll('main > *, .pr-body > *, .pr-result > *')].filter((e) => !e.closest('.pr-foot') && e.getBoundingClientRect().height > 0);
    const bottom = Math.max(...items.map((e) => e.getBoundingClientRect().bottom));
    return { footTop: Math.round(foot.top), footHeight: Math.round(foot.height), contentBottom: Math.round(bottom) };
  });
  check('footer: fixed footer (◀ + reveal + main + ▶) does not cover content at 390px', clr.contentBottom <= clr.footTop, clr);
  // last question without answering (V3: no skip): 解答だけ見る → 結果を見る → result summary
  await p.evaluate(() => { const r = JSON.parse(localStorage.getItem('gashin:medical:run')); r.index = r.qids.length - 1; localStorage.setItem('gashin:medical:run', JSON.stringify(r)); });
  const lastQ = run0.qids[run0.qids.length - 1];
  await p.goto(B + urlOf(lastQ));
  await p.waitForSelector(`.qv[data-qid="${lastQ}"]`);
  const nextDisabled = await p.locator('[data-act="pnav-next"]').isDisabled();
  await p.click('[data-act="reveal"]');
  await p.waitForSelector('.res-status');
  await p.click('[data-act="finish"]');
  await p.waitForSelector('[data-summary]');
  const unans = await p.locator('.sum-row.st-none').count();
  const labels = await p.locator('.sum-label').allTextContents();
  check('last question unanswered: 解答だけ見る → 結果を見る → result summary; passed-over/revealed questions listed as 未解答; summary labels use compact codes',
    nextDisabled && unans === run0.qids.length && gr.length === gNav + 1 && labels[0] === '120A1',
    { lastQ, nextDisabledAtLast: nextDisabled, unansweredRows: unans, rows: run0.qids.length, firstLabels: labels.slice(0, 3) });
  await c2.close();
}
// 12b. single-question page: no skip link (V3); ▶ is the link to the next question; mock has no skip/reveal
{
  const c3 = await browser.newContext({ httpCredentials, viewport: { width: 390, height: 844 } });
  const p = await c3.newPage();
  p.on('pageerror', (e) => pageErrors.push(e.message));
  const gr = [];
  p.on('request', (r) => { if (r.url().includes('/grading/')) gr.push(r.url()); });
  await p.goto(B + urlOf(qWrong));
  await p.waitForSelector('[data-act="reveal"]');
  const skipLinks = await p.locator('[data-act="skip"]').count() + await p.locator('a', { hasText: 'スキップ' }).count();
  const sideNext = await p.locator('.pr-foot a.btn-nav[aria-label="次の問題"]').getAttribute('href');
  const sidePrev = await p.locator('.pr-foot a.btn-nav[aria-label="前の問題"]').getAttribute('href');
  const qs = ids.filter((id) => id.startsWith(qWrong.slice(0, qWrong.lastIndexOf('-', qWrong.lastIndexOf('-') - 1) + 1)));
  const sessQs = Object.keys(Q).filter((id) => id.split('-').slice(0, 2).join('-') === qWrong.split('-').slice(0, 2).join('-')).sort();
  const i = sessQs.indexOf(qWrong);
  await p.click('.pr-foot a.btn-nav[aria-label="次の問題"]');
  await p.waitForURL(B + urlOf(sessQs[i + 1]));
  check('single-question page: no スキップ link (V3); ◀/▶ are links and ▶ opens the next question; no grading fetch',
    skipLinks === 0 && sideNext === urlOf(sessQs[i + 1]) && sidePrev === urlOf(sessQs[i - 1]) && gr.length === 0,
    { qid: qWrong, skipLinks, sideNext, sidePrev, gradingRequests: gr.length, unused: qs.length >= 0 });
  // mock: no skip / reveal controls
  await p.goto(B + '/medical/sessions/');
  await p.locator('input[name="mode"][value="mock"]').check({ force: true });
  await p.locator('#s119 .blk-links a', { hasText: 'B' }).first().click();
  await p.waitForSelector('[data-timer]');
  const mockSub = await p.locator('[data-act="skip"], [data-act="reveal"]').count();
  const mockNav = await p.locator('[data-act="pnav-next"]').count();
  check('mock mode: no スキップ / 解答だけ見る controls; ◀/▶ side buttons present', mockSub === 0 && mockNav === 1 && gr.length === 0, { mockSkipRevealControls: mockSub, sideNext: mockNav, gradingRequests: gr.length });
  await c3.close();
}
// 13. compact question code
{
  const { questionCode, questionCodePrefixed } = await import(path.join(READER, 'src/lib/ids.ts'));
  const unit = {
    'medical-120-B-047': questionCode('medical-120-B-047'), 'dentist-119-A-005': questionCode('dentist-119-A-005'),
    'pharmacist-102-jissen-201': questionCode('pharmacist-102-jissen-201'), 'pharmacist-102-hissu-001': questionCode('pharmacist-102-hissu-001'),
    'pharmacist-102-riron-091': questionCode('pharmacist-102-riron-091'), prefixedMed: questionCodePrefixed('medical-120-B-047'), prefixedPh: questionCodePrefixed('pharmacist-102-jissen-201'),
  };
  const unitOk = unit['medical-120-B-047'] === '120B47' && unit['dentist-119-A-005'] === '119A5' && unit['pharmacist-102-jissen-201'] === '102実践201'
    && unit['pharmacist-102-hissu-001'] === '102必須1' && unit['pharmacist-102-riron-091'] === '102理論91' && unit.prefixedMed === '医120B47' && unit.prefixedPh === '薬102実践201';
  const qid = 'medical-120-B-047';
  await page.goto(B + urlOf(qid));
  await page.waitForSelector('[data-act="answer"]');
  const head = (await page.locator('.pr-title').first().innerText()).trim();
  const title = await page.title();
  check('compact code: question page header + document.title show the compact code (120B47); ids.ts unit cases',
    head.includes('120B47') && title.startsWith('120B47') && unitOk, { qid, header: head, title, unit });
  const ph = ids.find((id) => id.startsWith('pharmacist-'));
  if (ph) {
    await page.goto(B + urlOf(ph));
    await page.waitForSelector('.qv');
    const code = (await page.locator('.pr-title').first().innerText()).split('＞').at(-1).trim();
    check('compact code: pharmacist question page code matches ^\\d+(必須|理論|実践)\\d+$', /^\d+(必須|理論|実践)\d+$/.test(code), { qid: ph, code });
  } else check('compact code: pharmacist question page code matches ^\\d+(必須|理論|実践)\\d+$', false, 'BLOCKED: no pharmacist session is published in the site-data this build was generated from (corpus/parsed/pharmacist absent on this machine)');
}
// 14. question-code search
{
  const c4 = await browser.newContext({ httpCredentials, viewport: { width: 390, height: 844 } });
  const p = await c4.newPage();
  p.on('pageerror', (e) => pageErrors.push(e.message));
  const search = async (v) => { await p.fill('[data-cs-input]', v); await p.click('form[data-code-search] button[type="submit"]'); };
  await p.goto(B + '/medical/');
  await search('120B47');
  await p.waitForURL(B + urlOf('medical-120-B-047'));
  const full = p.url().replace(B, '');
  await p.goto(B + '/medical/');
  await search('１２０ｂ４７'); // full-width input
  await p.waitForURL(B + urlOf('medical-120-B-047'));
  const fw = p.url().replace(B, '');
  await p.goto(B + '/medical/');
  await search('999Z99');
  await p.waitForSelector('[data-cs-msg]:not([hidden])');
  const nf = (await p.textContent('[data-cs-msg]')).trim();
  const stayed = p.url() === B + '/medical/';
  await search('B47');
  await p.waitForSelector('[data-cs-cands]:not([hidden]) a');
  const cands = await p.locator('[data-cs-cands] a').count();
  const medSessions = new Set(ids.filter((id) => /^medical-\d+-B-047$/.test(id)).map((id) => id.split('-')[1])).size;
  await p.screenshot({ path: path.join(SHOTS, 'code-search-390.png') });
  await p.goto(B + '/');
  await search('医120A1');
  await p.waitForURL(B + urlOf('medical-120-A-001'));
  const portal = p.url().replace(B, '');
  check('code search: full code → question page (also full-width input); 999Z99 → 見つかりません (no navigation); B47 → candidate list; portal 医120A1 → medical page',
    full === urlOf('medical-120-B-047') && fw === full && /見つかりません/.test(nf) && stayed && cands === medSessions && cands > 1 && portal === urlOf('medical-120-A-001'),
    { full, fullWidth: fw, notFound: nf, stayedOnPage: stayed, candidates: cands, expectedCandidates: medSessions, portal });
  await c4.close();
}

// 14b. SLOPHILIA family header lockup: portal/qual tops show mark + 臥薪嘗胆 +
// GASHIN SHOTAN sub-line at top-left; practice screens show the compact variant.
{
  const c5 = await browser.newContext({ httpCredentials, viewport: { width: 390, height: 844 } });
  const p = await c5.newPage();
  p.on('pageerror', (e) => pageErrors.push(e.message));
  await p.goto(B + '/');
  const portalLockup = await p.evaluate(() => {
    const el = document.querySelector('.brand-lockup');
    if (!el) return null;
    const img = el.querySelector('img.brand-mark');
    const r = el.getBoundingClientRect();
    return { text: el.textContent.replace(/\s+/g, ''), imgOk: !!img && img.complete && img.naturalWidth > 0, left: Math.round(r.left), top: Math.round(r.top) };
  });
  await p.screenshot({ path: path.join(SHOTS, 'header-lockup-portal.png'), clip: { x: 0, y: 0, width: 390, height: 120 } });
  await p.goto(B + urlOf('medical-120-B-047'));
  const prBrand = await p.evaluate(() => {
    const el = document.querySelector('.pr-brand');
    if (!el) return null;
    const img = el.querySelector('img');
    return { text: el.textContent.replace(/\s+/g, ''), imgOk: !!img && img.complete && img.naturalWidth > 0 };
  });
  await p.screenshot({ path: path.join(SHOTS, 'header-lockup-question.png'), clip: { x: 0, y: 0, width: 390, height: 120 } });
  check('header lockup: portal shows 薪KUMA mark + 臥薪嘗胆 + GASHIN SHOTAN at top-left; question screen shows compact .pr-brand',
    !!portalLockup && portalLockup.imgOk && portalLockup.text.includes('臥薪嘗胆') && portalLockup.text.includes('GASHINSHOTAN') && portalLockup.left <= 24 && portalLockup.top <= 24 && !!prBrand && prBrand.imgOk && prBrand.text.includes('臥薪嘗胆'),
    { portalLockup, prBrand });
  await c5.close();
}

// 15. design v2 navigation (design-nav-research §3): nav items, 探す page, hero states, mock entry, no-JS fallback
{
  const c6 = await browser.newContext({ httpCredentials, viewport: { width: 390, height: 844 } });
  const p = await c6.newPage();
  p.on('pageerror', (e) => pageErrors.push(e.message));
  await p.goto(B + '/medical/');
  await p.waitForSelector('[data-hero][data-state]');
  const navLabels = (await p.locator('.bottom-nav a').allInnerTexts()).map((t) => t.trim());
  const navHrefs = await p.locator('.bottom-nav a').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
  const cur = (await p.locator('.bottom-nav a[aria-current="page"]').innerText()).trim();
  const hero0 = { state: await p.getAttribute('[data-hero]', 'data-state'), cta: (await p.innerText('[data-hero-cta]')).trim(), progressHidden: await p.locator('[data-progress]').isHidden(), badgeHidden: (await p.locator('.bottom-nav [data-nav-badge]').getAttribute('hidden')) !== null };
  check('nav v2: bottom nav = ホーム/演習/復習/探す (no データ), current item marked; first visit hero = まずは10問, no badge',
    JSON.stringify(navLabels) === JSON.stringify(['ホーム', '演習', '復習', '探す']) && JSON.stringify(navHrefs) === JSON.stringify(['/medical/', '/medical/sessions/', '/medical/review/', '/medical/search/']) && cur === 'ホーム' && hero0.state === 'first' && /10問/.test(hero0.cta) && hero0.progressHidden && hero0.badgeHidden,
    { navLabels, navHrefs, current: cur, hero: hero0 });
  // 探す: 1 tap from the nav, input focused, search resolves; not-found offers the per-session list
  await p.locator('.bottom-nav a', { hasText: '探す' }).click();
  await p.waitForURL(B + '/medical/search/');
  const focused = await p.evaluate(() => document.activeElement === document.querySelector('[data-cs-input]'));
  await p.fill('[data-cs-input]', '999Z99'); await p.click('form[data-code-search] button[type="submit"]');
  await p.waitForSelector('[data-cs-msg]:not([hidden])');
  const nfLink = await p.locator('[data-cs-msg] a').getAttribute('href').catch(() => null);
  await p.fill('[data-cs-input]', '120B47'); await p.click('form[data-code-search] button[type="submit"]');
  await p.waitForURL(B + urlOf('medical-120-B-047'));
  check('探す page: reached from the nav in 1 tap with the input focused; 120B47 opens the question; not-found links to the per-session list',
    focused && nfLink === '/medical/sessions/', { inputFocused: focused, notFoundLink: nfLink, opened: p.url().replace(B, '') });
  const phS = ids.find((id) => /^pharmacist-\d+-jissen-/.test(id));
  if (phS) {
    const { questionCode } = await import(path.join(READER, 'src/lib/ids.ts'));
    const code = questionCode(phS);
    await p.goto(B + '/pharmacist/search/');
    await p.fill('[data-cs-input]', code); await p.click('form[data-code-search] button[type="submit"]');
    await p.waitForURL(B + urlOf(phS));
    await p.goto(B + '/');
    await p.fill('[data-cs-input]', '薬' + code); await p.click('form[data-code-search] button[type="submit"]');
    await p.waitForURL(B + urlOf(phS));
    check('pharmacist code search: /pharmacist/search/ and portal (薬 prefix) open the question', true, { code, qid: phS });
  } else check('pharmacist code search: /pharmacist/search/ and portal (薬 prefix) open the question', false, 'BLOCKED: no pharmacist session is published in this site-data');
  // 模試 row opens sessions with the mock radio preselected
  await p.goto(B + '/medical/');
  await p.locator('a.row-main', { hasText: '模試モード' }).click();
  await p.waitForURL(B + '/medical/sessions/?mode=mock');
  await p.waitForFunction(() => document.querySelector('input[name="mode"][value="mock"]')?.checked);
  const h1 = (await p.innerText('h1')).trim();
  const hub = await p.locator('a.row-main', { hasText: /ランダム10問|分野別に解く/ }).count();
  check('模試 entry: /sessions/?mode=mock preselects 模試; sessions page is the practice hub (年度別・模試 + ランダム/分野別 rows)', h1 === '年度別・模試' && hub === 2, { h1, hubRows: hub });
  // hero: unfinished run → 続きから解く; wrong answer → 復習の分 + badge
  await p.goto(B + '/medical/sessions/');
  await p.locator('#s120 .blk-links a', { hasText: 'B' }).first().click();
  await p.waitForSelector('[data-act="answer"]');
  const runB = await p.evaluate(() => JSON.parse(localStorage.getItem('gashin:medical:run')));
  await p.goto(B + '/medical/');
  await p.waitForSelector('[data-hero][data-state="resume"]');
  const heroResume = { cta: (await p.innerText('[data-hero-cta]')).trim(), sub: (await p.innerText('[data-hero-sub]')).trim(), bar: await p.locator('[data-hero-runbar]').isVisible(), resumeButtons: await p.locator('a,button', { hasText: '続きから解く' }).count() };
  await p.click('[data-hero-cta]');
  await p.waitForSelector(`.qv[data-qid="${runB.qids[0]}"]`);
  const wrongL = otherLabel(runB.qids[0], G[runB.qids[0]].grading.answerLabels || []);
  await p.locator(`.pr-body .opt[data-label="${wrongL}"], .pr-body tr.opt-tr[data-label="${wrongL}"] .opt-tr-label`).first().click();
  await p.click('[data-act="answer"]');
  await p.waitForSelector('.res-status');
  await p.evaluate(() => localStorage.removeItem('gashin:medical:run'));
  await p.goto(B + '/medical/');
  await p.waitForSelector('[data-hero][data-state="review"]');
  await p.waitForSelector('.bottom-nav [data-nav-badge]:not([hidden])');
  const heroReview = { title: (await p.innerText('[data-hero-title]')).trim(), cta: (await p.innerText('[data-hero-cta]')).trim(), badge: (await p.innerText('.bottom-nav [data-nav-badge]')).trim(), rest: (await p.innerText('[data-rest]')).trim() };
  await p.click('[data-hero-cta]');
  await p.waitForURL(B + '/medical/review/#wrong');
  check('hero states: unfinished run → 続きから解く (one resume button, progress bar) and resumes; wrong answer → 復習の分 n問 + nav badge, CTA opens the review list',
    heroResume.cta === '続きから解く' && heroResume.bar && heroResume.resumeButtons === 1 && /誤答 1 問/.test(heroReview.title) && heroReview.badge === '1' && /^あと[\d,]+問$/.test(heroReview.rest),
    { heroResume, heroReview });
  // FLASH regression (2026-12-10): with history, the top must never paint the first-visit hero, even
  // when IndexedDB is slow (open() success delayed 1500ms here). rAF samples ≈ every painted frame.
  {
    const pf = await c6.newPage();
    pf.on('pageerror', (e) => pageErrors.push(e.message));
    await pf.addInitScript(() => {
      const open = IDBFactory.prototype.open;
      IDBFactory.prototype.open = function (...a) {
        const req = open.apply(this, a); let h = null;
        Object.defineProperty(req, 'onsuccess', { configurable: true, get: () => h, set: (fn) => { h = fn; } });
        req.addEventListener('success', (ev) => setTimeout(() => h && h.call(req, ev), 1500));
        return req;
      };
      window.__ff = [];
      const f = () => {
        const t = document.querySelector('[data-hero-title]'), w = document.querySelector('[data-wrong]');
        const v = (el) => el && el.checkVisibility({ visibilityProperty: true });
        window.__ff.push({ title: t && v(t) ? t.innerText.trim() : null, wrong: w && v(w) ? w.textContent : null, state: document.querySelector('[data-hero]')?.dataset.state || null });
        if (window.__ff.length < 400) requestAnimationFrame(f);
      };
      requestAnimationFrame(f);
    });
    await pf.goto(B + '/medical/');
    await pf.waitForTimeout(2500);
    const ff = await pf.evaluate(() => window.__ff);
    const titles = [...new Set(ff.map((x) => x.title).filter(Boolean))];
    const wrongs = [...new Set(ff.map((x) => x.wrong).filter(Boolean))];
    const mirror = await pf.evaluate(() => JSON.parse(localStorage.getItem('gashin-summary-medical') || 'null'));
    check('no first-visit flash: with history + slow IndexedDB, the top never paints まずは10問から; review counts never paint 0 (localStorage mirror gashin-summary-{qual})',
      !titles.some((t) => t.includes('まずは10問から')) && titles.every((t) => /誤答 1 問/.test(t)) && wrongs.join() === '1' && ff[ff.length - 1].state === 'review' && mirror?.wrong === 1,
      { paintedTitles: titles, paintedWrongCounts: wrongs, frames: ff.length, mirror: mirror && { attempted: mirror.attempted, solved: mirror.solved, wrong: mirror.wrong, bm: mirror.bm } });
    await pf.close();
  }
  await c6.close();
  // no JS: hero is a static link to the per-session list (nothing pretends to start a run)
  const njs2 = await browser.newContext({ httpCredentials, javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  const pn = await njs2.newPage();
  await pn.goto(B + '/medical/');
  const nojs = { cta: (await pn.innerText('[data-hero-cta]')).trim(), href: await pn.getAttribute('[data-hero-cta]', 'href'), title: (await pn.innerText('[data-hero-title]')).trim() };
  check('JS disabled: hero falls back to a static 年度別 link', nojs.href === '/medical/sessions/' && /年度別/.test(nojs.cta) && /年度別/.test(nojs.title), nojs);
  await njs2.close();
}

// 11. responsive
const pages = ['/', '/medical/', '/medical/sessions/', '/medical/fields/', '/medical/fields/kakuron-VI/', '/medical/review/', '/dentist/', '/dentist/fields/', '/about/', '/challenge/medical-beginner-10/v1/', '/medical/data/',
  urlOf(qCorrect), urlOf(qMulti), urlOf(qNum), qTable && urlOf(qTable), qFigure && urlOf(qFigure), qStrip && urlOf(qStrip), qMultiFig && urlOf(qMultiFig), stim && urlOf(stim.panelFor[0]), qWithheld && urlOf(qWithheld)].filter(Boolean);
// widest table question too
const wideTable = ids.map((id) => [id, Math.max(0, ...Q[id].content.filter((b) => b.type === 'table').map((b) => Math.max(...b.rows.map((r) => r.length), (b.header || []).length)))]).sort((a, b) => b[1] - a[1])[0][0];
pages.push(urlOf(wideTable));
const phQ = ids.find((id) => id.startsWith('pharmacist-'));
if (phQ) pages.push('/pharmacist/', '/pharmacist/sessions/', urlOf(phQ));
pages.push(urlOf('medical-120-D-023'));
pages.push('/medical/search/', '/changelog/');
if (phQ) pages.push('/pharmacist/search/', '/pharmacist/review/');
for (const w of [390, 768, 1280, 1920]) {
  const p2 = await browser.newPage({ viewport: { width: w, height: 900 } });
  for (const u of pages) {
    await p2.goto(B + u);
    await p2.waitForTimeout(250);
    const m = await p2.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth }));
    report.responsive.push({ width: w, url: u, ...m, ok: m.sw <= m.iw });
  }
  await p2.close();
}
const bad = report.responsive.filter((r) => !r.ok);
check(`responsive: no horizontal overflow at 390/768/1280/1920 on ${pages.length} pages (${report.responsive.length} measurements)`, bad.length === 0, bad.length ? bad : undefined);
check('no uncaught page errors during the run', pageErrors.length === 0, pageErrors.slice(0, 5));

report.finishedAt = new Date().toISOString();
report.summary = { pass: report.checks.filter((c) => c.pass).length, fail: report.checks.filter((c) => !c.pass).length };
fs.writeFileSync(REPORT, JSON.stringify(report, null, 1));
console.log(`\n${report.summary.pass} passed, ${report.summary.fail} failed → ${REPORT}`);
await browser.close();
process.exit(report.summary.fail ? 1 : 0);
