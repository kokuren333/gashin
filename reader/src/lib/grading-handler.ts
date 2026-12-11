import type { Env } from './env';
import { bundle } from './cache';
import { publicSession } from './index-db';
import { bundleResponse, notFound } from './bundle-response';

export async function gradingResponse(env: Env | undefined, qual: string, raw: string | undefined) {
  if (!raw || !/^[1-9]\d{0,8}$/.test(raw)) return notFound();
  const session = Number(raw);
  const row = await publicSession(env, qual, session);
  if (!row) return notFound();
  return bundleResponse(await bundle(env, `grading/${qual}/${session}.json`, row.revision), `${qual}-${session}`, row.revision);
}
