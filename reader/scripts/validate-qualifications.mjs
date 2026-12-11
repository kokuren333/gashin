#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { activeQualifications, configDir, generatedPath, isExample, readQualifications, templateText } from './gen-qual-config.mjs';
import { excludedBlock, licenseGate } from './license-gate.mjs';

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const root = fileURLToPath(new URL('../../', import.meta.url));
const schema = readJson(join(configDir, 'qualification.schema.json'));
const registry = readJson(join(root, 'license-registry.json'));
const ledger = new Map(registry.entries.map((entry) => [entry.qualification_id, entry]));
const own = (value, key) => Object.hasOwn(value, key);

function isType(value, type) {
  if (type === 'integer') return Number.isSafeInteger(value);
  if (type === 'null') return value === null;
  if (type === 'array') return Array.isArray(value);
  if (type === 'object') return value !== null && typeof value === 'object' && !Array.isArray(value);
  return typeof value === type;
}

// Implements the schema keywords used by qualification.schema.json.
function validateShape(value, rule, path, errors) {
  if (rule.$ref) {
    validateShape(value, schema.$defs[rule.$ref.split('/').at(-1)], path, errors);
    return;
  }
  if (rule.anyOf && !rule.anyOf.some((option) => {
    const problems = [];
    validateShape(value, option, path, problems);
    return problems.length === 0;
  })) errors.push(`${path}: does not match any allowed shape`);
  if (rule.type && ![rule.type].flat().some((type) => isType(value, type))) {
    errors.push(`${path}: expected ${[rule.type].flat().join(' or ')}`);
    return;
  }
  if (rule.enum && !rule.enum.includes(value)) errors.push(`${path}: expected one of ${rule.enum.join(', ')}`);
  if (typeof value === 'string' && ((rule.minLength && value.length < rule.minLength) || (rule.pattern && !new RegExp(rule.pattern).test(value)))) {
    errors.push(`${path}: invalid string ${JSON.stringify(value)}`);
  }
  if (typeof value === 'number' && (value < rule.minimum || value > rule.maximum)) errors.push(`${path}: out of range`);
  if (Array.isArray(value)) {
    if (rule.uniqueItems && new Set(value).size !== value.length) errors.push(`${path}: duplicate item`);
    if (rule.items) value.forEach((item, index) => validateShape(item, rule.items, `${path}[${index}]`, errors));
  }
  if (isType(value, 'object')) {
    for (const key of rule.required ?? []) if (!own(value, key)) errors.push(`${path}.${key}: required`);
    for (const [key, item] of Object.entries(value)) {
      const property = rule.properties && own(rule.properties, key) ? rule.properties[key] : rule.additionalProperties;
      if (property === false) errors.push(`${path}.${key}: unexpected field`);
      else if (property && typeof property === 'object') validateShape(item, property, `${path}.${key}`, errors);
    }
  }
}

function checkTemplate(template, names, label, fail) {
  if (template === undefined) return;
  const remaining = template.replace(/\{(\w+)\}/g, (_, name) => {
    if (!names.includes(name)) fail(`${label}: unknown placeholder {${name}}`);
    return '';
  });
  if (/[{}]/.test(remaining)) fail(`${label}: malformed placeholder`);
}

