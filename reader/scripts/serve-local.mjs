#!/usr/bin/env node
// Local verification server: built Worker (dist/_worker.js) under Miniflare with a
// smoke-publish seed. Usage: node scripts/serve-local.mjs <seed.json> [port]
// Auth: gashin / local-fixture. Verification only; not part of the product.
import { access, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare, Response as LocalResponse } from 'miniflare';

const root = fileURLToPath(new URL('..', import.meta.url));
const seed = JSON.parse(await readFile(process.argv[2], 'utf8'));
const port = Number(process.argv[3] || 4321);
const mime = { '.js': 'text/javascript', '.css': 'text/css', '.ico': 'image/x-icon', '.jpg': 'image/jpeg',
  '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const workerRoot = path.join(root, 'dist/_worker.js');
const modules = (await readdir(workerRoot, { recursive: true }))
  .filter((name) => /\.m?js$/.test(name) && name !== 'index.js');
const mf = new Miniflare({
  modules: ['index.js', ...modules].map((name) => ({ type: 'ESModule', path: path.join(workerRoot, name) })),
  modulesRoot: workerRoot,
  compatibilityDate: '2026-01-16',
  port, host: '127.0.0.1',
  bindings: { BASIC_USER: 'gashin', BASIC_PASS: 'local-fixture', SITE_ENV: 'staging', NOINDEX: '1', BUILD_REVISION: 'local-verify' },
  d1Databases: { INDEX: 'index' },
  r2Buckets: { CONTENT: 'content' },
  serviceBindings: {
    ASSETS: async (request) => {
      const name = new URL(request.url).pathname.slice(1);
      if (!/^(?:_astro\/|brand\/|vendor\/|og\/|favicon\.ico$)/.test(name)) {
        return new LocalResponse(null, { status: 404 });
      }
      const candidate = path.join(root, 'dist', name);
      const body = await access(candidate).then(() => readFile(candidate), () => null);
      return body ? new LocalResponse(body, { headers: { 'Content-Type': mime[path.extname(name)] ?? 'application/octet-stream' } })
        : new LocalResponse(null, { status: 404 });
    },
  },
});
const schema = await readFile(new URL('../../worker-render/schema.sql', import.meta.url), 'utf8');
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
console.log(`READY ${origin}`);
