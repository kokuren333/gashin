#!/usr/bin/env node
// GASHIN site-data generator (Phase 1). Deterministic and re-runnable.
//
// Inputs (read-only):  ../corpus, ../config, ../curricula, ../explanations-production,
//                      ../explanations (optional)
// Outputs:             ../site-data/**            (spec layout, design-phase0-spec.md)
//                      ../assets-out/**         (publish WebP figure copies -> R2 bucket
//                                                  gashin-assets, served from ASSET_BASE)
//
// Usage: node scripts/gen-site-data.mjs [--skip-figures]
//   --skip-figures   do not require/copy figure files (provisional run before the asset
//                    sync completes). Figure selection is then NOT final; the manifest
//                    records "provisional": true.
//
// Rules implemented (see IMPLEMENTATION_LEDGER.md for the decisions):
//  - public question payload = v1.2 record minus grading / explanation / uncertainties /
//    printNotes / treatment (question-level treatment discloses the disposition -> grading file)
//  - grading cross-checked against corpus/answers; mismatches are printed loudly and excluded
//  - figures: rights_pending / ambiguous / crop_failed -> question excluded;
//    resolved -> "-print" sibling preferred; officially_withheld / missing -> no file
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { activeQualifications } from './gen-qual-config.mjs';
import { excludedBlock, licenseGate } from './license-gate.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// ---------- explanation tables → inline SVG figure (UI round 2) ----------
// Deterministic layout from the structured {title, columns, rows}: estimated glyph widths
// (full-width 15px, half-width 7.5px at 15px font), natural column width from content
// (cap 300px per column, 920px total), greedy line breaking inside cells (explicit
// newlines respected, ASCII runs kept together when they fit, no line-start 、。 etc.).
// Colours = design-language-v2 tokens: text --ink #2E2A26, rule --hairline-strong #D9D0BF,
// header --info-face #EDF2F7.
const SVG_T = { font: 15, lh: 21, px: 10, py: 8, colMax: 300, totalMax: 920, colMin: 56,
  text: '#2E2A26', rule: '#D9D0BF', head: '#EDF2F7', bg: '#FFFFFF',
  family: '"Hiragino Kaku Gothic ProN", "Noto Sans CJK JP", sans-serif' };