function checkConfig({ file, config }, normalizeCode, parseFor, errors) {
  const fail = (message) => errors.push(`${file}: ${message}`);
  const stem = file.slice(0, -5);
  if (!file.startsWith('_') && config.id !== stem) fail('id must match filename stem');
  if (config.urlSlug !== config.id) fail('urlSlug must equal id for Worker publishing');
  const papers = config.papers ?? [];
  const paperById = new Map(papers.map((paper) => [paper.id, paper]));
  if (paperById.size !== papers.length) fail('duplicate paper id');
  if (new Set(papers.map((paper) => paper.order)).size !== papers.length) fail('duplicate paper order');
  if (config.structure?.blocks && config.papers) {
    const blocks = config.structure.blocks;
    if (blocks.length !== papers.length || new Set(blocks.map(({ id }) => id)).size !== papers.length
        || blocks.some(({ id, label }) => paperById.get(id)?.label !== label)) {
      fail('structure.blocks must mirror paper ids and labels');
    }
  }
  for (const [id, label] of Object.entries(config.naming?.blockLabels ?? {})) {
    if (config.papers && paperById.get(id)?.label !== label) fail(`naming.blockLabels.${id} must match the paper label`);
  }
  for (const id of Object.keys(config.naming?.blockTitles ?? {})) {
    if (config.papers && !paperById.has(id)) fail(`naming.blockTitles.${id} does not identify a paper`);
  }
  for (const [alias, id] of Object.entries(config.compactCode?.blockAliases ?? {})) {
    if (!normalizeCode(alias) || (config.papers && !paperById.has(id))) fail(`invalid compactCode.blockAliases entry ${alias} → ${id}`);
  }

  const entries = config.sessionEntries;
  if (entries) {
    if (new Set(entries.map((entry) => entry.key)).size !== entries.length) fail('duplicate sessionEntries key');
    const integerEntries = entries.filter((entry) => entry.session != null);
    if (new Set(integerEntries.map((entry) => entry.session)).size !== integerEntries.length) fail('duplicate integer session in sessionEntries');
    if (integerEntries.some((entry) => entry.key !== String(entry.session))) fail('integer session keys must preserve the existing numeric segment');
    if (entries.some((entry) => entry.session == null && /^\d+$/.test(entry.key))) fail('numeric session keys require a matching integer session');
    const published = new Set(integerEntries.filter((entry) => entry.status === 'published').map((entry) => entry.session));
    if (published.size !== config.sessions.length || config.sessions.some((session) => !published.has(session))) {
      fail('published integer sessionEntries must equal sessions');
    }
    const planned = new Set(integerEntries.filter((entry) => entry.status !== 'example').map((entry) => entry.session));
    if (planned.size !== config.plannedSessions.length || config.plannedSessions.some((session) => !planned.has(session))) {
      fail('integer sessionEntries must cover plannedSessions, including published and withheld states');
    }
    for (const entry of entries) {
      if (entry.codeAliases?.some((alias) => !normalizeCode(alias))) fail(`session ${entry.key} has an empty normalized code alias`);
    }
  }
  const { notification, notification_required: legacy } = config.license;
  if (notification && legacy !== undefined && notification.required !== legacy) {
    fail('license.notification.required must match notification_required');
  }

  const sessionTemplate = config.naming?.sessionTemplate;
  checkTemplate(sessionTemplate, ['n'], 'naming.sessionTemplate', fail);
  if (sessionTemplate && !sessionTemplate.includes('{n}')) fail('naming.sessionTemplate must contain {n}');
  checkTemplate(config.attribution?.sourceTemplate, ['authority', 'displayName'], 'attribution.sourceTemplate', fail);
  checkTemplate(config.attribution?.questionSourceTemplate,
    ['authority', 'exam', 'session', 'sessionNumber', 'block', 'blockCode', 'number', 'pages', 'sourcePdf', 'answerSourceLabel'],
    'attribution.questionSourceTemplate', fail);
  checkTemplate(config.compactCode?.explainTemplate, ['code', 'session', 'block', 'number'], 'compactCode.explainTemplate', fail);
  const example = config.compactCode?.example;
  if (example) {
    const parsed = parseFor(config.id, normalizeCode(example.code), config);
    if (parsed?.session !== example.session || parsed?.block !== example.block || parsed?.number !== example.number) {
      fail(`compactCode.example does not parse as declared (got ${JSON.stringify(parsed)})`);
    }
  }
}

