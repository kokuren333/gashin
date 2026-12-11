import type { Env } from './env';

export const rights = "q.publication_status = 'published' AND q.license_status IN ('verified_permitted', 'verified_conditional')";
export async function all<T>(env: Env | undefined, sql: string, ...params: (string | number)[]) {
  const statement = env?.INDEX?.prepare(sql);
  return statement ? (await statement.bind(...params).all<T>()).results : [];
}
export async function first<T>(env: Env | undefined, sql: string, ...params: (string | number)[]) {
  return env?.INDEX?.prepare(sql).bind(...params).first<T>() ?? null;
}
export async function revision(env: Env | undefined, scope = '*') {
  return (await first<{ revision: number }>(env, 'SELECT revision FROM revisions WHERE scope = ?', scope))?.revision ?? 0;
}
export function publicSession(env: Env | undefined, qual: string, session: number) {
  return first<SessionRow>(env, `SELECT s.*, COALESCE(r.revision, 0) AS qual_meta_revision,
      COALESCE((SELECT revision FROM revisions WHERE scope = '@nav'), 0) AS nav_revision
    FROM sessions s JOIN qualifications q ON q.id = s.qual
    LEFT JOIN revisions r ON r.scope = 'qual-meta:' || q.id
    WHERE s.qual = ? AND s.session = ? AND s.status = 'published' AND ${rights}`, qual, session);
}
export interface SessionRow {
  session: number;
  status: 'published';
  question_count: number;
  published_count: number;
  grading_excluded_count: number;
  excluded_question_ids_json: string;
  revision: number;
  qual_meta_revision?: number;
  nav_revision?: number;
}
