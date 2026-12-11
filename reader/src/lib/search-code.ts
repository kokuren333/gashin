import { QUAL_PREFIX, qualificationConfig } from './ids';
import type { QualificationConfig } from './types';

export interface Query { session?: number | string; block?: string; number: number }

/** full-width → half-width (digits, A–Z, a–z); strip spaces and 第・回・問・-・/ */
export function normalizeCode(raw: string) {
  return raw
    .replace(/[０-９Ａ-Ｚａ-ｚ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[\s\u3000第回問\-－‐−/／]/g, '');
}

const token = (value: string) => normalizeCode(value).toLowerCase();
const numberCode = /^\d{1,3}$/;
const defaultAliases: [string, string][] = [
  ['am', 'AM'], ['午前', 'AM'], ['前', 'AM'], ['pm', 'PM'], ['午後', 'PM'], ['後', 'PM'],
  ...Array.from('abcdefghijklmnopqrstuvwxyz', (c): [string, string] => [c, c.toUpperCase()]),
];

export function parseFor(qual: string, code: string, explicitConfig?: QualificationConfig): Query | null {
  const config = explicitConfig ?? qualificationConfig(qual);
  const papers = config?.papers;
  const aliases = new Map<string, string>(papers ? [] : defaultAliases);
  for (const paper of [...(papers ?? [])].sort((a, b) => a.order - b.order)) {
    for (const alias of [paper.id, paper.label, paper.shortLabel, ...(paper.aliases ?? [])]) {
      const key = token(alias);
      if (key && !aliases.has(key)) aliases.set(key, paper.id);
    }
  }
  for (const [alias, block] of Object.entries(config?.compactCode?.blockAliases ?? {})) {
    const key = token(alias);
    if (key) aliases.set(key, block);
  }
  const continuous = !!papers?.length && papers.every((paper) => paper.numbering === 'continuous');
  const singlePaper = papers !== undefined && papers.length <= 1;
  const digits = code.toLowerCase();
  if (singlePaper && numberCode.test(digits)) return { number: Number(digits) };

  const sessionTokens = new Map<string, number | string>();
  for (const entry of config?.sessionEntries ?? []) {
    for (const alias of entry.codeAliases ?? []) {
      const key = token(alias);
      if (key && !sessionTokens.has(key)) sessionTokens.set(key, entry.session ?? entry.key);
    }
  }
  const leadingDigits = /^\d{1,3}/.exec(digits)?.[0] ?? '';
  for (let len = leadingDigits.length; len > 0; len--) {
    const key = leadingDigits.slice(0, len);
    if (!sessionTokens.has(key)) sessionTokens.set(key, Number(key));
  }
  const sessions: [string, Query['session']][] = [...sessionTokens].sort(([a], [b]) => b.length - a.length);
  sessions.push(['', undefined]);
  const blocks = [...aliases].sort(([a], [b]) => b.length - a.length);
  for (const [alias, session] of sessions) {
    if (!digits.startsWith(alias)) continue;
    const rest = digits.slice(alias.length);
    for (const [name, block] of blocks) {
      if (!rest.startsWith(name)) continue;
      const number = rest.slice(name.length);
      if (numberCode.test(number)) return { session, block, number: Number(number) };
    }
    // Preserve the established greedy session split for continuous multi-paper numeric codes.
    if ((singlePaper || continuous) && numberCode.test(rest)) return { session, block: undefined, number: Number(rest) };
  }
  return null;
}

/** Prefix maps use qualification ids as keys, like QUAL_PREFIX. */
export function splitPrefix(code: string, prefixes: Readonly<Record<string, string>> = QUAL_PREFIX): { qual?: string; rest: string } {
  const match = Object.entries(prefixes)
    .map(([qual, prefix]) => ({ qual, prefix: token(prefix) }))
    .filter(({ prefix }) => prefix && code.toLowerCase().startsWith(prefix))
    .sort((a, b) => b.prefix.length - a.prefix.length || a.qual.localeCompare(b.qual, 'en'))[0];
  return match ? { qual: match.qual, rest: code.slice(match.prefix.length) } : { rest: code };
}