const xmlEsc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
function glyphW(ch) {
  const cp = ch.codePointAt(0);
  if (cp < 0x1100 || (cp >= 0xff61 && cp <= 0xff9f)) return SVG_T.font / 2; // ASCII/Latin/Greek, half-width kana
  return SVG_T.font;
}
const textW = (t) => Array.from(t).reduce((w, c) => w + glyphW(c), 0);
const NO_START = new Set(Array.from('、。，．,.）)」』】〕・：:；;！!？?ー々ぁぃぅぇぉっゃゅょァィゥェォッャュョ%％'));
function wrapCell(text, maxW) {
  const out = [];
  for (const para of String(text ?? '').split('\n')) {
    const toks = para.match(/[\x21-\x7e]+|\s|[^]/gu) || [''];
    let line = '', w = 0;
    const push = () => { out.push(line.replace(/\s+$/, '')); line = ''; w = 0; };
    for (const tok of toks) {
      const tw = textW(tok);
      if (w + tw <= maxW || !line || (NO_START.has(Array.from(tok)[0]) && Array.from(tok).length === 1)) { if (!(tok.trim() === '' && !line)) { line += tok; w += tw; } continue; }
      if (tw > maxW) { // long ASCII run: break by glyph
        for (const ch of Array.from(tok)) { const cw = glyphW(ch); if (w + cw > maxW && line) push(); line += ch; w += cw; }
        continue;
      }
      push();
      if (tok.trim() !== '') { line = tok; w = tw; }
    }
    out.push(line.replace(/\s+$/, ''));
  }
  return out;
}
function tableSvg(t) {
  const T = SVG_T;
  const cols = (t.columns || []).map(String);
  const n = Math.max(cols.length, ...(t.rows || []).map((r) => r.length), 1);
  const rows = [cols, ...(t.rows || [])].map((r) => Array.from({ length: n }, (_, i) => String(r[i] ?? '')));
  // natural widths
  let widths = Array.from({ length: n }, (_, i) => Math.min(T.colMax, Math.max(T.colMin, ...rows.map((r) => Math.max(...r[i].split('\n').map(textW)) + 2 * T.px))));
  const total = widths.reduce((a, b) => a + b, 0);
  if (total > T.totalMax) { const k = T.totalMax / total; widths = widths.map((w) => Math.max(T.colMin, Math.floor(w * k))); }
  widths = widths.map((w) => Math.ceil(w));
  const W = widths.reduce((a, b) => a + b, 0) + 1;
  const cells = rows.map((r) => r.map((c, i) => wrapCell(c, widths[i] - 2 * T.px)));
  const heights = cells.map((r) => Math.max(...r.map((ls) => ls.length)) * T.lh + 2 * T.py);
  const H = heights.reduce((a, b) => a + b, 0) + 1;
  const xs = [0]; for (const w of widths) xs.push(xs[xs.length - 1] + w);
  const ys = [0]; for (const h of heights) ys.push(ys[ys.length - 1] + h);
  const parts = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" style="max-width:${W}px" font-family="${xmlEsc(T.family)}" font-size="${T.font}">`);
  parts.push(`<title>${xmlEsc(t.title || '表')}</title>`);
  parts.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="${T.bg}"/>`);
  parts.push(`<rect x="0" y="0" width="${W}" height="${heights[0]}" fill="${T.head}"/>`);
  cells.forEach((r, ri) => r.forEach((ls, ci) => ls.forEach((l, li) => {
    if (!l) return;
    parts.push(`<text x="${xs[ci] + T.px}" y="${ys[ri] + T.py + li * T.lh + 16}" fill="${T.text}"${ri === 0 ? ' font-weight="700"' : ''}>${xmlEsc(l)}</text>`);
  })));
  const grid = [];
  for (const y of ys) grid.push(`M0 ${y + 0.5}H${W}`);
  for (const x of xs) grid.push(`M${x + 0.5} 0V${H}`);
  parts.push(`<path d="${grid.join('')}" stroke="${T.rule}" stroke-width="1" fill="none"/>`);
  parts.push('</svg>');
  return parts.join('');
}

const READER = path.resolve(HERE, '..');
const ROOT = path.resolve(READER, '..');
const CORPUS = path.join(ROOT, 'corpus');
const OUT = path.join(ROOT, 'site-data');
const PUBLIC = path.join(READER, 'public');
const SITE_ORIGIN = 'https://gashin.slophilia.com';
// Package A (2026-12-10): figure assets are delivered from a separate R2-backed host,
// NOT from the Astro dist. The generator writes publish WebP copies to ASSETS_OUT
// (synced to the bucket by scripts/sync-assets-r2.py) and site data references
// absolute URLs on ASSET_BASE.
const ASSET_BASE = process.env.GASHIN_ASSET_BASE || 'https://assets.gashin.slophilia.com';
const ASSETS_OUT = path.join(ROOT, 'assets-out');

const args = new Set(process.argv.slice(2));
const SKIP_FIGURES = args.has('--skip-figures');
// --figure-quals=a,b,c : convert publish WebP copies only for these qualifications
// (incremental injection: existing qualifications' figures already live in R2 and
// re-converting all of them dominates gen time). Site-data output is identical;
// assets-out is NOT wiped in this mode, new files are added alongside.
const FIGURE_QUALS = (() => {
  const a = process.argv.slice(2).find((x) => x.startsWith('--figure-quals='));
  return a ? new Set(a.slice('--figure-quals='.length).split(',').filter(Boolean)) : null;
})();

// ---------- helpers ----------
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const exists = (p) => fs.existsSync(p);
function writeJson(p, data) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(data, null, 1) + '\n');
}
function stable(v) {
  // canonical JSON (sorted keys) for deep comparison
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  if (v && typeof v === 'object') {
    return '{' + Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
  }
  return JSON.stringify(v);
}
const log = (...a) => console.log(...a);
const loud = (...a) => console.error('\n!!!!!!!!!! ' + a.join(' ') + ' !!!!!!!!!!\n');
function rmrf(p) { fs.rmSync(p, { recursive: true, force: true }); }
function walkBlocks(blocks, fn) {
  for (const b of blocks || []) fn(b);
}
function allBlocks(q) {
  const out = [];
  walkBlocks(q.content, (b) => out.push(b));
  for (const o of q.options || []) walkBlocks(o.blocks, (b) => out.push(b));
  return out;
}
const generatedAt = process.env.SOURCE_DATE_EPOCH
  ? new Date(Number(process.env.SOURCE_DATE_EPOCH) * 1000).toISOString()
  : new Date().toISOString();

// ---------- registry ----------
const registry = Object.fromEntries(activeQualifications().map(({ config }) => [config.id, config]));
const qualIds = Object.keys(registry);
const localLedger = path.join(ROOT, 'license-registry.json');
// The staging build root can symlink config/ to the source checkout.
const ledgerPath = exists(localLedger) ? localLedger
  : path.resolve(fs.realpathSync(path.join(ROOT, 'config')), '..', 'license-registry.json');
const licenses = new Map(readJson(ledgerPath).entries.map((entry) => [entry.qualification_id, entry]));

function sessionLabel(config, session) {
  const entries = config.sessionEntries ?? [];
  const entry = entries.find((item) => item.key === String(session))
    ?? entries.find((item) => item.session != null && String(item.session) === String(session));
  return entry?.label ?? (config.naming?.sessionTemplate ?? '第{n}回').replaceAll('{n}', String(session));
}

// ---------- figure resolution ----------
const joinMapCache = new Map();
function loadJoinMap(exam, session, block, kind = 'booklet') {
  const key = `${exam}/${session}/${kind}-${block}`;
  if (joinMapCache.has(key)) return joinMapCache.get(key);
  const p = path.join(CORPUS, 'assets', exam, String(session), `${kind}-${block}`, 'join-map.json');
  const jm = exists(p) ? readJson(p) : null;
  joinMapCache.set(key, jm);
  return jm;
}
function joinMapEntry(jm, assetKey) {
  if (!jm) return null;
  const entries = Array.isArray(jm) ? jm : (jm.entries || jm.figures || jm.assets || jm.map || null);
  if (Array.isArray(entries)) return entries.find((e) => e.assetKey === assetKey) || null;
  if (jm[assetKey]) return jm[assetKey];
  return null;
}
// normalize a corpus-relative asset path ("corpus/assets/x", "assets/x", "/abs/.../corpus/assets/x")
function normAssetPath(p) {
  let s = String(p).replace(/\\/g, '/');
  const i = s.lastIndexOf('assets/');
  if (i >= 0) s = s.slice(i);
  return s; // "assets/{exam}/{session}/booklet-X/file.png"
}
function printSibling(rel) {
  if (/-print\.[a-z0-9]+$/i.test(rel)) return rel;
  return rel.replace(/(\.[a-z0-9]+)$/i, '-print$1');
}

// Publish copies are WebP (SLOPHILIA site standard: display images WebP; og:image stays JPG
// and is produced by gen-ogp.mjs, untouched here). publicPath therefore ends in .webp.
// Dentist strip-tile figures (many same-width, short PNG tiles of ONE figure) are stitched
// into a single WebP at copy time (1 figure = 1 file); see planFigureOutputs().
function webpPath(rel) { return '/' + rel.replace(/\.(png|jpe?g)$/i, '.webp'); }

// returns {status, files:[{src, publicPath, print:boolean}], source}
// Source of truth: the record's own linkStatus/assetFiles when present (medical-119/120, dentist-119);
// otherwise the per-booklet join-map.json ({block, entries:[{assetKey, status, files:[bare names]}]}).
function resolveFigure(q, b) {
  let status = b.linkStatus;
  let files = b.assetFiles;
  let source = 'record';
  let joinPage;
  const parts = (b.assetKey || '').split('/');
  const blk = parts[2] || q.block;
  const kind = parts[3] === 'inline' ? 'inline' : 'booklet'; // assets/{exam}/{session}/{kind}-{block}/
  if (!status || !files) {
    const e = joinMapEntry(loadJoinMap(q.examId, q.session, blk, kind), b.assetKey);
    if (e) {
      source = 'join-map';
      // join-map vocabulary -> AssetLinkStatus: "withheld" = 別冊で公式に非公表 -> officially_withheld
      const js = e.linkStatus || e.status;
      status = status || (js === 'withheld' ? 'officially_withheld' : js);
      // inline join-maps record the QUESTION-PDF page in bookletPdfPage (see entry notes)
      if (e.bookletPdfPage && !b.bookletPdfPage && !b.questionPdfPage) joinPage = { [kind === 'inline' ? 'questionPdfPage' : 'bookletPdfPage']: e.bookletPdfPage };
      files = files || e.assetFiles || e.files || (e.file ? [e.file] : undefined);
    } else source = 'none';
  }
  if (!status) status = 'unresolved_no_linkstatus';
  const out = { status, files: [], source, pages: joinPage || {} };
  if (status === 'resolved') {
    for (const f of files || []) {
      const rel = String(f).includes('/') ? normAssetPath(f) : `assets/${q.examId}/${q.session}/${kind}-${blk}/${f}`;
      const pr = printSibling(rel);
      const usePrint = pr !== rel && exists(path.join(CORPUS, pr));
      const chosen = usePrint ? pr : rel;
      const fileRel = webpPath(chosen);
      out.files.push({ src: path.join(CORPUS, chosen), fileRel, publicPath: ASSET_BASE + fileRel, print: usePrint || /-print\./.test(rel), listed: rel });
    }
  }
  return out;
}

// --- figure output planning: strip stitching ---
// PNG size from the IHDR header (all corpus figure assets are PNG; anything else is
// treated as a single non-stitchable file).
function pngSize(p) {
  try {
    const fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(24);
    fs.readSync(fd, buf, 0, 24, 0);
    fs.closeSync(fd);
    if (buf.readUInt32BE(0) !== 0x89504e47) return null;
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  } catch { return null; }
}
// If a resolved figure consists of >=2 same-width short tiles (dentist strip rasters),
// collapse it to ONE stitched output named after the first tile + "-stitched".
// Multi-panel figures (full-size images) are NOT stitched; each becomes its own WebP.
function planFigureOutputs(infos) {
  for (const r of infos) {
    if (r.status !== 'resolved' || !r.files || r.files.length < 2) continue;
    const sizes = r.files.map((f) => pngSize(f.src));
    if (sizes.some((s) => !s)) continue;
    const w = sizes[0].width;
    if (sizes.every((s) => s.width === w && s.height <= 80)) {
      const first = r.files[0];
      const stitchedRel = first.fileRel.replace(/\.webp$/i, '-stitched.webp');
      r.files = [{ src: first.src, fileRel: stitchedRel, publicPath: ASSET_BASE + stitchedRel, print: false, listed: first.listed, stitched: true, tiles: r.files.map((f) => ({ src: f.src, listed: f.listed })) }];
    }
  }
}

// --- WebP conversion of publish copies ---
async function analyzeLineArt(buf) {
  const { data, info } = await sharp(buf).resize({ width: 256, height: 256, fit: 'inside' }).raw().toBuffer({ resolveWithObject: true });
  const ch = info.channels;
  let bilevel = 0;
  const colors = new Set();
  const n = info.width * info.height;
  for (let i = 0; i + ch - 1 < data.length; i += ch) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    const gray = (r + g + b) / 3;
    if ((gray < 45 || gray > 210) && mx - mn < 30) bilevel++;
    colors.add(((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3));
  }
  return { bilevelFrac: bilevel / n, colors: colors.size };
}
async function encodeWebp(buf) {
  const a = await analyzeLineArt(buf);
  if (a.bilevelFrac >= 0.98 || a.colors <= 512) {
    return { out: await sharp(buf).webp({ lossless: true }).toBuffer(), encoding: 'lossless' };
  }
  return { out: await sharp(buf).webp({ quality: 76 }).toBuffer(), encoding: 'q76' };
}
async function convertFigures(jobs) {
  const res = { done: 0, lossless: 0, lossy: 0, stitched: 0, tiles: 0, bytesIn: 0, bytesOut: 0, entries: [] };
  let idx = 0;
  async function worker() {
    while (idx < jobs.length) {
      const job = jobs[idx++];
      const f = job.file;
      // incremental: an up-to-date publish copy needs no re-encode
      try {
        const dstSt = fs.statSync(job.dst);
        const srcs = f.stitched ? f.tiles.map((t) => t.src) : [f.src];
        if (srcs.every((x) => dstSt.mtimeMs >= fs.statSync(x).mtimeMs)) { res.done++; res.skippedUpToDate = (res.skippedUpToDate || 0) + 1; continue; }
      } catch { /* no output yet */ }
      let buf; let tiles = null;
      if (f.stitched) {
        tiles = f.tiles;
        let totalH = 0, width = 0;
        const heights = [];
        for (const t of tiles) { const m = await sharp(t.src).metadata(); width = m.width; heights.push(m.height); totalH += m.height; }
        let top = 0;
        const comps = tiles.map((t, i) => { const c = { input: t.src, left: 0, top }; top += heights[i]; return c; });
        buf = await sharp({ create: { width, height: totalH, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } } }).composite(comps).png().toBuffer();
        res.stitched++; res.tiles += tiles.length;
      } else {
        buf = fs.readFileSync(f.src);
      }
      const { out, encoding } = await encodeWebp(buf);
      fs.mkdirSync(path.dirname(job.dst), { recursive: true });
      fs.writeFileSync(job.dst, out);
      const bytesIn = f.stitched ? tiles.reduce((s, t) => s + fs.statSync(t.src).size, 0) : fs.statSync(f.src).size;
      res.done++; res.bytesIn += bytesIn; res.bytesOut += out.length;
      if (encoding === 'lossless') res.lossless++; else res.lossy++;
      res.entries.push({ questionId: job.questionId, assetKey: job.assetKey, mode: f.stitched ? 'stitched' : 'single', tiles: f.stitched ? tiles.map((t) => t.listed) : [f.listed], output: f.publicPath, encoding, bytesIn, bytesOut: out.length });
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker));
  return res;
}

// ---------- stimuli ----------
// Two layouts exist in the corpus:
//  (1) "reference" groups: exactly one head member without a reference block (its content holds the
//      case text); the other members carry a {type:"reference"} block.
//  (2) "inline" groups: no member has a reference block; each member's content is self-contained
//      as transcribed. Either the case is repeated in every member, or later members continue the
//      case printed in the first member (e.g. medical-114 B-041/042).
// In both layouts: blocks = head (first member) content excluding its final paragraph block.
// panelFor = members that must show the stimulus panel: reference-group followers, and inline-group
// members whose content does NOT start with the head's first paragraph (continuations).
function paraText(b) { return b && b.type === 'paragraph' ? b.text : null; }
function buildStimuli(questions) {
  const groups = new Map();
  for (const q of questions) {
    if (!q.stimulusId) continue;
    if (!groups.has(q.stimulusId)) groups.set(q.stimulusId, []);
    groups.get(q.stimulusId).push(q);
  }
  const stimuli = {};
  const problems = [];
  const stats = { reference: 0, inline: 0 };
  for (const [sid, qsRaw] of groups) {
    const qs = qsRaw.slice().sort((a, b) => a.number - b.number);
    const hasRef = (q) => (q.content || []).some((b) => b.type === 'reference' && b.stimulusId === sid);
    const nonRef = qs.filter((q) => !hasRef(q));
    let head; let layout;
    if (nonRef.length === 1) { head = nonRef[0]; layout = 'reference'; }
    else if (nonRef.length === qs.length) { head = qs[0]; layout = 'inline'; }
    else { problems.push(`${sid}: ${nonRef.length} members without reference block out of ${qs.length}`); continue; }
    stats[layout]++;
    let lastPara = -1;
    head.content.forEach((b, i) => { if (b.type === 'paragraph') lastPara = i; });
    const blocks = head.content.filter((_, i) => i !== lastPara);
    const firstText = paraText(blocks[0]);
    const panelFor = qs.filter((q) => q.id !== head.id && (layout === 'reference'
      ? true
      : paraText((q.content || [])[0]) !== firstText)).map((q) => q.id);
    stimuli[sid] = {
      id: sid,
      layout,
      headQuestionId: head.id,
      blocks,
      appliesTo: qs.map((q) => q.id),
      panelFor,
    };
  }
  return { stimuli, problems, stats };
}

// ---------- main ----------
rmrf(OUT);
fs.mkdirSync(OUT, { recursive: true });
rmrf(path.join(PUBLIC, 'data'));
if (!SKIP_FIGURES && !FIGURE_QUALS) { rmrf(ASSETS_OUT); rmrf(path.join(PUBLIC, 'assets')); }

const manifest = {
  schemaVersion: '1.0',
  generatedAt,
  sourceCommit: null,
  sourceCommitNote: 'workdir is not a git repository; inputs identified by inputDigest',
  provisional: SKIP_FIGURES,
  qualifications: {},
};
const report = { generatedAt, skipFigures: SKIP_FIGURES, sessions: {}, errors: [], warnings: [] };
const conversionLog = [];
const inputHash = crypto.createHash('sha256');
const publicIndex = {}; // qualId -> per-question metadata for the client

for (const qualId of qualIds) {
  const reg = registry[qualId];
  if (reg.publicationStatus !== 'published') { log(`[skip] ${qualId}: publicationStatus=${reg.publicationStatus}`); continue; }
  const gate = licenseGate(reg, licenses.get(reg.licenseRegistryId ?? qualId));
  if (gate.reason) { loud(`${qualId}: ${gate.reason} -> withheld (license gate)`); continue; }
  for (const warning of gate.warnings) {
    report.warnings.push(`${qualId}: ${warning}`);
    console.warn(`[license gate] ${qualId}: ${warning}`);
  }
  const rightsPath = reg.rightsExceptionsFile && path.join(ROOT, reg.rightsExceptionsFile);
  const rightsEx = rightsPath && exists(rightsPath) ? readJson(rightsPath) : { exceptions: [] };
  const exByKey = new Map((rightsEx.exceptions || []).map((e) => [e.assetKey, e]));
  const qm = { sessions: [] };
  manifest.qualifications[qualId] = qm;
  publicIndex[qualId] = { qualificationId: qualId, sessions: [], questions: [] };

  for (const session of reg.sessions) {
    const sessKey = `${qualId}-${session}`;
    const dir = path.join(CORPUS, 'parsed', qualId, String(session));
    const files = exists(dir) ? fs.readdirSync(dir).filter((f) => /^all-\d+\.json$/.test(f)) : [];
    const golden = path.join(CORPUS, 'golden', `${sessKey}-manifest.json`);
    const answersPath = path.join(CORPUS, 'answers', `${sessKey}.json`);
    if (files.length !== 1 || !exists(golden) || !exists(answersPath)) {
      const reason = `inputs missing: parsed=${files.length} golden=${exists(golden)} answers=${exists(answersPath)}`;
      loud(`${sessKey}: ${reason} -> withheld`);
      qm.sessions.push({ session, status: 'withheld', reason });
      report.sessions[sessKey] = { status: 'withheld', reason };
      continue;
    }
    const raw = fs.readFileSync(path.join(dir, files[0]));
    inputHash.update(raw);
    const data = JSON.parse(raw);
    const questions = data.questions.slice().sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    const answers = readJson(answersPath);
    const ansById = new Map(answers.questions.map((a) => [a.id, a]));
    const goldenM = readJson(golden);
    const excluded = new Map(); // qid -> reasons[]
    const addEx = (qid, why) => { if (!excluded.has(qid)) excluded.set(qid, []); excluded.get(qid).push(why); };
    for (const q of questions) {
      const exclusion = excludedBlock(reg, gate.excludedSubjects, q.block);
      if (exclusion !== undefined) addEx(q.id, `license: excluded subject ${exclusion}`);
    }
    const rightsExcluded = new Set(excluded.keys());

    // --- grading cross-check ---
    const mismatches = [];
    const grading = {};
    for (const q of questions) {
      if (rightsExcluded.has(q.id)) continue;
      const a = ansById.get(q.id);
      if (!a) {
        mismatches.push(`${q.id}: no entry in answers file`);
        addEx(q.id, 'grading: absent from answers file');
        continue;
      }
      if (stable(a.grading) !== stable(q.grading)) {
        mismatches.push(`${q.id}: record=${stable(q.grading)} answers=${stable(a.grading)}`);
        addEx(q.id, 'grading: record/answers mismatch');
        continue;
      }
      const qt = q.treatment ?? null;
      const at = a.treatment ?? null;
      if (qt && at && stable(qt) !== stable(at)) {
        mismatches.push(`${q.id}: treatment record=${stable(qt)} answers=${stable(at)}`);
        addEx(q.id, 'treatment: record/answers mismatch');
        continue;
      }
      grading[q.id] = { grading: a.grading, treatment: at ?? qt ?? a.grading.treatment ?? null };
    }
    for (const a of answers.questions) {
      if (!questions.find((q) => q.id === a.id)) mismatches.push(`${a.id}: in answers but not in parsed records`);
    }
    if (mismatches.length) {
      loud(`${sessKey}: ${mismatches.length} GRADING CROSS-CHECK MISMATCH(ES) — excluded from publication:`);
      for (const m of mismatches) console.error('   ' + m);
      report.errors.push(...mismatches.map((m) => `${sessKey} ${m}`));
    }

    // --- figures ---
    const figStats = { fromRecord: 0, fromJoinMap: 0, noSource: 0, figureBlocks: 0, resolved: 0, printSelected: 0, rasterSelected: 0, withheld: 0, missing: 0, blocking: 0, filesCopied: 0, missingOnDisk: 0 };
    const figByQ = new Map(); // qid -> resolved figure info per block (in order)
    for (const q of questions) {
      if (rightsExcluded.has(q.id)) continue;
      const infos = [];
      for (const b of allBlocks(q)) {
        if (b.type !== 'figure') continue;
        figStats.figureBlocks++;
        const ex = exByKey.get(b.assetKey);
        const r = ex ? { status: ex.status, files: [], rightsException: ex.reason } : resolveFigure(q, b);
        infos.push(r);
        if (r.source === 'record') figStats.fromRecord++; else if (r.source === 'join-map') figStats.fromJoinMap++; else if (!ex) figStats.noSource++;
        if (r.status === 'resolved') {
          figStats.resolved++;
          // e.g. typeset-only booklet figures (join-map note: "no raster image is embedded"): nothing publishable
          if (!r.files.length) { addEx(q.id, `figure ${b.assetKey}: resolved but no asset files (no publishable image)`); figStats.blocking++; figStats.resolvedNoFiles = (figStats.resolvedNoFiles || 0) + 1; }
          for (const f of r.files) {
            if (f.print) figStats.printSelected++; else figStats.rasterSelected++;
            if (!SKIP_FIGURES && !exists(f.src)) {
              figStats.missingOnDisk++;
              addEx(q.id, `figure ${b.assetKey}: file not on disk (${f.listed})`);
            }
          }
        } else if (r.status === 'officially_withheld') figStats.withheld++;
        else if (r.status === 'missing') figStats.missing++;
        else {
          figStats.blocking++;
          addEx(q.id, `figure ${b.assetKey}: linkStatus=${r.status}`);
        }
      }
      figByQ.set(q.id, infos);
    }
    for (const infos of figByQ.values()) planFigureOutputs(infos);

    // --- stimuli ---
    const { stimuli, problems, stats: stimStats } = buildStimuli(questions);
    if (problems.length) {
      loud(`${sessKey}: stimulus grouping problems: ${problems.join('; ')}`);
      report.errors.push(...problems.map((p) => `${sessKey} stimulus ${p}`));
      for (const q of questions) if (q.stimulusId && !stimuli[q.stimulusId]) addEx(q.id, 'stimulus group unresolved');
    }
    // a group is published only if all its members are; otherwise the case text would be partial
    for (const [sid, s] of Object.entries(stimuli)) {
      if (s.appliesTo.some((id) => excluded.has(id))) {
        for (const id of s.appliesTo) if (!excluded.has(id)) addEx(id, `stimulus group ${sid} has an excluded member`);
      }
    }

    // --- public payloads ---
    const pubQuestions = [];
    for (const q of questions) {
      if (excluded.has(q.id)) continue;
      const infos = figByQ.get(q.id);
      let fi = 0;
      const mapBlocks = (blocks) => (blocks || []).map((b) => {
        if (b.type !== 'figure') return b;
        const r = infos[fi++];
        const nb = { type: 'figure', assetKey: b.assetKey, linkStatus: r.status };
        if (b.caption) nb.caption = b.caption;
        if (r.status === 'resolved') nb.assetFiles = r.files.map((f) => f.publicPath);
        const pb = b.bookletPdfPage || r.pages?.bookletPdfPage; if (pb) nb.bookletPdfPage = pb;
        const pq = b.questionPdfPage || r.pages?.questionPdfPage; if (pq) nb.questionPdfPage = pq;
        return nb;
      });
      const pq = {};
      for (const [k, v] of Object.entries(q)) {
        if (['grading', 'explanation', 'uncertainties', 'printNotes', 'treatment'].includes(k)) continue;
        pq[k] = v;
      }
      pq.content = mapBlocks(q.content);
      pq.options = (q.options || []).map((o) => ({ ...o, blocks: mapBlocks(o.blocks) }));
      pubQuestions.push(pq);
    }
    const pubIds = new Set(pubQuestions.map((q) => q.id));
    const pubGrading = Object.fromEntries(Object.entries(grading).filter(([id]) => pubIds.has(id)));
    const pubStimuli = Object.fromEntries(Object.entries(stimuli).filter(([, s]) => s.appliesTo.every((id) => pubIds.has(id))));

    // convert figures to publish WebP copies (canonical corpus PNGs are never modified).
    // Encoding policy (recorded 2026-12-10): line-art / text-heavy images (near-bilevel or
    // few distinct colours — tables, graphs, ECG traces, the typeset print crops) -> lossless
    // WebP so fine lines stay exact; photographic images -> lossy WebP quality 76
    // (SLOPHILIA site standard). Strip-tile figures arrive here as one stitched job.
    if (!SKIP_FIGURES && (!FIGURE_QUALS || FIGURE_QUALS.has(qualId))) {
      const jobs = new Map(); // dst -> job
      for (const q of questions) {
        if (!pubIds.has(q.id)) continue;
        const figBlocks = allBlocks(q).filter((b) => b.type === 'figure');
        figByQ.get(q.id).forEach((r, i) => {
          for (const f of r.files) {
            const dst = path.join(ASSETS_OUT, f.fileRel);
            if (!jobs.has(dst)) jobs.set(dst, { dst, file: f, questionId: q.id, assetKey: figBlocks[i]?.assetKey || null });
          }
        });
      }
      const conv = await convertFigures([...jobs.values()]);
      figStats.filesCopied = conv.done;
      figStats.webpLossless = conv.lossless;
      figStats.webpLossyQ76 = conv.lossy;
      figStats.stitchedFigures = conv.stitched;
      figStats.tilesConsumed = conv.tiles;
      figStats.bytesIn = conv.bytesIn;
      figStats.bytesOut = conv.bytesOut;
      conversionLog.push(...conv.entries);
    }

    // explanations (optional input dir; first wired set = medical-120 digestive
    // pilot, 33 questions, severity clearance PASS 2026-12-10 — preview display)
    // Rights rule (2026-12-10, LEDGER Minds entry): the published site must NOT hyperlink
    // to Minds (minds.jcqhc.or.jp) — cite bibliographically as text, or link to the
    // creating society's own page. Warn loudly if an explanation carries a Minds URL so
    // the wiring step cannot publish one by accident.
    const explDir = path.join(ROOT, 'explanations', qualId, String(session));
    const explanationIds = [];
    if (exists(explDir)) {
      for (const f of fs.readdirSync(explDir).filter((f) => f.endsWith('.json')).sort()) {
        const e = readJson(path.join(explDir, f));
        if (!pubIds.has(e.questionId)) continue;
        if (JSON.stringify(e).includes('minds.jcqhc.or.jp')) loud(`explanation ${e.questionId} contains a Minds URL — must be rendered as bibliographic text, never a hyperlink`);
        // Publish a DISPLAY-ONLY projection: review / clearance / provenance /
        // knowledgeGaps / sourceIds are internal records and never leave the
        // pipeline (display policy 2026-12-10: label 「AI生成」 only, no review
        // status anywhere — including the fetched JSON).
        const pub = {
          questionId: e.questionId,
          summary: e.summary || '',
          keyPoints: e.keyPoints || [],
          optionExplanations: (e.optionExplanations || []).map((o) => ({ label: o.label, verdict: o.verdict, explanation: o.explanation })),
          aiAdvice: e.aiAdvice || '',
          yomimono: e.yomimono || '',
          // UI round 2 (Ren 2026-12-10: no horizontal scrolling): each table is pre-rendered
          // to an inline SVG figure; columns/rows stay for the text alternative.
          tables: (e.tables || []).map((t) => ({ title: t.title || '', svg: tableSvg(t), columns: t.columns || [], rows: t.rows || [] })),
          eraNote: e.eraNote || '',
        };
        writeJson(path.join(OUT, qualId, 'explanations', String(session), f), pub);
        explanationIds.push(e.questionId);
      }
    }

    const excludedIds = [...excluded.keys()].sort();
    const excludedReasons = Object.fromEntries(excludedIds.map((id) => [id, excluded.get(id)]));
    if (rightsExcluded.size && pubQuestions.length === 0) {
      const reason = 'no publishable questions after license and session checks';
      qm.sessions.push({ session, status: 'withheld', reason, questionCount: questions.length,
        publishedQuestionCount: 0, excludedQuestionIds: excludedIds, excludedReasons });
      report.sessions[sessKey] = { status: 'withheld', reason, questions: questions.length, published: 0,
        excluded: excludedIds.length, gradingMismatches: mismatches.length };
      log(`[${sessKey}] ${reason} -> withheld (${excludedIds.length} excluded)`);
      continue;
    }
    writeJson(path.join(OUT, qualId, 'questions', `${session}.json`), {
      schemaVersion: '1.0', examId: qualId, session, questionCount: pubQuestions.length, questions: pubQuestions,
    });
    writeJson(path.join(OUT, qualId, 'grading', `${session}.json`), {
      schemaVersion: '1.0', examId: qualId, session, questions: pubGrading,
    });
    writeJson(path.join(OUT, qualId, 'stimuli', `${session}.json`), {
      schemaVersion: '1.0', examId: qualId, session, stimuli: pubStimuli,
    });

    qm.sessions.push({
      session,
      status: 'published',
      questionsFile: `${qualId}/questions/${session}.json`,
      gradingFile: `${qualId}/grading/${session}.json`,
      stimuliFile: `${qualId}/stimuli/${session}.json`,
      questionCount: questions.length,
      publishedQuestionCount: pubQuestions.length,
      excludedQuestionIds: excludedIds,
      excludedReasons,
      explanationIds,
      goldenManifest: `corpus/golden/${sessKey}-manifest.json`,
      goldenStatus: goldenM.status,
    });
    const blocks = {};
    for (const q of pubQuestions) blocks[q.block] = (blocks[q.block] || 0) + 1;
    publicIndex[qualId].sessions.push({ session, questionCount: pubQuestions.length, blocks });
    for (const q of pubQuestions) {
      const firstPara = (q.content || []).find((b) => b.type === 'paragraph');
      const g = pubGrading[q.id]?.grading?.type;
      publicIndex[qualId].questions.push({
        id: q.id, s: q.session, b: q.block, n: q.number,
        x: firstPara ? Array.from(firstPara.text).slice(0, 40).join('') : '',
        f: allBlocks(q).some((b) => b.type === 'figure') ? 1 : 0,
        st: q.stimulusId ? 1 : 0,
        ex: g === 'excluded' ? 1 : 0, // grading-excluded (not counted in denominators) - disclosed only as a count flag
        e: explanationIds.includes(q.id) ? 1 : 0,
      });
    }
    report.sessions[sessKey] = {
      status: 'published', questions: questions.length, published: pubQuestions.length, excluded: excludedIds.length,
      gradingMismatches: mismatches.length, stimuli: Object.keys(pubStimuli).length, stimulusLayouts: stimStats, stimulusProblems: problems.length,
      figures: figStats, explanations: explanationIds.length,
    };
    log(`[${sessKey}] questions=${questions.length} published=${pubQuestions.length} excluded=${excludedIds.length} ` +
      `gradingMismatch=${mismatches.length} stimuli=${Object.keys(pubStimuli).length} ${JSON.stringify(stimStats)} figures=${JSON.stringify(figStats)}`);
  }
}
manifest.inputDigest = inputHash.digest('hex');
writeJson(path.join(OUT, 'publish-manifest.json'), manifest);

// ---------- coverage (About roadmap / Changelog source) ----------
// Per-qualification coverage from the corpus inventory (target sessions), the Golden
// manifests (verified sessions), and the publish manifest (live sessions).
{
  const goldenByExam = {};
  const gdir = path.join(CORPUS, 'golden');
  if (exists(gdir)) for (const f of fs.readdirSync(gdir)) {
    const m = f.match(/^(.+)-(\d+)-manifest\.json$/);
    if (m) (goldenByExam[m[1]] ||= []).push(Number(m[2]));
  }
  const coverage = { generatedAt, qualifications: [] };
  const idir = path.join(CORPUS, 'inventory');
  if (exists(idir)) for (const f of fs.readdirSync(idir).filter((x) => x.endsWith('.json')).sort()) {
    const inv = readJson(path.join(idir, f));
    const exam = inv.exam || f.replace(/\.json$/, '');
    if (!Object.hasOwn(registry, exam)) continue;
    const target = (inv.sessions || []).map((s) => s.session).sort((a, b) => a - b);
    const golden = (goldenByExam[exam] || []).sort((a, b) => a - b);
    const published = (manifest.qualifications[exam]?.sessions || []).filter((s) => s.status === 'published').map((s) => s.session).sort((a, b) => a - b);
    coverage.qualifications.push({ id: exam, name: registry[exam].shortName ?? registry[exam].displayName, target, golden, published });
  }
  coverage.qualifications.sort((a, b) => (registry[a.id].sortOrder ?? Infinity) - (registry[b.id].sortOrder ?? Infinity)
    || a.name.localeCompare(b.name, 'ja') || a.id.localeCompare(b.id, 'en'));
  writeJson(path.join(OUT, 'coverage.json'), coverage);
}

// NOTE on index.json "ex" flag: grading type "excluded" is an officially published fact, but it
// is still grading data; it is used only for denominator arithmetic on the dashboard after the
// user has answered. To keep the "no answer data before answering" rule strict, the flag is NOT
// shipped in the public index; dashboard denominators use history lastResult instead.
for (const qi of Object.values(publicIndex)) for (const q of qi.questions) delete q.ex;

// ---------- curriculum + assignments ----------
// Full-field medical curriculum (2026-12-11, replaces the digestive-only PoC):
// convertCurriculum emits EVERY chapter of the official 令和6年版出題基準
// (../curricula/medical.json: 必修 + 医学総論 I-IX + 医学各論 I-XIII) as roots,
// each root tagged with its practice area (医学各論 chapter = its own area;
// 必修・総論 = the single cross-cutting area). Node shape is unchanged from the
// partial PoC tree: {id, code, name, level, children} (+ blueprintShare on
// chapter roots, levelMark where the standard prints an a/b/c mark, note where
// the standard carries one). Assignments come from the final adjudicated
// classification (../explanations-production/medical/classification.json:
// Luna + Sol blind independent classification, Sonnet adjudication of the
// disagreements), not from the PoC luna/sol agreement filter.
function convertCurriculum() {
  const src = readJson(path.join(ROOT, 'curricula/medical.json'));
  const small = (s) => {
    const n = { id: s.id, code: String(s.index), name: s.name, level: 'small' };
    if (s.level) n.levelMark = s.level;
    if (s.note) n.note = s.note;
    return n;
  };
  const mid = (mi) => {
    const n = { id: mi.id, code: mi.code, name: mi.name, level: 'mid' };
    // 中項目 that carry their own a/b/c mark (no 小項目 under them) keep it.
    if (mi.level) n.levelMark = mi.level;
    n.children = (mi.smallItems || []).map(small);
    return n;
  };
  const major = (m) => ({
    id: m.id, code: String(m.number), name: m.name, level: 'major',
    children: m.midItems.map(mid),
  });
  const roots = [];
  for (const part of src.parts || []) {
    for (const ch of part.chapters || []) {
      const root = { id: ch.id, code: ch.code || '', name: ch.name, level: 'chapter' };
      if (ch.blueprintShare) root.blueprintShare = ch.blueprintShare;
      root.areaId = ch.id.startsWith('kakuron-') ? ch.id : 'cross-cutting';
      root.children = ch.majorItems.map(major);
      roots.push(root);
    }
  }
  // Practice areas (Neon revision 2026-12-10): the practice entry is 領域 -> 大項目.
  // Each 医学各論 chapter is one area; 必修・総論 together form one cross-cutting
  // area. 中項目 assignments remain in the data only; they are not practice units.
  const kakuronPart = (src.parts || []).find((p) => (p.chapters || []).some((c) => String(c.id).startsWith('kakuron-')));
  const areas = (kakuronPart?.chapters || []).map((c) => ({ id: c.id, code: c.code || '', name: c.name, kind: 'kakuron' }));
  areas.push({ id: 'cross-cutting', code: '', name: '横断（必修・総論）', kind: 'cross' });
  const announcement = (src.sourceDocuments || []).find((d) => d.part === '公表ページ');
  return {
    schemaVersion: '1.0',
    qualificationId: 'medical',
    versionLabel: src.edition,
    isCurrent: true,
    partial: false,
    note: '全版: 必修の基本的事項・医学総論（第Ⅰ〜Ⅸ章）・医学各論（第Ⅰ〜ⅩⅢ章）の全章を収録。curricula/medical.json（令和6年版医師国家試験出題基準の構造化転記）からキー名の付け替えのみで機械変換した。',
    sourceDocument: {
      title: `${src.standardName}（${src.edition}）`,
      publisher: src.compiledBy,
      versionNote: src.appliesFrom,
      ...(announcement ? { announcementPageUrl: announcement.url } : {}),
    },
    sourceDocuments: src.sourceDocuments,
    levelLegend: src.levelLegend,
    roots,
    areas,
  };
}
function buildAssignments(tree) {
  const midToArea = new Map();
  for (const root of tree.roots) {
    (function walk(nodes) {
      for (const n of nodes) {
        if (n.level === 'mid') midToArea.set(n.id, root.areaId);
        walk(n.children || []);
      }
    })(root.children || []);
  }
  const classification = readJson(path.join(ROOT, 'explanations-production/medical/classification.json'));
  const records = (classification.records || []).slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const published = new Set(publicIndex.medical?.questions.map((q) => q.id) || []);
  const assignments = {};
  const stats = {
    classified: records.length, classifiersAgreed: 0, classifiersDisagreed: 0,
    assigned: 0, notPublished: 0, notMidNode: 0, missingCurriculumId: 0,
    duplicateRecords: 0, publishedQuestions: published.size, missingRecord: 0,
    byArea: Object.fromEntries(tree.areas.map((a) => [a.id, 0])),
  };
  const seen = new Set();
  for (const r of records) {
    if (r.classifiersAgreed) stats.classifiersAgreed++; else stats.classifiersDisagreed++;
    if (seen.has(r.id)) { stats.duplicateRecords++; continue; }
    seen.add(r.id);
    if (!r.curriculumId) { stats.missingCurriculumId++; continue; }
    if (!midToArea.has(r.curriculumId)) { stats.notMidNode++; continue; }
    if (!published.has(r.id)) { stats.notPublished++; continue; }
    assignments[r.id] = r.curriculumId;
    stats.assigned++;
    stats.byArea[midToArea.get(r.curriculumId)]++;
  }
  for (const id of published) if (!seen.has(id)) stats.missingRecord++;
  return {
    file: {
      schemaVersion: '1.0', qualificationId: 'medical', curriculumVersion: '令和6年版', partial: false,
      note: `第111〜120回全${stats.classified}問を2モデル（Luna / Sol）でブラインド独立分類し、一致${stats.classifiersAgreed}問・不一致${stats.classifiersDisagreed}問はSonnetが裁定した最終分類（explanations-production/medical/classification.json）を収録。分類タクソノミーは令和6年版出題基準（第118回から適用）で、第111〜117回は旧基準時代の問題を令和6年版の分類体系で分類したもの。公開中の問題で中項目IDに一致するもののみ割当。`,
      rule: 'include iff record.curriculumId is a mid-level node in the r6-full tree && question is published (records are final adjudicated: Luna+Sol blind, Sonnet adjudication on disagreement)',
      assignments,
    },
    stats,
  };
}
const curr = convertCurriculum();
writeJson(path.join(ROOT, 'curricula/medical/r6-full.json'), curr);
const asg = buildAssignments(curr);
writeJson(path.join(ROOT, 'curricula/medical/assignments-full.json'), asg.file);
report.curriculum = { roots: curr.roots.length, midNodes: 0, assignments: asg.stats };
(function walk(nodes) { for (const n of nodes) { if (n.level === 'mid') report.curriculum.midNodes++; walk(n.children || []); } })(curr.roots);
log(`[curriculum] roots=${report.curriculum.roots} mid nodes=${report.curriculum.midNodes} assignments=${JSON.stringify(asg.stats)}`);

// ---------- challenge set ----------
function buildChallenge() {
  const reg = registry.medical;
  const qf = path.join(OUT, 'medical/questions/120.json');
  const gf = path.join(OUT, 'medical/grading/120.json');
  if (!exists(qf)) { loud('challenge: medical-120 not published -> challenge not generated'); return null; }
  const qs = readJson(qf).questions;
  const gr = readJson(gf).questions;
  const suitable = (q) => q.response?.type === 'choice' && q.response?.selectCount === 1 && !q.response?.selectAll &&
    !q.stimulusId && !allBlocks(q).some((b) => b.type === 'figure' || b.type === 'reference') &&
    gr[q.id]?.grading?.type === 'exact_set' && !gr[q.id]?.treatment;
  const blocks = ['A', 'B', 'C', 'D', 'E', 'F'];
  const pools = Object.fromEntries(blocks.map((b) => [b, qs.filter((q) => q.block === b && suitable(q)).sort((x, y) => x.number - y.number)]));
  const picked = [];
  const cursor = Object.fromEntries(blocks.map((b) => [b, 0]));
  let guard = 0;
  while (picked.length < 10 && guard++ < 1000) {
    for (const b of blocks) {
      if (picked.length >= 10) break;
      const q = pools[b][cursor[b]++];
      if (q) picked.push(q.id);
    }
  }
  return {
    schemaVersion: '1.0',
    setId: 'medical-beginner-10',
    version: 1,
    title: '医師国家試験10問チャレンジ',
    qualificationId: reg.id,
    questionIds: picked,
    createdAt: '2026-12-10',
    selectionRule: 'medical-120; response.type=choice, selectCount=1, no selectAll; no figure/reference blocks; no stimulusId; grading.type=exact_set with no treatment; not in excludedQuestionIds; cycle blocks A,B,C,D,E,F taking the next suitable question in official order from each block until 10.',
  };
}
const ch = buildChallenge();
if (ch) {
  const chPath = path.join(OUT, 'challenges', ch.setId, `v${ch.version}.json`);
  writeJson(chPath, ch);
  log(`[challenge] ${ch.setId} v${ch.version}: ${ch.questionIds.join(', ')}`);
  report.challenge = ch;
}

// ---------- real-device check sets (Ren's phone check, 2026-12-10) ----------
// Handpicked published questions covering every input/display pattern, so Ren can
// tap through representative screens on a real device. IDs verified against the
// published site-data at selection time (2026-12-10); a set retires itself on the
// challenge page if any member stops being published.
const REAL_DEVICE_SETS = [
  {
    setId: 'real-device-check', version: 1, title: '実機チェック用セット（医師）', qualificationId: 'medical',
    questionIds: [
      'medical-119-A-075', // numeric input
      'medical-119-C-074', // numeric input
      'medical-119-A-012', // multi-select (2)
      'medical-119-A-070', // multi-select (2)
      'medical-119-C-035', // multi-select (3)
      'medical-119-C-059', // shared stimulus: head
      'medical-119-C-060', // shared stimulus: follower (panel)
      'medical-119-A-011', // figure: photo (q76)
      'medical-113-A-003', // figure: photo (q76)
      'medical-119-A-015', // figure: line-art (lossless), multiple figures
      'medical-119-A-018', // multiple figures (lightbox navigation)
      'medical-113-C-029', // figure: typeset print crop (table)
      'medical-114-D-020', // figure: typeset print crop (graph)
      'medical-117-D-021', // withheld-figure panel
      'medical-117-D-074', // withheld-figure panel
      'medical-119-A-040', // table options
      'medical-120-C-071', // table options
      'medical-119-A-004', // combination options (terms)
      'medical-119-B-001', // combination options (terms)
      'medical-120-A-001', // plain single-answer
    ],
    selectionRule: 'handpicked 2026-12-10 from published medical sessions; one or two per pattern: numeric / multi-select(2,3) / shared-stimulus pair / photo figure / line-art figure / multi-figure / typeset print crop / withheld panel / table options / combination options / plain.',
  },
  {
    setId: 'real-device-check-dentist', version: 1, title: '実機チェック用セット（歯科医師）', qualificationId: 'dentist',
    questionIds: [
      'dentist-119-A-005', // stitched strip figure (single WebP)
      'dentist-119-A-027', // stitched strip figure (single WebP)
      'dentist-119-A-089', // ordering (exact_sequence)
      'dentist-119-A-007', // multi-select
      'dentist-119-A-023', // stitched figure + multi-select
      'dentist-119-A-001', // plain single-answer
    ],
    selectionRule: 'handpicked 2026-12-10 from published dentist-119; patterns: stitched figure / ordering / multi-select / plain.',
  },
];
for (const s of REAL_DEVICE_SETS) {
  const allPublished = s.questionIds.every((id) => {
    const sess = Number(id.split('-')[1]);
    return (manifest.qualifications[s.qualificationId]?.sessions || []).some((x) => x.session === sess && x.status === 'published' && !(x.excludedQuestionIds || []).includes(id));
  });
  if (!allPublished) { loud(`real-device set ${s.setId}: some questions are not published -> set not generated`); continue; }
  writeJson(path.join(OUT, 'challenges', s.setId, `v${s.version}.json`), { schemaVersion: '1.0', createdAt: '2026-12-10', ...s });
  log(`[challenge] ${s.setId} v${s.version}: ${s.questionIds.length} questions`);
}

// ---------- OGP inputs (spec §9) ----------
for (const qualId of Object.keys(manifest.qualifications)) {
  const reg = registry[qualId];
  for (const s of manifest.qualifications[qualId].sessions.filter((s) => s.status === 'published')) {
    const qs = readJson(path.join(OUT, s.questionsFile)).questions;
    const recs = qs.map((q) => {
      const firstPara = (q.content || []).find((b) => b.type === 'paragraph');
      const num3 = String(q.number).padStart(3, '0');
      return {
        pageType: 'question',
        questionId: q.id,
        qualificationName: reg.displayName,
        sessionLabel: sessionLabel(reg, q.session),
        questionLabel: `${q.block}-${q.number}`,
        excerpt: firstPara ? Array.from(firstPara.text).slice(0, 60).join('') : '',
        url: `${SITE_ORIGIN}/${qualId}/q/${q.session}-${q.block}-${num3}/`,
      };
    });
    writeJson(path.join(OUT, 'ogp', qualId, `${s.session}.json`), { schemaVersion: '1.0', records: recs });
  }
}
if (ch) {
  writeJson(path.join(OUT, 'ogp', 'challenges.json'), {
    schemaVersion: '1.0',
    records: [{
      pageType: 'challenge', setId: ch.setId, version: ch.version, title: ch.title,
      qualificationName: registry[ch.qualificationId].displayName, questionCount: ch.questionIds.length,
      url: `${SITE_ORIGIN}/challenge/${ch.setId}/v${ch.version}/`,
    }],
  });
}

// ---------- Worker publish inputs ----------
writeJson(path.join(OUT, 'public-index.json'), publicIndex);
writeJson(path.join(OUT, 'figure-conversion-log.json'), { generatedAt, entries: conversionLog });
writeJson(path.join(OUT, 'generation-report.json'), report);

const totals = Object.values(report.sessions).reduce((t, s) => {
  t.questions += s.questions || 0; t.published += s.published || 0; t.excluded += s.excluded || 0; return t;
}, { questions: 0, published: 0, excluded: 0 });
log(`[total] ${JSON.stringify(totals)} errors=${report.errors.length}${SKIP_FIGURES ? ' (PROVISIONAL: --skip-figures)' : ''}`);
