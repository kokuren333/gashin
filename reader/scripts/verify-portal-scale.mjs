#!/usr/bin/env node
// Portal scale verification (qualification picker at ~35 quals). Verification only; not product code.
// Usage: node scripts/verify-portal-scale.mjs <seed.json> <outDir> [--port N] [--schema path/to/schema.sql]
//   seed.json  real smoke seed (read only; a MUTATED copy is written to <outDir>/seed-mutated.json)
//   outDir     report-portal-scale.json, screenshots, server.log
//   --port     fixed port for serve-local (default: a free port)
//   --schema   worker-render/schema.sql, only needed when ../worker-render/schema.sql (relative to the
//              reader root, the path serve-local.mjs hard-codes) does not exist; then serve-local.mjs is
//              run from a shadow tree under <outDir>/.shadow (copy + symlinks; nothing outside outDir
//              is written). Env GASHIN_SCHEMA_SQL works too.
// Requires a built dist/ (npx astro build). Auth gashin / local-fixture (GASHIN_LOCAL_PASS overrides).
// Flow: mutate seed → spawn serve-local → wait READY → Playwright checks → kill server → report.
// Exit 0 only if every check passes. Contract: JOB_BRIEF.md "DOM contract under test".
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/* ---------------- args ---------------- */
const argv = process.argv.slice(2);
const opt = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const positional = argv.filter((a, i) => !a.startsWith('--') && !['--port', '--schema'].includes(argv[i - 1]));
const [seedPath, outArg] = positional;
if (!seedPath || !outArg) {
  console.error('usage: node scripts/verify-portal-scale.mjs <seed.json> <outDir> [--port N] [--schema schema.sql]');
  process.exit(2);
}
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = path.resolve(outArg);
fs.mkdirSync(OUT, { recursive: true });
// --self-test: no server; every request is answered by STUB_HTML (a minimal page written to the DOM
// contract) so the positive path of every check is exercised. It proves the harness, not the product.
const SELF_TEST = argv.includes('--self-test');
const httpCredentials = { username: 'gashin', password: process.env.GASHIN_LOCAL_PASS || 'local-fixture' };

/* ---------------- contract constants ---------------- */
const FLAGSHIP = 'medical';
const UNKNOWN_CAT = '語学・観光';   // a category string the implementation does not know
const GROUP_ORDER = ['医療系', '情報系', '電気・無線', '不動産・建設', UNKNOWN_CAT, 'その他'];
const resolveCategory = (reg) => reg.category || (reg.authority === '厚生労働省' ? '医療系' : 'その他');

/* ---------------- report plumbing ---------------- */
const report = { startedAt: new Date().toISOString(), seed: {}, server: {}, checks: [], notes: [], pageErrors: [], screenshots: [], contrast: {}, overflow: [] };
const check = (id, pass, detail = {}) => { report.checks.push({ id, pass: !!pass, ...(typeof detail === 'string' ? { detail } : detail) }); return !!pass; };
const note = (s) => report.notes.push(s);

