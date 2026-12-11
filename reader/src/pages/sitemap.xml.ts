import type { APIRoute } from 'astro';
import { runtime } from '../lib/env';
import { all, rights } from '../lib/index-db';
import { publishedQuals } from '../lib/site';
import { questionPath, SITE_ORIGIN } from '../lib/ids';

// Sitemap for Search Console (launch 2026-12-11). Lists portal, static pages,
// qualification tops, and every published question page (24,555 < 50k limit).
export const GET: APIRoute = async ({ locals }) => {
  const { env } = runtime(locals);
  const quals = await publishedQuals(env);
  const rows = await all<{ qid: string }>(env,
    `SELECT p.qid AS qid FROM questions p JOIN qualifications q ON q.id = p.qual
     WHERE p.publication_status = 'published' AND ${rights} ORDER BY p.qual, p.session, p.block, p.number`);
  const paths = ['/', '/about/', '/changelog/'];
  for (const q of quals) paths.push(`/${q.id}/`, `/${q.id}/sessions/`, `/${q.id}/fields/`);
  for (const r of rows) paths.push(questionPath(r.qid));
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${
    paths.map((p) => `<url><loc>${SITE_ORIGIN}${p}</loc></url>`).join('\n')}\n</urlset>\n`;
  return new Response(body, {
    headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' },
  });
};
