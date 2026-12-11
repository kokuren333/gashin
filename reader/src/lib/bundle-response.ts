import type { Env } from './env';
import { bundle } from './cache';
import { publicSession } from './index-db';
import { loadQualificationIndex } from './site';

export const notFound = () => new Response('Not found', { status: 404 });
export function bundleResponse(value: unknown, tag: string, rev: number) {
  return value == null ? notFound() : Response.json(value, {
    headers: { 'Cache-Control': 'no-cache', 'Cache-Tag': `${tag},rev-${rev}` },
  });
}
export async function sessionBundle(env: Env | undefined, qual: string, raw: string | undefined,
  kind: 'questions' | 'stimuli' | 'explanations') {
  if (!raw || !/^[1-9]\d{0,8}$/.test(raw)) return notFound();
  const session = Number(raw);
  const row = await publicSession(env, qual, session);
  if (!row) return notFound();
  const key = kind === 'questions' || kind === 'stimuli'
    ? `content/${qual}/${kind}/${session}.json` : `${kind}/${qual}/${session}.json`;
  return bundleResponse(await bundle(env, key, row.revision), `${qual}-${session}`, row.revision);
}
export async function qualificationIndex(env: Env | undefined, qual: string) {
  const data = await loadQualificationIndex(env, qual);
  return data ? bundleResponse(data.index, qual, data.revision) : notFound();
}
