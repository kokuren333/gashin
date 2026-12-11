import type { Env } from './env';
import { publishedQualConfig } from './ids';
import { all, rights } from './index-db';
import { normalizeCode, parseFor, splitPrefix, type Query } from './search-code';

interface Hit { id: string; s: number; b: string; n: number }
export async function search(env: Env | undefined, raw: string, pageQual: string | null) {
  if (raw.length > 80) return { hits: [], parsedAny: false };
  const { qual: prefixQual, rest } = splitPrefix(normalizeCode(raw));
  const selected = prefixQual || pageQual;
  const groups = new Map<string, { query: Query; quals: string[] }>();
  for (const qual of Object.keys(publishedQualConfig)) {
    if (selected && qual !== selected) continue;
    const query = parseFor(qual, rest);
    if (!query) continue;
    const key = JSON.stringify([query.session, query.block, query.number]);
    const group = groups.get(key);
    if (group) group.quals.push(qual);
    else groups.set(key, { query, quals: [qual] });
  }
  const results = await Promise.all([...groups.values()].map(({ query, quals }) => {
    const filters = ['p.number = ?', "p.publication_status = 'published'", "s.status = 'published'", rights,
      `p.qual IN (${quals.map(() => '?').join(', ')})`];
    const params: (string | number)[] = [query.number, ...quals];
    if (query.block) { filters.push('p.block = ?'); params.push(query.block); }
    if (query.session !== undefined) { filters.push('p.session = ?'); params.push(query.session); }
    return all<Hit>(env, `SELECT p.qid AS id, p.session AS s, p.block AS b, p.number AS n FROM questions p
      JOIN qualifications q ON q.id = p.qual JOIN sessions s ON s.qual = p.qual AND s.session = p.session
      WHERE ${filters.join(' AND ')} ORDER BY p.session DESC, p.qid`, ...params);
  }));
  return { hits: results.flat(), parsedAny: groups.size > 0 };
}