async function main() {
  // The Reader uses bundler-style imports. Resolve them during dependency-free Node checks.
  const { registerHooks } = await import('node:module');
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
        const candidate = new URL(`${specifier}.ts`, context.parentURL);
        if (existsSync(candidate)) return next(candidate.href, context);
      }
      return next(specifier, context);
    },
  });
  if (!existsSync(generatedPath)) throw new Error('Generated config is missing. Run node reader/scripts/gen-qual-config.mjs');
  const { normalizeCode, parseFor } = await import('../src/lib/search-code.ts');
  const records = readQualifications();
  const errors = [];
  const ids = new Set();
  const prefixes = new Map();
  for (const record of records) {
    const { file, config } = record;
    const priorErrors = errors.length;
    validateShape(config, schema, file, errors);
    if (errors.length !== priorErrors) continue;
    checkConfig(record, normalizeCode, parseFor, errors);
    if (ids.has(config.id)) errors.push(`${file}: duplicate qualification id ${config.id}`);
    ids.add(config.id);
    if (config.compactCode?.prefix) { // prefix uniqueness across ALL configs (incl. drafts/examples): display IDs must never collide when a qualification is added
      const prefix = normalizeCode(config.compactCode.prefix).toLowerCase();
      if (!prefix) errors.push(`${file}: empty normalized prefix`);
      if (prefixes.has(prefix)) errors.push(`${file}: prefix collides with ${prefixes.get(prefix)}`);
      prefixes.set(prefix, file);
    }

    const entry = ledger.get(config.licenseRegistryId ?? config.id);
    if (config.licenseRegistryId && !entry) errors.push(`${file}: licenseRegistryId does not exist in the registry`);
    if (!isExample(record) && config.publicationStatus === 'published') {
      const gate = licenseGate(config, entry);
      if (gate.reason) errors.push(`${file}: license gate: ${gate.reason}`);
      for (const warning of gate.warnings) console.warn(`${file}: license gate warning: ${warning}`);
    }
  }
  if (!errors.length && readFileSync(generatedPath, 'utf8') !== templateText(records)) {
    errors.push('Generated config drift. Run node reader/scripts/gen-qual-config.mjs');
  }
  if (errors.length) throw new Error(errors.join('\n'));
  console.log(`Validated ${records.length} qualifications (${activeQualifications(records).length} active configs, ${records.filter(isExample).length} examples); generated module is current.`);
  if (process.argv.includes('--self-test')) await selfTest(records);
}

main().catch((error) => { console.error(error.stack ?? error.message); process.exitCode = 1; });

function gateVectors(configs) {
  const permitted = { status: 'verified_permitted', license: {} };
  const conditional = (license) => ({ status: 'verified_conditional', license });
  const medical = configs.get('medical');
  const ipa = configs.get('ipa-ap');
  const actual = (config) => ledger.get(config.licenseRegistryId ?? config.id);
  const radio = { license: { excludedSubjects: ['英語'] }, papers: [{ id: 'English', subject: '英語' }] };
  const radioEntry = (modification) => conditional({ reproduction: 'conditional', modification });
  const electric = (recordedAt) => ({ license: { notification: { required: true, recordedAt } } });
  const vectors = [
    ['dental-hygienist', { license: { reproduction: true } }, ledger.get('dental-hygienist'), 'question reproduction prohibited'],
    ['questionText override', { license: { reproduction: true, materials: { questionText: { reproduction: false } } } }, permitted, 'question reproduction prohibited'],
    ['answer reproduction prohibited', { license: { materials: { answers: { reproduction: false } } } }, permitted, 'answer reproduction prohibited'],
    ['radio unknown', radio, radioEntry('unknown'), 'modification unknown'],
    ['radio excludes English', radio, radioEntry('allowed_with_disclosure'), null, [], ['英語']],
    ['electric unrecorded', electric(null), conditional({ notification_required: true }), 'required notification has no recordedAt'],
    ['electric recorded', electric('2026-12-10'), conditional({ notification_required: true }), null],
    ['registry notification overrides config', { license: { notification_required: false } }, conditional({ notification_required: true }), 'required notification has no recordedAt'],
    ['IPA conditional', ipa, actual(ipa), null, ['commercial_use conditional', 'purposeCondition applies']],
    ['medical', medical, actual(medical), null],
    ['registry status', { license: {} }, { status: 'restricted' }, 'registry status: restricted'],
    ['commercial unknown', { license: { commercial_use: 'unknown' } }, permitted, 'commercial_use unknown'],
    ['commercial prohibited', { license: {} }, conditional({ commercial_use: 'prohibited' }), 'commercial_use prohibited'],
    ['conditional exclusions undeclared', { license: { reproduction: 'conditional', excludedSubjects: [] } }, permitted, 'conditional reproduction has no declared exclusions or material permissions'],
    ['conditional material permission', { license: { reproduction: 'conditional', materials: { questionText: { reproduction: true } } } }, permitted, null],
    ['nested unknown', { license: { other: [{ scope: 'unknown' }] } }, permitted, 'license contains unknown value'],
    ['missing attribution templates', { license: { attribution_required: true } }, permitted, null, ['attribution required without attribution templates']],
  ];
  return vectors.map(([name, config, entry, reason, warnings = [], excludedSubjects = config.license.excludedSubjects ?? []]) =>
    ({ name, config, entry, expected: { status: entry.status, reason, warnings, excludedSubjects } }));
}

