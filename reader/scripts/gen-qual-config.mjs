#!/usr/bin/env node
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const configDir = fileURLToPath(new URL('../../config/qualifications/', import.meta.url));
export const generatedPath = fileURLToPath(new URL('../src/lib/qual-config.generated.ts', import.meta.url));

export function readQualifications(dir = configDir, { includeUnderscore = true } = {}) {
  return readdirSync(dir).filter((file) => file.endsWith('.json') && !file.endsWith('.schema.json')
    && (includeUnderscore || !file.startsWith('_'))).sort()
    .map((file) => {
      try {
        return { file, config: JSON.parse(readFileSync(resolve(dir, file), 'utf8')) };
      } catch (error) {
        throw new Error(`${file}: ${error.message}`);
      }
    });
}

export function isExample({ file, config }) {
  return file.startsWith('_') || config.publicationStatus === 'example';
}

export function activeQualifications(records = readQualifications(configDir, { includeUnderscore: false })) {
  return records.filter((record) => !isExample(record));
}

export function templateText(records) {
  const fields = ['id', 'displayName', 'authority', 'shortName', 'sortOrder', 'category', 'naming',
    'papers', 'structure', 'attribution', 'compactCode', 'sessionEntries'];
  const configs = activeQualifications(records).filter(({ config }) => config.publicationStatus === 'published')
    .map(({ config }) => Object.fromEntries(fields.filter((field) => field in config).map((field) => [field, config[field]])))
    .sort((a, b) => (a.sortOrder ?? Infinity) - (b.sortOrder ?? Infinity) || a.id.localeCompare(b.id, 'en'));
  return '// GENERATED — do not edit; run node reader/scripts/gen-qual-config.mjs\n'
    + "import type { QualificationConfig } from './types';\n\n"
    + `export const QUAL_CONFIG = ${JSON.stringify(Object.fromEntries(configs.map((c) => [c.id, c])), null, 2)} satisfies Record<string, QualificationConfig>;\n`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  writeFileSync(generatedPath, templateText());
  console.log('Generated reader/src/lib/qual-config.generated.ts');
}
