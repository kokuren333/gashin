#!/usr/bin/env node
// Build first, then run with a seed from worker-render/smoke-publish.py.
import assert from 'node:assert/strict';
import { access, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare, Response as LocalResponse } from 'miniflare';

const root = fileURLToPath(new URL('..', import.meta.url));
const seed = JSON.parse(await readFile(process.argv[2], 'utf8'));
const fallbackAssets = process.argv[3];
const mime = { '.js': 'text/javascript', '.css': 'text/css', '.ico': 'image/x-icon', '.jpg': 'image/jpeg',
  '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2' };
const port = Number(process.env.GASHIN_LOCAL_PORT || 0);
const workerRoot = path.join(root, 'dist/_worker.js');
const modules = (await readdir(workerRoot, { recursive: true }))
  .filter((name) => /\.m?js$/.test(name) && name !== 'index.js');
const mf = new Miniflare({
  modules: ['index.js', ...modules].map((name) => ({ type: 'ESModule', path: path.join(workerRoot, name) })),
  modulesRoot: workerRoot,
  compatibilityDate: '2026-01-16',
  port, host: '127.0.0.1',
  bindings: { BASIC_USER: 'gashin', BASIC_PASS: 'local-fixture', SITE_ENV: 'staging', NOINDEX: '1', BUILD_REVISION: 'smoke' },
  d1Databases: { INDEX: 'index' },
  r2Buckets: { CONTENT: 'content' },
  serviceBindings: {
    ASSETS: async (request) => {
      const name = new URL(request.url).pathname.slice(1);
      if (!/^(?:_astro\/|brand\/|vendor\/|og\/|favicon\.ico$)/.test(name)) {
        return new LocalResponse(null, { status: 404 });
      }
      const candidate = path.join(root, 'dist', name);
      let body;
      if (await access(candidate).then(() => true, () => false)) body = await readFile(candidate);
      else if (fallbackAssets) {
        // For fixture runs, serve the prior Reader's shared default at qualification OG URLs.
        body = await readFile(path.join(fallbackAssets, name)).catch(() => null);
        if (!body && name.startsWith('og/')) body = await readFile(path.join(fallbackAssets, 'og/default.jpg')).catch(() => null);
      }
      return body ? new LocalResponse(body, { headers: { 'Content-Type': mime[path.extname(name)] ?? 'application/octet-stream' } })
        : new LocalResponse(null, { status: 404 });
    },
  },
});
const auth = 'Basic ' + Buffer.from('gashin:local-fixture').toString('base64');
const get = (origin, pathname, authorized = true) =>
  fetch(new URL(pathname, origin), { headers: authorized ? { Authorization: auth } : {} });
const schema = await readFile(new URL('../../worker-render/schema.sql', import.meta.url), 'utf8');
const leak = /"grading"\s*:|answerLabels|answerValuePrinted|acceptedLabelSets|optionExplanations|mark-(?:ok|ng)/;