/* ================= 1. mutated seed ================= */
const SYNTH = [
  // [id, displayName, shortName, authority, category|undefined, sessionCount]
  ['it-fe', '基本情報技術者試験', '基本情報', '経済産業省', '情報系', 3],
  ['it-ap', '応用情報技術者試験', '応用情報', '経済産業省', '情報系', 2],
  ['it-ip', 'ITパスポート試験', 'ITパスポート', '経済産業省', '情報系', 1],
  ['it-sg', '情報セキュリティマネジメント試験', '情報セキュリティ', '経済産業省', '情報系', 2],
  ['it-sc', '情報処理安全確保支援士試験', '支援士', '経済産業省', '情報系', 3],
  ['it-db', 'データベーススペシャリスト試験', 'DB', '経済産業省', '情報系', 1],
  ['it-nw', 'ネットワークスペシャリスト試験', 'NW', '経済産業省', '情報系', 2],
  ['denko-1', '第一種電気工事士試験', '一種電工', '経済産業省', '電気・無線', 2],
  ['denko-2', '第二種電気工事士試験', '二種電工', '経済産業省', '電気・無線', 3],
  ['denken-3', '第三種電気主任技術者試験', '電験三種', '経済産業省', '電気・無線', 1],
  ['musen-riku1', '第一級陸上無線技術士', '一陸技', '総務省', '電気・無線', 2],
  ['musen-ama1', '第一級アマチュア無線技士', '一アマ', '総務省', '電気・無線', 1],
  ['musen-tokushu1', '第一級陸上特殊無線技士', '一陸特', '総務省', '電気・無線', 2],
  ['takken', '宅地建物取引士試験', '宅建士', '国土交通省', '不動産・建設', 3],
  ['kenchiku-1', '一級建築士試験', '一級建築士', '国土交通省', '不動産・建設', 2],
  ['kenchiku-2', '二級建築士試験', '二級建築士', '国土交通省', '不動産・建設', 1],
  ['sekou-kenchiku-1', '1級建築施工管理技術検定', '1級建築施工', '国土交通省', '不動産・建設', 2],
  ['sekou-doboku-1', '1級土木施工管理技術検定', '1級土木施工', '国土交通省', '不動産・建設', 1],
  ['mansion', 'マンション管理士試験', 'マンション管理士', '国土交通省', '不動産・建設', 2],
  ['fugu', 'ふぐ調理師試験', 'ふぐ調理師', '東京都', undefined, 1],               // novel authority, no category → その他
  ['kikenbutsu', '危険物取扱者試験', '危険物', '消防庁', undefined, 2],            // no category → その他
  ['kisho', '気象予報士試験', '気象予報士', '気象庁', 'その他', 2],                 // explicit その他
  ['tsuyaku', '全国通訳案内士試験', '通訳案内士', '観光庁', UNKNOWN_CAT, 1],         // unknown category
  ['judo', '柔道整復師国家試験', '柔道整復師', '厚生労働省', undefined, 2],          // 厚労省 + no category → 医療系
];
const raw = fs.readFileSync(seedPath, 'utf8');
const seed = JSON.parse(raw);
const T = seed.tables;
const realQuals = T.qualifications.map((r) => ({ row: r, reg: JSON.parse(r.registry_json) }));
const template = realQuals.find((q) => q.row.id === 'dentist') ?? realQuals[0];
const tplSession = T.sessions.find((s) => s.qual === template.row.id);
const tplRev = T.revisions.find((r) => r.scope === template.row.id);
const maxSort = Math.max(...realQuals.map((q) => q.row.sort_order));
// sort orders deliberately interleave categories (shuffled stride) so grouping cannot fall out of sortOrder
const perm = SYNTH.map((_, i) => (i * 7) % SYNTH.length);
SYNTH.forEach(([id, displayName, shortName, authority, category, nSessions], i) => {
  const sortOrder = maxSort + 10 * (perm[i] + 1);
  const planned = [60, 61, 62];
  const published = planned.slice(3 - nSessions);
  const reg = structuredClone(template.reg);
  Object.assign(reg, {
    id, displayName, shortName, authority, sortOrder, urlSlug: id, licenseRegistryId: id,
    plannedSessions: planned, sessions: published, curriculum: null,
    sessionEntries: planned.map((n) => ({ codeAliases: [], key: String(n), label: `第${n}回`, session: n, status: published.includes(n) ? 'published' : 'planned', term: null, year: null })),
  });
  delete reg.compactCode;            // no code-search prefix for synthetic quals (would collide with 歯)
  delete reg.rightsExceptionsFile;
  if (category) reg.category = category; else delete reg.category;
  T.qualifications.push({
    ...template.row, id, display_name: displayName, authority, url_slug: id, sort_order: sortOrder,
    planned_sessions_json: JSON.stringify(planned), curriculum_json: 'null', registry_json: JSON.stringify(reg),
  });
  for (const n of published) {
    T.sessions.push({ ...tplSession, qual: id, session: n, question_count: 80 + n, published_count: 80 + n, grading_excluded_count: 0, excluded_question_ids_json: '[]', revision: 1 });
  }
  T.revisions.push({ ...tplRev, scope: id, revision: 1 }, { ...tplRev, scope: `qual-meta:${id}`, revision: 1 });
  // empty published index so loadQualificationIndex resolves (no questions → 0 explanations); no content invented
  seed.objects[`content/${id}/index.json`] = { qualificationId: id, sessions: published.map((n) => ({ session: n, questionCount: 0, blocks: {} })), questions: [] };
});
const mutatedPath = path.join(OUT, 'seed-mutated.json');
fs.writeFileSync(mutatedPath, JSON.stringify(seed));
const ALL = T.qualifications.map((r) => { const reg = JSON.parse(r.registry_json); return { id: r.id, name: r.display_name, authority: r.authority, sortOrder: r.sort_order, regCategory: reg.category ?? null, category: resolveCategory(reg) }; })
  .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
const pubSessions = (id) => T.sessions.filter((s) => s.qual === id && s.status === 'published' && s.published_count > 0).length;
report.seed = {
  source: path.resolve(seedPath), mutated: mutatedPath,
  realQuals: realQuals.length, syntheticQuals: SYNTH.length, totalQuals: ALL.length,
  sessions: T.sessions.length, questions: T.questions.length,
  byCategory: Object.fromEntries(GROUP_ORDER.map((g) => [g, ALL.filter((q) => q.category === g).map((q) => q.id)])),
  fallbackCases: ALL.filter((q) => !q.regCategory).map((q) => `${q.id} (${q.authority}) → ${q.category}`),
};
check('seed.total-quals≈35', ALL.length === 35 && ALL.every((q) => pubSessions(q.id) > 0), { totalQuals: ALL.length });
check('seed.flagship-first', ALL[0].id === FLAGSHIP, { first: ALL[0].id });

