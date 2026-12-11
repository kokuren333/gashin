import type { APIRoute } from 'astro';
import { first, rights } from '../../lib/index-db';
import { runtime } from '../../lib/env';

export const GET: APIRoute = async ({ locals }) => {
  const { env } = runtime(locals);
  const counts = await first<{ qualifications: number; questions: number; sessions: number; maxSessionRevision: number; revision: number }>(
    env, `SELECT COUNT(DISTINCT s.qual) AS qualifications, COALESCE(SUM(s.published_count), 0) AS questions,
      COUNT(*) AS sessions, COALESCE(MAX(s.revision), 0) AS maxSessionRevision,
      COALESCE((SELECT revision FROM revisions WHERE scope = '*'), 0) AS revision
      FROM sessions s JOIN qualifications q ON q.id = s.qual WHERE s.status = 'published' AND ${rights}`,
  );
  const ok = !!(env?.CONTENT && counts);
  return Response.json({ ok, ...counts }, { status: ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } });
};