try {
  const db = await mf.getD1Database('INDEX');
  await db.exec(schema.replace(/\n/g, ' ').replace(/;\s*/g, ';\n').trim());
  for (const table of ['qualifications', 'sessions', 'questions', 'revisions']) {
    const rows = seed.tables[table];
    if (!rows.length) continue;
    const columns = Object.keys(rows[0]);
    const sql = `INSERT INTO ${table}(${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`;
    for (let i = 0; i < rows.length; i += 100) {
      await db.batch(rows.slice(i, i + 100).map((row) => db.prepare(sql).bind(...columns.map((column) => row[column]))));
    }
  }
  const r2 = await mf.getR2Bucket('CONTENT');
  await Promise.all(Object.entries(seed.objects).map(([key, value]) => r2.put(key, JSON.stringify(value))));
  const origin = await mf.ready;
  const { qual, session, block, number, qid, code_prefixed: code } = seed.tables.questions[0];
  const page = `/${qual}/q/${qid.slice(qual.length + 1)}/`;
  const base = `/data/${qual}`;
  const questionKey = `content/${qual}/questions/${session}.json`;

  const first = await get(origin, page);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('x-robots-tag'), 'noindex,nofollow');
  assert.equal(first.headers.get('x-gashin-cache'), 'MISS');
  const question = await first.text();
  assert.match(question, new RegExp(qid));
  assert.doesNotMatch(question, leak);
  assert.match(question, /class="opt/);
  assert.match(question, new RegExp(`report\\.gashin\\.slophilia\\.com/\\?q=${qid}`));
  const warm = await get(origin, page);
  assert.equal(warm.headers.get('x-gashin-cache'), 'HIT');
  assert.equal(await warm.text(), question);
  assert.equal((await get(origin, page, false)).status, 401);
  assert.equal((await get(origin, '/favicon.ico', false)).status, 401);
  assert.equal((await get(origin, '/favicon.ico')).status, 200);

  for (const route of ['/', '/about/', '/changelog/', `/${qual}/`, `/${qual}/sessions/`, `/${qual}/fields/`,
    `/${qual}/review/`, `/${qual}/data/`, `/${qual}/search/`]) {
    const html = await get(origin, route);
    assert.equal(html.status, 200, route);
    assert.match(await html.text(), /<\/html>/, route);
  }
  const challenge = seed.objects['meta/challenges.json']?.[0];
  if (challenge) assert.equal((await get(origin, `/challenge/${challenge.setId}/v${challenge.version}/`)).status, 200);
  for (const route of [`${base}/index.json`, `${base}/questions/${session}.json`, `${base}/stimuli/${session}.json`]) {
    const response = await get(origin, route);
    assert.equal(response.status, 200, route);
    assert.doesNotMatch(await response.text(), leak);
  }
  const health = await (await get(origin, '/api/health')).json();
  assert.equal(health.questions, seed.tables.questions.length);
  const hits = await (await get(origin, `/api/search?${new URLSearchParams({ code })}`)).json();
  assert(hits.hits.some((hit) => hit.id === qid && hit.b === block && hit.n === number));
  assert.doesNotMatch(JSON.stringify(hits), leak);
  const grades = await (await get(origin, `${base}/grading/${session}.json`)).json();
  assert(grades.questions[qid].grading.type);
  const explanations = await (await get(origin, `${base}/explanations/${session}.json`)).json();
  assert(explanations.explanations);
  console.log('PASS Worker SSR, no-JS markup, no grading leakage, routes, bundle APIs, search, health, Basic Auth and HTML cache');

  const data = seed.objects[questionKey];
  const stem = data.questions.find((entry) => entry.id === qid).content;
  stem.unshift({ type: 'paragraph', text: 'Local correction smoke marker' });
  const correctionStart = performance.now();
  await r2.put(questionKey, JSON.stringify(data));
  await db.prepare('UPDATE sessions SET revision=revision+1 WHERE qual=? AND session=?').bind(qual, session).run();
  const corrected = await get(origin, page);
  assert.equal(corrected.status, 200);
  assert.equal(corrected.headers.get('x-gashin-cache'), 'MISS');
  assert.match(await corrected.text(), /Local correction smoke marker/);
  console.log(`PASS local R2 PUT → D1 revision → corrected HTML in ${(performance.now() - correctionStart).toFixed(1)} ms`);
  const initialRights = seed.tables.qualifications.find((q) => q.id === qual).license_status;
  await db.prepare("UPDATE qualifications SET license_status='restricted' WHERE id=?").bind(qual).run();
  const deniedSearch = await (await get(origin, `/api/search?${new URLSearchParams({ code })}`)).json();
  assert(!deniedSearch.hits.some((hit) => hit.id === qid));
  for (const route of [page, `${base}/index.json`, `${base}/questions/${session}.json`,
    `${base}/grading/${session}.json`, `${base}/explanations/${session}.json`]) {
    assert.equal((await get(origin, route)).status, 404, route);
  }
  await db.prepare('UPDATE qualifications SET license_status=? WHERE id=?').bind(initialRights, qual).run();
  await r2.put(questionKey, JSON.stringify({ ...data, questions: data.questions.map((entry) =>
    entry.id === qid ? { ...entry, content: entry.content.slice(1) } : entry) }));
  await db.prepare('UPDATE sessions SET revision=revision+1 WHERE qual=? AND session=?').bind(qual, session).run();
  console.log('PASS revision invalidation and restricted-license denial after HTML warmup');
  if (port) {
    console.log(`Fixture listening at ${origin}; use GASHIN_STAGING_PASS=local-fixture for verification.`);
    await new Promise((resolve) => process.once('SIGTERM', resolve));
  }
} finally {
  await mf.dispose();
}