/* ---------------- self-test stub (contract reference, NOT the product) ---------------- */
const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const STUB_HTML = (() => {
  const cats = [...new Set(ALL.map((q) => q.category))];
  const known = ['医療系', '情報系', '電気・無線', '不動産・建設'];
  const order = [...known.filter((c) => cats.includes(c)), ...cats.filter((c) => !known.includes(c) && c !== 'その他').sort(), ...(cats.includes('その他') ? ['その他'] : [])];
  const row = (q) => `<a class="row" href="/${q.id}/" data-qual-row data-qual-id="${q.id}" data-search="${esc(`${q.name} ${q.authority} ${q.category} ${q.id}`)}"><span class="nm">${esc(q.name)}</span><span class="mt">${esc(q.authority)}</span></a>`;
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<script>try{const p=JSON.parse(localStorage.getItem('gashin-theme')||'{}');document.documentElement.dataset.theme=p.theme||'glass';document.documentElement.dataset.scheme=p.scheme==='dark'?'dark':'light'}catch{}</script>
<style>html{background:#eef1f4;color:#1a1d21;font:16px system-ui}html[data-scheme=dark]{background:#121821;color:#e8edf3}
body{margin:0;padding:12px}.row,.feat{display:flex;flex-direction:column;min-height:48px;padding:6px 12px;margin:4px 0;border-radius:12px;background:rgba(255,255,255,.6);color:inherit;text-decoration:none}
html[data-scheme=dark] .row,html[data-scheme=dark] .feat{background:rgba(255,255,255,.06)}.mt{font-size:13px;color:#4a525c}html[data-scheme=dark] .mt{color:#aab4c0}
input{width:100%;box-sizing:border-box;min-height:44px}[hidden]{display:none!important}</style></head><body>
<section data-qual-picker><h2>資格を選ぶ</h2>
<a class="feat" href="/${ALL[0].id}/" data-featured-qual data-qual-id="${ALL[0].id}"><span class="nm">${esc(ALL[0].name)}</span></a>
<div data-recent-quals hidden><h3>最近</h3><div data-recent-list></div></div>
<div data-qual-search hidden><input type="search" data-qual-search-input aria-label="資格を検索"><button type="button" data-qual-search-clear>クリア</button>
<p data-qual-search-count role="status"></p><p data-qual-search-empty hidden>見つかりません</p></div>
${order.map((c) => `<section data-qual-group="${esc(c)}"><h3>${esc(c)}</h3>${ALL.filter((q) => q.category === c).map(row).join('')}</section>`).join('\n')}
</section>
<script>
const $=(s)=>document.querySelector(s),$$=(s)=>[...document.querySelectorAll(s)];
const box=$('[data-qual-search]'),inp=$('[data-qual-search-input]'),cnt=$('[data-qual-search-count]'),emp=$('[data-qual-search-empty]'),feat=$('[data-featured-qual]'),rec=$('[data-recent-quals]');
const fold=(s)=>s.normalize('NFKC').toLowerCase().replace(/[\\u3041-\\u3096]/g,(c)=>String.fromCharCode(c.charCodeAt(0)+0x60));
const flag=feat.dataset.qualId;let recentShown=false;
try{const items=[];for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);const m=/^gashin-summary-(.+)$/.exec(k);if(!m||m[1]===flag)continue;const v=JSON.parse(localStorage.getItem(k));const row=$('[data-qual-row][data-qual-id="'+m[1]+'"]');if(v&&v.v===1&&v.attempted>0&&row)items.push([v.updatedAt,m[1],row])}
items.sort((a,b)=>a[0]<b[0]?1:-1);for(const [,id,row] of items.slice(0,3)){const a=document.createElement('a');a.href='/'+id+'/';a.className='row';a.dataset.recentQual='';a.dataset.qualId=id;a.textContent=row.querySelector('.nm').textContent;$('[data-recent-list]').append(a)}recentShown=items.length>0}catch{}
rec.hidden=!recentShown;box.hidden=false;
function apply(){const q=fold(inp.value.trim());let n=0;for(const r of $$('[data-qual-row]')){const hit=!q||fold(r.dataset.search).includes(q);r.hidden=!hit;if(hit)n++}
for(const g of $$('[data-qual-group]'))g.hidden=!g.querySelector('[data-qual-row]:not([hidden])');feat.hidden=!!q;rec.hidden=!!q||!recentShown;emp.hidden=!(q&&n===0);cnt.textContent=q?n+'件':''}
inp.addEventListener('input',apply);inp.addEventListener('keydown',(e)=>{if(e.key==='Escape'){inp.value='';apply()}});$('[data-qual-search-clear]').addEventListener('click',()=>{inp.value='';apply();inp.focus()});
</script></body></html>`;
})();

/* ================= 2. server ================= */
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.on('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const port = Number(opt('--port')) || await freePort();
function serveScript() {
  const direct = path.join(ROOT, 'scripts/serve-local.mjs');
  if (fs.existsSync(path.resolve(ROOT, '../worker-render/schema.sql'))) return direct;
  const schema = opt('--schema') || process.env.GASHIN_SCHEMA_SQL;
  if (!schema || !fs.existsSync(schema)) throw new Error(`../worker-render/schema.sql not found next to ${ROOT}; pass --schema <worker-render/schema.sql>`);
  const shadow = path.join(OUT, '.shadow');
  fs.rmSync(shadow, { recursive: true, force: true });
  fs.mkdirSync(path.join(shadow, 'reader/scripts'), { recursive: true });
  fs.mkdirSync(path.join(shadow, 'worker-render'), { recursive: true });
  fs.copyFileSync(direct, path.join(shadow, 'reader/scripts/serve-local.mjs'));
  fs.copyFileSync(schema, path.join(shadow, 'worker-render/schema.sql'));
  fs.symlinkSync(path.join(ROOT, 'dist'), path.join(shadow, 'reader/dist'));
  fs.symlinkSync(fs.realpathSync(path.join(ROOT, 'node_modules')), path.join(shadow, 'reader/node_modules'));
  report.server.shadow = { schema: path.resolve(schema), dir: shadow };
  return path.join(shadow, 'reader/scripts/serve-local.mjs');
}
if (!SELF_TEST && !fs.existsSync(path.join(ROOT, 'dist/_worker.js'))) { console.error('dist/_worker.js missing — run `npx astro build` first'); process.exit(2); }
let server;
const killServer = () => { if (server && server.exitCode === null) { try { server.kill('SIGTERM'); } catch {} } };
process.on('exit', killServer);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { killServer(); process.exit(130); });
const base = SELF_TEST ? (report.server = { selfTest: true }, 'http://selftest.invalid') : await new Promise((resolve, reject) => {
  const script = serveScript();
  const log = fs.createWriteStream(path.join(OUT, 'server.log'));
  server = spawn(process.execPath, [script, mutatedPath, String(port)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  const t0 = Date.now();
  const timer = setTimeout(() => reject(new Error('server: no READY within 180s (see server.log)')), 180_000);
  let buf = '';
  server.stdout.on('data', (d) => { log.write(d); buf += d; const m = /READY (\S+)/.exec(buf); if (m) { clearTimeout(timer); report.server = { ...report.server, origin: m[1], port, readyMs: Date.now() - t0, script }; resolve(m[1].replace(/\/$/, '')); } });
  server.stderr.on('data', (d) => log.write(d));
  server.on('exit', (code) => { clearTimeout(timer); reject(new Error(`server exited early (code ${code}); see server.log`)); });
}).catch((e) => { killServer(); console.error(`HARNESS ERROR: ${e.message}`); report.harnessError = e.message; fs.writeFileSync(path.join(OUT, 'report-portal-scale.json'), JSON.stringify(report, null, 2)); process.exit(3); });

/* ================= 3. browser checks ================= */
const browser = await chromium.launch();
const shot = async (page, name, opts = {}) => { const p = path.join(OUT, `${name}.png`); await page.screenshot({ path: p, ...opts }); report.screenshots.push(`${name}.png`); };
async function open({ width = 390, js = true, theme, storage, tag }) {
  const ctx = await browser.newContext({ httpCredentials, viewport: { width, height: width === 390 ? 844 : 900 }, javaScriptEnabled: js, colorScheme: 'light' });
  if (theme) await ctx.addInitScript(([v]) => { try { localStorage.setItem('gashin-theme', v); } catch {} }, [JSON.stringify(theme)]);
  if (storage) await ctx.addInitScript((entries) => { try { if (!sessionStorage.getItem('__seeded')) { for (const [k, v] of entries) localStorage.setItem(k, v); sessionStorage.setItem('__seeded', '1'); } } catch {} }, Object.entries(storage).map(([k, v]) => [k, JSON.stringify(v)]));
  if (SELF_TEST) await ctx.route('**/*', (r) => (new URL(r.request().url()).pathname === '/' ? r.fulfill({ contentType: 'text/html; charset=utf-8', body: STUB_HTML }) : r.fulfill({ status: 404, body: '' })));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => report.pageErrors.push(`${tag ?? width}: ${e.message}`));
  const res = await page.goto(base + '/', { waitUntil: js ? 'networkidle' : 'load' });
  if (js) {
    // JS init unhides the search container; wait briefly for it, but do not hang on old code
    await page.waitForSelector('[data-qual-search]:not([hidden])', { timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(300);
  }
  return { ctx, page, status: res?.status() };
}
// in-page state snapshot (visibility via checkVisibility: display/visibility/hidden ancestors all count)
const STATE = () => {
  const vis = (el) => !!el && el.checkVisibility({ visibilityProperty: true, opacityProperty: false });
  const rows = [...document.querySelectorAll('a[data-qual-row][data-qual-id]')];
  const groups = [...document.querySelectorAll('section[data-qual-group]')];
  const q = (s) => document.querySelector(s);
  return {
    picker: !!q('[data-qual-picker]'),
    featured: [...document.querySelectorAll('a[data-featured-qual][data-qual-id]')].map((a) => ({ id: a.dataset.qualId, visible: vis(a) })),
    recent: { exists: !!q('[data-recent-quals]'), hiddenAttr: q('[data-recent-quals]')?.hidden ?? null, visible: vis(q('[data-recent-quals]')),
      items: [...document.querySelectorAll('[data-recent-quals] a[data-recent-qual][data-qual-id]')].filter(vis).map((a) => a.dataset.qualId) },
    search: { exists: !!q('[data-qual-search]'), hiddenAttr: q('[data-qual-search]')?.hidden ?? null, visible: vis(q('[data-qual-search]')),
      input: !!q('[data-qual-search-input]'), clear: !!q('button[data-qual-search-clear]'),
      count: q('[data-qual-search-count]')?.textContent.trim() ?? null, countRole: q('[data-qual-search-count]')?.getAttribute('role') ?? null,
      countVisible: vis(q('[data-qual-search-count]')),
      empty: vis(q('[data-qual-search-empty]')), emptyExists: !!q('[data-qual-search-empty]'),
      value: q('[data-qual-search-input]')?.value ?? null },
    groups: groups.map((g) => ({ cat: g.dataset.qualGroup, visible: vis(g), h3: !!g.querySelector('h3'), h3Text: g.querySelector('h3')?.textContent.trim() ?? null,
      rows: [...g.querySelectorAll('a[data-qual-row][data-qual-id]')].map((a) => a.dataset.qualId) })),
    rows: rows.map((a) => { const r = a.getBoundingClientRect(); return { id: a.dataset.qualId, visible: vis(a), h: +r.height.toFixed(1), search: a.dataset.search ?? null, group: a.closest('section[data-qual-group]')?.dataset.qualGroup ?? null }; }),
  };
};
const visibleRows = (s) => s.rows.filter((r) => r.visible).map((r) => r.id).sort();
const visibleGroups = (s) => s.groups.filter((g) => g.visible).map((g) => g.cat);
const mentions = (text, n) => text != null && new RegExp(`(^|[^0-9０-９])${n}([^0-9０-９]|$)`).test(text);
const sameSet = (a, b) => a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]);
const allIds = ALL.map((q) => q.id);
const idsWhere = (f) => ALL.filter(f).map((q) => q.id).sort();
const featuredOk = (s) => s.featured.length === 1 && s.featured[0].id === FLAGSHIP && s.featured[0].visible;

async function search(page, text) {
  const input = page.locator('[data-qual-search-input]').first();
  if (!(await input.count()) || !(await input.isVisible())) return null;
  await input.fill(text);
  await page.waitForTimeout(450);   // allow for a debounce
  return page.evaluate(STATE);
}

try {
  /* ---- 1. structure (390, JS on) ---- */
  {
    const { ctx, page, status } = await open({ width: 390, tag: 'structure' });
    const s = await page.evaluate(STATE);
    const linked = await page.evaluate((ids) => ids.filter((id) => document.querySelector(`a[href="/${id}/"], a[href="/${id}"]`)), allIds);
    report.structure0 = { qualsLinkedFromPortal: linked.length, missing: allIds.filter((id) => !linked.includes(id)) };
    note(`portal links to ${linked.length}/${ALL.length} qualification pages (contract-independent proof the mutated seed is served)`);
    report.structure = { status, picker: s.picker, featured: s.featured, groups: s.groups.map((g) => ({ cat: g.cat, h3: g.h3Text, n: g.rows.length })), rowCount: s.rows.length };
    check('1.portal-200', status === 200, { status });
    check('1.qual-picker-present', s.picker);
    check('1.featured=medical', featuredOk(s), { featured: s.featured });
    const order = s.groups.map((g) => g.cat);
    check('1.group-order', JSON.stringify(order) === JSON.stringify(GROUP_ORDER), { expected: GROUP_ORDER, actual: order });
    check('1.group-h3', s.groups.length > 0 && s.groups.every((g) => g.h3), { missing: s.groups.filter((g) => !g.h3).map((g) => g.cat) });
    check('1.row-count=total-quals', s.rows.length === ALL.length && sameSet(s.rows.map((r) => r.id), allIds), { expected: ALL.length, actual: s.rows.length });
    const wrongGroup = ALL.filter((q) => (s.rows.find((r) => r.id === q.id)?.group ?? null) !== q.category).map((q) => ({ id: q.id, expected: q.category, actual: s.rows.find((r) => r.id === q.id)?.group ?? null }));
    check('1.category-resolution', s.rows.length > 0 && wrongGroup.length === 0, { wrong: wrongGroup.slice(0, 12), count: wrongGroup.length });
    const short = s.rows.filter((r) => r.h < 44);
    check('1.row-height>=44', s.rows.length > 0 && short.length === 0, { minHeight: s.rows.length ? Math.min(...s.rows.map((r) => r.h)) : null, short: short.map((r) => `${r.id}:${r.h}`) });
    check('1.flagship-also-row', s.rows.some((r) => r.id === FLAGSHIP && r.visible));
    check('1.all-rows-visible-initially', s.rows.length > 0 && s.rows.every((r) => r.visible), { hidden: s.rows.filter((r) => !r.visible).map((r) => r.id) });
    check('1.data-search-present', s.rows.length > 0 && s.rows.every((r) => r.search), { missing: s.rows.filter((r) => !r.search).map((r) => r.id) });
    report.structure.dataSearchSample = s.rows.slice(0, 3).map((r) => ({ id: r.id, search: r.search }));
    // informational: within-group order vs sortOrder (not in the contract)
    report.structure.withinGroupSortOrder = s.groups.map((g) => ({ cat: g.cat, bySortOrder: JSON.stringify(g.rows) === JSON.stringify(ALL.filter((q) => q.category === g.cat).map((q) => q.id)) }));
    await shot(page, 'portal-top-390');
    const hasGroups = await page.evaluate(() => { const g = document.querySelector('section[data-qual-group]'); if (g) { g.scrollIntoView({ block: 'start' }); return true; } window.scrollTo(0, innerHeight); return false; });
    await page.waitForTimeout(300);
    await shot(page, 'grouped-list-390');
    if (!hasGroups) note('grouped-list-390: no section[data-qual-group] on the page; screenshot taken one viewport down instead');

    /* ---- 2. search ---- */
    const s0 = await page.evaluate(STATE);
    check('2.search-unhidden-by-js', s0.search.exists && s0.search.visible && s0.search.input, { search: s0.search });
    check('2.count-role-status', s0.search.countRole === 'status', { role: s0.search.countRole });
    check('2.clear-button-present', s0.search.clear);
    check('2.empty-state-exists-and-hidden', s0.search.emptyExists && !s0.search.empty);
    const searchable = s0.search.visible && s0.search.input;
    if (!searchable) {
      for (const id of ['2.search-看護', '2.search-情報系', '2.search-国土交通省', '2.search-nonsense', '2.clear-restores', '2.esc-restores']) check(id, false, 'search input missing or not visible — not run');
    } else {
      // 看護 → nurse only
      let st = await search(page, '看護');
      const nurseOnly = sameSet(visibleRows(st), ['nurse']);
      check('2.search-看護', nurseOnly && !st.featured.some((f) => f.visible) && !st.recent.visible && mentions(st.search.count, 1),
        { visibleRows: visibleRows(st), featuredVisible: st.featured.some((f) => f.visible), recentVisible: st.recent.visible, count: st.search.count });
      await shot(page, 'search-filtered-390');
      // 情報系 → only 情報系 group
      st = await search(page, '情報系');
      const itIds = idsWhere((q) => q.category === '情報系');
      check('2.search-情報系', sameSet(visibleRows(st), itIds) && JSON.stringify(visibleGroups(st)) === JSON.stringify(['情報系']) && mentions(st.search.count, itIds.length),
        { expectedRows: itIds, visibleRows: visibleRows(st), visibleGroups: visibleGroups(st), count: st.search.count });
      // authority
      st = await search(page, '国土交通省');
      const mlit = idsWhere((q) => q.authority === '国土交通省');
      check('2.search-国土交通省', sameSet(visibleRows(st), mlit) && JSON.stringify(visibleGroups(st)) === JSON.stringify(['不動産・建設']) && mentions(st.search.count, mlit.length),
        { expectedRows: mlit, visibleRows: visibleRows(st), visibleGroups: visibleGroups(st), count: st.search.count });
      // nonsense → empty
      st = await search(page, 'zqxjv存在しない資格');
      check('2.search-nonsense', visibleRows(st).length === 0 && visibleGroups(st).length === 0 && st.search.empty && mentions(st.search.count, 0),
        { visibleRows: visibleRows(st).length, visibleGroups: visibleGroups(st), empty: st.search.empty, count: st.search.count });
      await shot(page, 'search-empty-390');
      // clear button
      const clear = page.locator('button[data-qual-search-clear]').first();
      if (await clear.count() && await clear.isVisible()) {
        await clear.click(); await page.waitForTimeout(400);
        st = await page.evaluate(STATE);
        check('2.clear-restores', st.search.value === '' && visibleRows(st).length === ALL.length && featuredOk(st) && !st.search.empty && JSON.stringify(visibleGroups(st)) === JSON.stringify(GROUP_ORDER),
          { value: st.search.value, visibleRows: visibleRows(st).length, featured: st.featured, empty: st.search.empty });
      } else check('2.clear-restores', false, 'clear button not visible while a query is entered');
      // Esc
      await search(page, '看護');
      await page.locator('[data-qual-search-input]').first().press('Escape');
      await page.waitForTimeout(400);
      st = await page.evaluate(STATE);
      check('2.esc-restores', st.search.value === '' && visibleRows(st).length === ALL.length && featuredOk(st) && !st.search.empty,
        { value: st.search.value, visibleRows: visibleRows(st).length, featured: st.featured });
      // katakana query for a hiragana-containing term
      // prefer a hiragana run that is part of the qualification's own name (e.g. ふぐ) over generic words
      // that may also sit in data-search (e.g. the category その他); longest run wins
      const runs = s0.rows.flatMap((r) => ((r.search || '').match(/[ぁ-ゖ]{2,}/g) ?? []).map((run) => ({ id: r.id, run, inName: (ALL.find((q) => q.id === r.id)?.name ?? '').includes(run) })));
      const hira = runs.sort((a, b) => b.inName - a.inName || b.run.length - a.run.length)[0];
      if (!hira) {
        report.kana = { skipped: true, reason: 'no hiragana run (≥2 chars) in any data-search attribute' };
        note('2.kana: SKIPPED — no hiragana-containing term in data-search (not faked).');
      } else {
        const kata = [...hira.run].map((c) => String.fromCharCode(c.charCodeAt(0) + 0x60)).join('');
        st = await search(page, kata);
        const vis = visibleRows(st);
        const ok = vis.includes(hira.id) && vis.every((id) => { const d = s0.rows.find((r) => r.id === id).search; return d.includes(hira.run) || d.includes(kata); });
        report.kana = { term: hira.run, query: kata, row: hira.id, visibleRows: vis };
        check('2.kana-katakana-query', ok, report.kana);
        await search(page, '');
      }
    }
    await ctx.close();
  }

  /* ---- 3. recent ---- */
  {
    const now = Date.now();
    const sum = (attempted, ageMin) => ({ v: 1, attempted, solved: attempted, ok: attempted, ng: 0, wrong: 0, bm: 0, by: {}, updatedAt: new Date(now - ageMin * 60_000).toISOString() });
    const storage = { 'gashin-summary-nurse': sum(5, 10), 'gashin-summary-medical': sum(9, 1), 'gashin-summary-dentist': sum(0, 0) };
    let { ctx, page } = await open({ storage, tag: 'recent' });
    let s = await page.evaluate(STATE);
    check('3.recent-nurse-only', s.recent.visible && JSON.stringify(s.recent.items) === '["nurse"]', { recent: s.recent });
    await page.evaluate(() => document.querySelector('[data-recent-quals]')?.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(200);
    await shot(page, 'recent-390');
    await ctx.close();
    // ordering + cap: 5 eligible entries → newest 3, flagship excluded
    const storage2 = { 'gashin-summary-medical': sum(3, 0), 'gashin-summary-nurse': sum(2, 50), 'gashin-summary-takken': sum(4, 5), 'gashin-summary-it-fe': sum(1, 20), 'gashin-summary-phn': sum(7, 30), 'gashin-summary-fugu': sum(1, 40) };
    ({ ctx, page } = await open({ storage: storage2, tag: 'recent-cap' }));
    s = await page.evaluate(STATE);
    check('3.recent-order-desc-max3', JSON.stringify(s.recent.items) === '["takken","it-fe","phn"]', { expected: ['takken', 'it-fe', 'phn'], actual: s.recent.items });
    await ctx.close();
    ({ ctx, page } = await open({ tag: 'recent-fresh' }));
    s = await page.evaluate(STATE);
    check('3.recent-hidden-without-storage', s.recent.exists && !s.recent.visible && s.recent.items.length === 0, { recent: s.recent });
    await ctx.close();
  }

  /* ---- 4. no-JS ---- */
  {
    const { ctx, page } = await open({ js: false, tag: 'nojs' });
    const s = await page.evaluate(STATE);
    report.noJs = { search: s.search, recent: s.recent, featured: s.featured, visibleRows: visibleRows(s).length };
    check('4.nojs-search-hidden', s.search.exists && s.search.hiddenAttr === true && !s.search.visible, { search: s.search });
    check('4.nojs-recent-hidden', s.recent.exists && s.recent.hiddenAttr === true && !s.recent.visible, { recent: s.recent });
    check('4.nojs-all-rows-visible', visibleRows(s).length === ALL.length && JSON.stringify(visibleGroups(s)) === JSON.stringify(GROUP_ORDER), { visibleRows: visibleRows(s).length, visibleGroups: visibleGroups(s) });
    check('4.nojs-featured-visible', featuredOk(s), { featured: s.featured });
    await shot(page, 'nojs-390', { fullPage: true });
    await ctx.close();
  }

  /* ---- 5. overflow ---- */
  for (const w of [390, 768, 1280, 1920]) {
    const { ctx, page } = await open({ width: w, tag: `overflow@${w}` });
    const o = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    // also while a search is active (filtered layout)
    const input = page.locator('[data-qual-search-input]').first();
    let oSearch = null;
    if (await input.count() && await input.isVisible()) { await input.fill('情報'); await page.waitForTimeout(400); oSearch = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); }
    report.overflow.push({ width: w, overflow: o, overflowWhileSearching: oSearch });
    check(`5.overflow@${w}`, o <= 0 && (oSearch === null || oSearch <= 0), { overflow: o, overflowWhileSearching: oSearch });
    if (w === 1280) await shot(page, 'portal-1280');
    await ctx.close();
  }

  /* ---- 6. themes: screenshots + contrast ---- */
  const CONTRAST = () => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 1;
    const cx = cv.getContext('2d', { willReadFrequently: true });
    const col = (v) => { // rgb()/rgba() parsed exactly; any other CSS colour (oklch, color(), …) → sRGB via canvas
      if (!v || v === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
      const m = /^rgba?\(([^)]+)\)$/.exec(v.trim());
      if (m) {
        const p = m[1].split(/[,\s/]+/).filter(Boolean).map((x) => (x.endsWith('%') ? parseFloat(x) / 100 : parseFloat(x)));
        return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
      }
      cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = v;
      cx.fillRect(0, 0, 1, 1); const [r, g, b, a] = cx.getImageData(0, 0, 1, 1).data;   // non-premultiplied, 8-bit alpha
      return { r, g, b, a: a / 255 };
    };
    const over = (fg, bg) => ({ r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1 });
    const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const cr = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const COLOR_RE = /(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\([^()]*\)|#[0-9a-f]{3,8}\b/i;
    // first colour stop of each gradient layer = its peak (house convention from verify-themes.mjs)
    const peaks = (img) => (img && img !== 'none' ? img.split(/,\s*(?=(?:repeating-)?(?:linear|radial|conic)-gradient\()/) : []).map((l) => COLOR_RE.exec(l)?.[0]).filter(Boolean).map(col).filter((c) => c.a > 0);
    const WHITE = { r: 255, g: 255, b: 255, a: 1 };
    const measure = (el) => {
      const chain = []; for (let n = el; n; n = n.parentElement) chain.unshift(n);
      // backdrop variants: every gradient layer off (base colours only) and on at peak
      const out = [];
      for (const lights of [false, true]) {
        let bg = WHITE;
        for (const n of chain) {
          const cs = getComputedStyle(n);
          bg = over(col(cs.backgroundColor), bg);
          if (lights) for (const p of peaks(cs.backgroundImage)) bg = over(p, bg);
        }
        const fg = col(getComputedStyle(el).color);
        out.push(+cr(over(fg, bg), bg).toFixed(2));
      }
      return Math.min(...out);
    };
    const res = [];
    for (const row of [...document.querySelectorAll('a[data-qual-row][data-qual-id]')].slice(0, 40)) {
      const leaves = [...row.querySelectorAll('*'), row].filter((e) => [...e.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim()) && !e.closest('[aria-hidden="true"]') && e.checkVisibility({ visibilityProperty: true }));
      leaves.forEach((e, i) => res.push({ row: row.dataset.qualId, role: i === 0 ? 'name' : 'meta', text: e.textContent.trim().slice(0, 24), ratio: measure(e) }));
    }
    return res;
  };
  for (const [id, theme] of [['glass-light', { theme: 'glass', scheme: 'light' }], ['glass-dark', { theme: 'glass', scheme: 'dark' }], ['calm-light', { theme: 'calm', scheme: 'light' }]]) {
    const { ctx, page } = await open({ theme, tag: id });
    const applied = await page.evaluate(() => `${document.documentElement.dataset.theme}-${document.documentElement.dataset.scheme}`);
    check(`6.theme-applied-${id}`, applied === id, { applied });
    await shot(page, `theme-${id}-top-390`);
    if (id !== 'glass-light') await shot(page, `${id}-390`);
    await page.evaluate(() => (document.querySelector('section[data-qual-group]') ?? document.body).scrollIntoView({ block: 'start' }));
    await page.waitForTimeout(300);
    await shot(page, `theme-${id}-grouped-390`);
    if (id !== 'calm-light') {
      const samples = await page.evaluate(CONTRAST);
      const min = (role) => samples.filter((x) => x.role === role).reduce((m, x) => (x.ratio < m.ratio ? x : m), { ratio: Infinity });
      const nm = min('name'), mt = min('meta');
      report.contrast[id] = { samples: samples.length, minName: nm, minMeta: mt, below45: samples.filter((x) => x.ratio < 4.5) };
      check(`6.contrast-${id}`, samples.length > 0 && nm.ratio >= 4.5 && mt.ratio >= 4.5, { samples: samples.length, minName: nm.ratio, minMeta: mt.ratio, below45: report.contrast[id].below45.slice(0, 6) });
    }
    await ctx.close();
  }
} catch (e) {
  report.harnessError = `${e.stack || e}`;
  check('harness.no-exception', false, { error: String(e.message || e) });
}

await browser.close();
killServer();

/* ---- 8. page errors ---- */
check('8.no-pageerror', report.pageErrors.length === 0, { errors: report.pageErrors.slice(0, 10) });

/* ---- 7. required screenshots exist ---- */
const REQUIRED = ['portal-top-390', 'grouped-list-390', 'search-filtered-390', 'search-empty-390', 'recent-390', 'glass-dark-390', 'calm-light-390'];
const missingShots = REQUIRED.filter((n) => !fs.existsSync(path.join(OUT, `${n}.png`)) || !report.screenshots.includes(`${n}.png`));
check('7.screenshots', missingShots.length === 0, { missing: missingShots });

report.finishedAt = new Date().toISOString();
const failed = report.checks.filter((c) => !c.pass);
report.summary = { total: report.checks.length, passed: report.checks.length - failed.length, failed: failed.length, result: failed.length ? 'FAIL' : 'PASS' };
fs.writeFileSync(path.join(OUT, 'report-portal-scale.json'), JSON.stringify(report, null, 2));
console.log(`portal-scale: ${ALL.length} quals (${realQuals.length} real + ${SYNTH.length} synthetic), ${SELF_TEST ? "SELF-TEST against the contract stub (not the product)" : `server ${base} ready in ${report.server.readyMs}ms`}`);
for (const c of report.checks) console.log(`${c.pass ? 'PASS' : 'FAIL'}  ${c.id}`);
for (const n of report.notes) console.log(`NOTE  ${n}`);
if (report.harnessError) console.log(`HARNESS ERROR: ${report.harnessError.split('\n')[0]}`);
console.log(`RESULT: ${report.summary.result} (${report.summary.passed}/${report.summary.total}) → ${path.join(OUT, 'report-portal-scale.json')}`);
process.exitCode = failed.length ? 1 : 0;