function verifyGates(configs, currentIds) {
  const vectors = gateVectors(configs);
  for (const { name, config, entry, expected } of vectors) {
    assert.deepEqual(licenseGate(config, entry), expected, name);
  }
  const radio = vectors.find(({ name }) => name === 'radio excludes English');
  assert.equal(excludedBlock(radio.config, radio.expected.excludedSubjects, 'English'), '英語');
  assert.equal(excludedBlock(radio.config, ['English'], 'English'), 'English');
  assert.equal(excludedBlock(radio.config, radio.expected.excludedSubjects, 'Law'), undefined);
  console.log(`PASS JavaScript license gate (${vectors.length} shared vectors; exclusion by subject and by paper id)`);

  const result = execFileSync('python3', ['-B', '-c', `
import json
import sys
from pathlib import Path
from unittest.mock import Mock, patch
import publish

data = json.load(sys.stdin)
vectors = data["vectors"]
for vector in vectors:
    actual = publish.license_gate(vector["config"], vector["entry"])
    expected = vector["expected"]
    assert actual == (expected["status"], expected["reason"], expected["warnings"], expected["excludedSubjects"]), vector["name"]
radio = next(vector for vector in vectors if vector["name"] == "radio excludes English")
config = {"id": "radio", **radio["config"]}
row = {"id": "radio-1-English-001", "session": 1, "block": "English", "number": 1}
for excluded in (["英語"], ["English"]):
    with patch.object(publish, "read", side_effect=[{"questions": [row]}, {}, {}]):
        try:
            publish.load_session(Path("."), config, {"session": 1, "status": "published"}, {}, excluded)
        except ValueError as exc:
            assert "license excluded subject" in str(exc)
        else:
            raise AssertionError("publisher accepted an excluded question bundle")
publish.check_excluded_block(config, ["英語"], "Law", "radio-1-Law-001")
configs = publish.qualification_configs(publish.ROOT / "config" / "qualifications")
ledger = {entry["qualification_id"]: entry for entry in publish.read(publish.ROOT / "license-registry.json")["entries"]}
for qual in data["currentIds"]:
    cfg = configs[qual]
    result = publish.license_gate(cfg, ledger[cfg["licenseRegistryId"]])
    assert result[1:] == (None, [], []), (qual, result)
assert "ipa-ap" not in configs and "_example-ipa-ap" not in configs
fixture_dir = Mock()
fixture_dir.glob.return_value = [Path("unprefixed.json"), Path("_underscore.json"), Path("valid.json"), Path("qualification.schema.json")]
with patch.object(publish, "read", side_effect=[{"publicationStatus": "example"}, {"publicationStatus": "published"}]) as read:
    assert list(publish.qualification_configs(fixture_dir)) == ["valid"]
    assert read.call_count == 2
assert publish.question_codes("physical-therapist-61-AM-040", configs["physical-therapist"]) == ("61AM40", "PT61AM40")
assert publish.question_codes("pharmacist-102-jissen-201", configs["pharmacist"]) == ("102実践201", "薬102実践201")
print(f"PASS Python license gate ({len(vectors)} shared vectors; excluded bundle rejected by subject and paper id)")
print(f"PASS Python publish enumeration ({len(data['currentIds'])} eligible current configs; schema and IPA example skipped)")
print("PASS Python compact codes (PT and continuous paper)")
`], { cwd: join(root, 'worker-render'), input: JSON.stringify({ vectors, currentIds }), encoding: 'utf8' });
  process.stdout.write(result);
}

