import { QUAL_CONFIG } from './qual-config.generated';
import type { QualificationConfig } from './types';

// Deterministic ID <-> URL mapping (spec §1). Question ID: {qualId}-{session}-{block}-{num3}

export const SITE_ORIGIN = 'https://gashin.slophilia.com';
export const SITE_HOST = 'gashin.slophilia.com';

const QID_RE = /^([a-z][a-z-]*)-([0-9]+)-([A-Za-z]+)-([0-9]{3})$/;

export function parseQid(id: string) {
  const m = QID_RE.exec(id);
  if (!m) throw new Error('bad question id ' + id);
  return { qual: m[1], session: Number(m[2]), block: m[3], num3: m[4], number: Number(m[4]) };
}
/** path segment after /{qual}/q/ */
export function qidSlug(id: string) {
  const p = parseQid(id);
  return `${p.session}-${p.block}-${p.num3}`;
}
export function questionPath(id: string) {
  const p = parseQid(id);
  return `/${p.qual}/q/${p.session}-${p.block}-${p.num3}/`;
}
export function questionLabel(id: string) {
  const p = parseQid(id);
  return `${p.block}-${p.number}`;
}
export function challengePath(setId: string, version: number) { return `/challenge/${setId}/v${version}/`; }

const defaultSessionTemplate = '第{n}回';
export const publishedQualConfig: Readonly<Record<string, QualificationConfig>> = QUAL_CONFIG;

export function qualificationConfig(qual?: string | QualificationConfig): QualificationConfig | undefined {
  if (typeof qual !== 'string') return qual;
  return Object.hasOwn(publishedQualConfig, qual) ? publishedQualConfig[qual] : undefined;
}

export function fillTemplate(template: string, values: Record<string, string | number>) {
  return template.replace(/\{(\w+)\}/g, (token, key) => Object.hasOwn(values, key) ? String(values[key]) : token);
}

export function sessionLabel(session: string | number, qual?: string | QualificationConfig) {
  const config = qualificationConfig(qual);
  const entry = config?.sessionEntries?.find((item) => item.key === String(session))
    ?? config?.sessionEntries?.find((item) => item.session != null && String(item.session) === String(session));
  return entry?.label ?? fillTemplate(config?.naming?.sessionTemplate ?? defaultSessionTemplate, { n: session });
}

export const QUAL_PREFIX: Record<string, string> = Object.fromEntries(
  Object.values(publishedQualConfig).flatMap(({ id, compactCode }) => compactCode?.prefix ? [[id, compactCode.prefix]] : []),
);

/** Example code for the search field and the copy explaining it. */
export function codeExample(qual: string, explicitConfig?: QualificationConfig): { code: string; explain: string } {
  const config = explicitConfig ?? qualificationConfig(qual);
  const example = config?.compactCode?.example ?? { code: '100AM1', session: 100, block: 'AM', number: 1 };
  const block = paperDisplayName(example.block, config);
  const explain = fillTemplate(
    config?.compactCode?.explainTemplate ?? '「{code}」は第{session}回・{block}・{number}番です。AM／PM（午前／午後でも可）と番号で指定します。',
    { ...example, session: typeof example.session === 'string' ? sessionLabel(example.session, config) : example.session, block },
  );
  return { code: example.code, explain };
}

export function paperDisplayName(block: string, config?: QualificationConfig) {
  return (config?.naming?.blockLabels && Object.hasOwn(config.naming.blockLabels, block)
    ? config.naming.blockLabels[block] : undefined)
    ?? config?.papers?.find((paper) => paper.id === block)?.label
    ?? config?.structure?.blocks?.find((paper) => paper.id === block)?.label
    ?? (block === 'AM' ? '午前' : block === 'PM' ? '午後' : block);
}

export function blockDisplayName(qual: string, block: string, explicitConfig?: QualificationConfig) {
  const config = explicitConfig ?? qualificationConfig(qual);
  return config?.papers?.find((paper) => paper.id === block)?.shortLabel ?? block;
}
export function questionCode(id: string, explicitConfig?: QualificationConfig) {
  const p = parseQid(id);
  return `${p.session}${blockDisplayName(p.qual, p.block, explicitConfig)}${p.number}`;
}
export function questionCodePrefixed(id: string, explicitConfig?: QualificationConfig) {
  const config = explicitConfig ?? qualificationConfig(parseQid(id).qual);
  return `${config?.compactCode?.prefix ?? ''}${questionCode(id, config)}`;
}