async function selfTest(records) {
  const { normalizeCode, parseFor, splitPrefix } = await import('../src/lib/search-code.ts');
  const { blockDisplayName, codeExample, QUAL_PREFIX, publishedQualConfig, questionCode, questionCodePrefixed,
    questionPath, questionLabel, qidSlug, sessionLabel } = await import('../src/lib/ids.ts');
  const { sourceNote } = await import('../src/lib/render.ts');
  const { search } = await import('../src/lib/search-handler.ts');
  const fe = await import('../src/components/qual-labels.ts');
  const configs = new Map(records.map(({ config }) => [config.id, config]));
  const current = activeQualifications();
  assert.deepEqual(current, activeQualifications(records));
  assert.deepEqual(activeQualifications([
    { file: 'unprefixed.json', config: { publicationStatus: 'example' } },
    { file: '_underscore.json', config: { publicationStatus: 'published' } },
  ]), []);

  // Compatibility fixtures for the eleven qualifications in this migration.
  const expected = [
    ['medical', '医', '120B47', 120, 'B', 47, 'B問題', 'A／B／C／Dの冊子記号と番号で指定します。', 'ABCDEFGHI'],
    ['dentist', '歯', '119A5', 119, 'A', 5, 'A問題', 'A／B／C／Dの冊子記号と番号で指定します。', 'ABCD'],
    ['pharmacist', '薬', '102実践201', 102, 'jissen', 201, '実践問題', '「102必須15」のように必須／理論／実践で指定できます。'],
    ['nurse', '看', '115AM47', 115, 'AM', 47, '午前'],
    ['phn', '保', '112PM30', 112, 'PM', 30, '午後'],
    ['midwife', '助', '109AM30', 109, 'AM', 30, '午前'],
    ['radiographer', '放', '78PM40', 78, 'PM', 40, '午後'],
    ['lab-technologist', '検', '72AM40', 72, 'AM', 40, '午前'],
    ['physical-therapist', 'PT', '61AM40', 61, 'AM', 40, '午前'],
    ['occupational-therapist', '作', '61PM40', 61, 'PM', 40, '午後'],
    ['dietitian', '栄', '40AM40', 40, 'AM', 40, '午前'],
  ];
  const currentIds = expected.map(([id]) => id);
  verifyGates(configs, currentIds);
  const foot = '問題と正答は' + ['厚生', '労働省'].join('') + 'の公式公表資料から転記し、原本と照合しています。出典: '
    + ['厚生', '労働省'].join('') + 'ウェブサイト（公共データ利用規約 第1.0版に基づき、転記・レイアウト変更等の加工を行っています）。';
  const authority = ['厚生', '労働省'].join('');
  let testedNotes = 0;
  for (const [id, prefix, code, session, block, number, display, suffix, letters] of expected) {
    const conf = configs.get(id);
    const qid = `${id}-${session}-${block}-${String(number).padStart(3, '0')}`;
    const sessionText = '第' + session + '回';
    const explain = `「${code}」は${sessionText}・${display}・${number}番です。`
      + (suffix ?? 'AM／PM（午前／午後でも可）と番号で指定します。');
    assert.deepEqual(codeExample(id), { code, explain }, id);
    assert.equal(QUAL_PREFIX[id], prefix, id);
    assert.deepEqual(parseFor(id, normalizeCode(code)), { session, block, number }, id);
    assert.equal(questionCode(qid), code, id);
    assert.equal(questionCodePrefixed(qid), prefix + code, id);
    assert.equal(qidSlug(qid), qid.slice(id.length + 1), id);
    assert.equal(questionPath(qid), `/${id}/q/${qidSlug(qid)}/`, id);
    assert.equal(questionLabel(qid), `${block}-${number}`, id);
    const sections = id === 'pharmacist';
    const paperLabels = letters ? [...letters].map((letter) => [letter, letter, letter + 'ブロック', letter])
      : sections ? [['hissu', '必須', '必須問題', '必須'], ['riron', '理論', '理論問題', '理論'], ['jissen', '実践', '実践問題', '実践']]
        : [['AM', '午前', '午前', 'AM'], ['PM', '午後', '午後', 'PM']];
    for (const [paperId, label, title, shortLabel] of paperLabels) {
      assert.equal(fe.blockLabelOf(conf, paperId), label, id);
      assert.equal(fe.blockTitleOf(conf, paperId), title, id);
      assert.equal(blockDisplayName(id, paperId), shortLabel, id);
    }
    assert.equal(fe.blockKindOf(conf, paperLabels.map(([key]) => key)), sections ? '区分' : 'ブロック', id);
    assert.equal(fe.curriculumLabelOf(conf), '出題基準', id);
    assert.equal(fe.sessionUnitOf(conf), '回', id);
    assert.equal(fe.sessionGroupLabelOf(conf), '年度別', id);
    assert.equal(fe.bookletLabelOf(conf), '冊子', id);
    assert.equal(fe.footerAttributionOf(conf), foot, id);
    assert.equal(fe.sessionLabelOf(conf, session), sessionText, id);
    assert.equal(sessionLabel(session, id), sessionText, id);
    assert.equal(sessionLabel(session), sessionText, id);
    const shortLabel = paperLabels.find(([key]) => key === block)[3];
    const question = { id: qid, block, session, number };
    for (const [anchor, expectedAnchor] of [
      [undefined, ''],
      [{ sourcePdfName: 'a&b.pdf' }, '（a&amp;b.pdf）'],
      [{ startPage: 2, endPage: 4 }, 'p.2–4'],
      [{ startPage: 2, endPage: 4, sourcePdfName: 'a&b.pdf' }, 'p.2–4（a&amp;b.pdf）'],
      [{ startPage: 2, endPage: 2, sourcePdfName: 'a&b.pdf' }, 'p.2（a&amp;b.pdf）'],
    ]) {
      const note = `<p class="source-note">出典: ${sessionText}${conf.displayName} ${shortLabel}問題 ${expectedAnchor}／正答: ${authority}公表の正答</p>`;
      assert.equal(sourceNote({ ...question, anchor }, conf.displayName), note, id);
      testedNotes++;
    }
  }
  console.log(`PASS Reader and FE display (${expected.length} exact code examples, footers, session labels, block labels/titles and QID/code samples; ${testedNotes} exact source notes)`);

  const ipa = configs.get('ipa-ap');
  const ipaPrefix = { [ipa.id]: ipa.compactCode.prefix };
  assert.ok(!current.some(({ config }) => config.id === ipa.id));
  assert.ok(!own(publishedQualConfig, ipa.id));
  assert.ok(!readFileSync(generatedPath, 'utf8').includes('ipa-ap'));
  const ipaQuery = { session: '2025-spring', block: 'AM', number: 1 };
  assert.deepEqual(splitPrefix('AP2025春午前1', ipaPrefix), { qual: ipa.id, rest: '2025春午前1' });
  assert.deepEqual(splitPrefix('AP2025春午前1'), { rest: 'AP2025春午前1' });
  assert.deepEqual(parseFor(ipa.id, '2025春午前1', ipa), ipaQuery);
  assert.deepEqual(parseFor(ipa.id, normalizeCode('令和7年度 春期 午前 問1'), ipa), ipaQuery);
  assert.equal(sessionLabel('2025-spring', ipa), '令和7年度 春期');
  assert.equal(codeExample(ipa.id, ipa).explain, '「2025春午前1」は令和7年度 春期・午前・1番です。年度と期（例：2025春）、時間区分、問番号で指定します。');
  assert.equal(sourceNote({ ...ipaQuery, id: 'ipa-ap-2025-spring-AM-001' }, ipa.displayName, ipa),
    '<p class="source-note">出典：令和7年度 春期 応用情報技術者試験 午前 問1</p>');
  assert.equal(sourceNote({ id: 'unknown-12-A-001', block: 'A', session: 12, number: 1 }, '試験'),
    '<p class="source-note">出典: 第12回試験 A問題 ／正答</p>');
  console.log(`PASS JS generator enumeration (${current.length} active configs for site data and OGP; IPA example absent from the generated module)`);
  console.log('PASS IPA explicit-config alias, prefix, label, example, source-note and generic fallback');

  const single = { id: 'single', papers: [{ id: 'A', label: '一部', shortLabel: 'A', order: 1, numbering: 'restart' }] };
  assert.deepEqual(parseFor('single', '47', single), { number: 47 });
  assert.deepEqual(parseFor('empty', '47', { id: 'empty', papers: [] }), { number: 47 });
  assert.deepEqual(parseFor('pharmacist', '47'), { session: 4, block: undefined, number: 7 });
  assert.equal(parseFor('medical', '47'), null);
  assert.equal(parseFor('nurse', '47'), null);
  assert.deepEqual(parseFor('medical', '120i47'), { session: 120, block: 'I', number: 47 });
  assert.deepEqual(parseFor('nurse', normalizeCode('第１１５回／前‐問４７')), { session: 115, block: 'AM', number: 47 });
  assert.deepEqual(parseFor('pharmacist', '102理91'), { session: 102, block: 'riron', number: 91 });
  assert.deepEqual(parseFor('pharmacist', '102JISSEN201'), { session: 102, block: 'jissen', number: 201 });
  assert.deepEqual(splitPrefix('PT61AM40', { other: 'P', ...QUAL_PREFIX }), { qual: 'physical-therapist', rest: '61AM40' });
  const overlap = {
    id: 'overlap',
    papers: [{ id: 'A', label: '部', shortLabel: 'A', order: 1, numbering: 'restart', aliases: ['B'] },
      { id: 'B', label: '部門', shortLabel: 'B', order: 2, numbering: 'restart' }],
    compactCode: { blockAliases: { B: 'B' } },
    sessionEntries: [
      { key: 'spring', label: '春期', status: 'planned', codeAliases: ['春'] },
      { key: 'late-spring', label: '晩春', status: 'planned', codeAliases: ['春2'] },
    ],
  };
  assert.deepEqual(parseFor(overlap.id, '春2部門5', overlap), { session: 'late-spring', block: 'B', number: 5 });
  assert.deepEqual(parseFor(overlap.id, 'B5', overlap), { session: undefined, block: 'B', number: 5 });

  const selectedCurrent = (qual) => currentIds.includes(qual);
  const checkSearch = async (raw, qual, expectedBindings) => {
    const bindings = [];
    const result = await search({
      INDEX: {
        prepare(sql) {
          assert.match(sql, /p\.qual IN \(\?/);
          assert.match(sql, /p\.publication_status = 'published'/);
          assert.match(sql, /s\.status = 'published'/);
          assert.match(sql, /q\.license_status IN/);
          return { bind(...values) {
            const placeholders = sql.match(/p\.qual IN \(([?, ]+)\)/)[1].split(',').length;
            const quals = values.slice(1, 1 + placeholders).filter((id) => currentIds.includes(id));
            if (quals.length) bindings.push([values[0], ...quals, ...values.slice(1 + placeholders)]);
            return { all: async () => ({ results: [] }) };
          } };
        },
      },
    }, raw, qual);
    assert.deepEqual(bindings, expectedBindings, raw);
    if (selectedCurrent(qual) || expectedBindings.length) assert.equal(result.parsedAny, !!expectedBindings.length, raw);
  };
  const ampm = ['nurse', 'phn', 'midwife', 'radiographer', 'lab-technologist', 'physical-therapist', 'occupational-therapist', 'dietitian'];
  await checkSearch('47', null, [[7, 'pharmacist', 4]]);
  await checkSearch('120B47', null, [[47, 'medical', 'dentist', 'B', 120]]);
  await checkSearch('115AM47', null, [[47, ...ampm, 'AM', 115]]);
  await checkSearch('医120B47', 'dentist', [[47, 'medical', 'B', 120]]);
  await checkSearch('PT61AM40', null, [[40, 'physical-therapist', 'AM', 61]]);
  await checkSearch('120B47', 'dentist', [[47, 'dentist', 'B', 120]]);
  await checkSearch('47', 'nurse', []);
  console.log('PASS search aliases, longest prefix, legacy continuous digits, single-paper digits and grouped D1 bindings (local stub)');

  const legacy = Object.fromEntries(schema.required.map((field) => [field, configs.get('medical')[field]]));
  legacy.license = { ...legacy.license };
  legacy.schemaVersion = '1.0';
  for (const field of ['terms_title', 'reproduction', 'excludedSubjects', 'notification']) delete legacy.license[field];
  const errors = [];
  validateShape(legacy, schema, 'medical.v1.json', errors);
  checkConfig({ file: 'medical.json', config: legacy }, normalizeCode, parseFor, errors);
  assert.deepEqual(errors, []);
  console.log('PASS backward-compatible v1 validation');
}
