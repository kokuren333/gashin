#!/usr/bin/env node
// Build-time static assets for the Worker-rendered site: brand images (薪KUMA), the SHARED
// OG images only — /og/default.jpg + one /og/{qual}.jpg per config/qualifications entry —
// and the KaTeX CSS/fonts vendor copy. Per-question and per-challenge OG images are gone
// (CONTRACT "OG"): question/challenge pages point at their qualification's shared image.
// OG content: wordmark + qualification name + durable scale language. NEVER question
// text/options/answers. Exact question/session counts are NOT shown (Ren 2026-12-11
// 01:20): they stale as content grows; abundance reads via 「数万問」 wording and the
// stacked-glass-sheets motif instead.
// Visual: v5 liquid-glass / inorganic scene built around the glass 薪KUMA candidate B
// (Ren 2026-12-11 01:06: remake the share card from the glass-KUMA design).
// Incremental: skips images whose input record + template version are unchanged.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { activeQualifications } from './gen-qual-config.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const READER = path.resolve(HERE, '..');
const ROOT = path.resolve(READER, '..');
const PUB = path.join(READER, 'public');
// 薪KUMA art: v3 (deadpan, design v4) when 統括 has delivered maki-assets-v3/, else v2. Resolved per
// file, so a partial v3 delivery falls back to v2 for whatever is missing.
const MAKI_V3 = path.join(ROOT, 'maki-assets-v3');
const MAKI_V2 = path.join(ROOT, 'maki-assets-v2');
const CACHE = path.join(READER, '.cache', 'ogp-manifest.json');
const OG_VERSION = 'v5-3';  // v5-2: counts removed (stale as content grows); durable scale language + stacked sheets
// cache key of the per-qualification images: SSR layout (qual-*) + template version
const TEMPLATE_VERSION = `qual-3-${OG_VERSION}`;
const FONT = "'Noto Sans CJK JP', 'Hiragino Kaku Gothic ProN', sans-serif";

const t0 = Date.now();
const mk = (p) => fs.mkdirSync(p, { recursive: true });
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ---------- brand ----------
// Entrance symbol = glass icon candidate B (Ren 2026-12-10). public/brand/ + public/favicon.ico are
// COMMITTED with the glass set; their source of truth is the committed transparent master
// brand-src/maki-icon-glass-b-alpha.png (derived from brand-src/maki-icon-glass-b.png by
// scripts/gen-glass-icon-master.py, numpy, run by hand). scripts/gen-brand-icons.py (Pillow only)
// re-derives icon-192/icon-512/kuma-256/kuma-512/apple-touch-icon/favicon.png/favicon.ico from that
// master on every machine that has python3 + Pillow; without them the committed files are kept.
// Nothing here falls back to v2/v3 icon art any more (no copy of maki-assets-v*/favicon.ico or
// icon-*.png); kuma-256 is glass B too (Ren 2026-12-10 23:04).
mk(path.join(PUB, 'brand')); mk(path.join(PUB, 'og'));
{
  const { execFileSync } = await import('node:child_process');
  const iconArgs = [path.join(HERE, 'gen-brand-icons.py'), PUB];
  try {
    execFileSync('python3', iconArgs, { stdio: 'inherit' });
  } catch (e) {
    console.warn(`[ogp] gen-brand-icons.py failed (${e.message.split('\n')[0]}): keeping the committed glass icons in public/brand as is`);
  }
}
for (const f of ['brand/icon-192.png', 'brand/icon-512.png', 'brand/kuma-512.png', 'brand/kuma-256.png', 'brand/favicon.png', 'brand/apple-touch-icon.png', 'favicon.ico']) {
  if (!fs.existsSync(path.join(PUB, f))) throw new Error(`[ogp] missing committed brand file public/${f}`);
}
if (fs.existsSync(MAKI_V3)) {
  // In-scene expression set (v3 resident, NOT the glass icon): webp (512px, alpha kept) under
  // /brand/expressions/. Accepts expressions/maki-expr-{name}.png (v2 naming) or
  // expressions/{name}.png|webp; v3 wins per name.
  const outDir = path.join(PUB, 'brand', 'expressions');
  mk(outDir);
  const names = new Map();
  for (const dir of [MAKI_V2, MAKI_V3]) {
    const exprDir = path.join(dir, 'expressions');
    if (!fs.existsSync(exprDir)) continue;
    for (const f of fs.readdirSync(exprDir)) {
      const m = /^(?:maki-expr-)?(normal|joy|encourage|thinking|teaching|surprised|cheer|sleepy)\.(png|webp)$/.exec(f);
      if (m) names.set(m[1], path.join(exprDir, f));
    }
  }
  for (const [name, src] of names) await sharp(src).resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).webp({ quality: 88, alphaQuality: 100 }).toFile(path.join(outDir, name + '.webp'));
} else {
  console.warn(`[ogp] ${MAKI_V3} not found: keeping the committed public/brand/expressions (v3) as is`);
}

// ---------- design v5: shared OG images (site default + one per qualification) ----------
// Colours mirror src/styles/tokens.css (liquid-glass light scene).
const V5 = { bg: '#E9EEF4', ink: '#18202A', sub: '#46515E', accent: '#2E7CD6', accentInk: '#1F62B4', flame: '#E86A2C', hair: 'rgba(24,32,42,0.12)' };
// Glass 薪KUMA candidate B as hero: the committed transparent master, laid over as-is.
const GLASS_MASTER = path.join(READER, 'brand-src', 'maki-icon-glass-b-alpha.png');
const kumaBlend = 'over';
async function kumaHero(size) {
  return sharp(GLASS_MASTER).resize(size, size).png().toBuffer();
}

function v5Frame(inner) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<defs>
<linearGradient id="scene" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F4F7FA"/><stop offset=".52" stop-color="#E7EDF4"/><stop offset="1" stop-color="#DCE7F1"/></linearGradient>
<radialGradient id="pool-blue" cx="82%" cy="18%" r="62%"><stop offset="0" stop-color="#7FB6EA" stop-opacity=".42"/><stop offset=".55" stop-color="#7FB6EA" stop-opacity=".13"/><stop offset="1" stop-color="#7FB6EA" stop-opacity="0"/></radialGradient>
<radialGradient id="pool-flame" cx="84%" cy="82%" r="42%"><stop offset="0" stop-color="#F5A15C" stop-opacity=".34"/><stop offset="1" stop-color="#F5A15C" stop-opacity="0"/></radialGradient>
<radialGradient id="pool-white" cx="8%" cy="-8%" r="78%"><stop offset="0" stop-color="#fff" stop-opacity=".96"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
<linearGradient id="panel" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".72"/><stop offset=".48" stop-color="#fff" stop-opacity=".46"/><stop offset="1" stop-color="#fff" stop-opacity=".34"/></linearGradient>
<linearGradient id="sheen" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".72"/><stop offset=".38" stop-color="#fff" stop-opacity=".12"/><stop offset=".62" stop-color="#fff" stop-opacity="0"/></linearGradient>
<filter id="soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="18"/></filter>
</defs>
<rect width="1200" height="630" fill="url(#scene)"/>
<rect width="1200" height="630" fill="url(#pool-white)"/>
<rect width="1200" height="630" fill="url(#pool-blue)"/>
<rect width="1200" height="630" fill="url(#pool-flame)"/>
<g stroke="#FFFFFF" stroke-opacity=".34"><path d="M0 150H1200M0 315H1200M0 480H1200M300 0V630M600 0V630M900 0V630"/></g>
<rect x="54" y="66" width="1092" height="498" rx="48" fill="#8FA9C2" opacity=".28" filter="url(#soft)"/>
<rect x="42" y="42" width="1116" height="546" rx="48" fill="url(#panel)" stroke="#FFFFFF" stroke-opacity=".92" stroke-width="2"/>
<rect x="44" y="44" width="1112" height="542" rx="46" fill="none" stroke="${V5.hair}" stroke-width="1.5"/>
<path d="M92 43H1108" stroke="#fff" stroke-width="3" stroke-linecap="round"/>
<path d="M70 586H1130" stroke="#FFFFFF" stroke-opacity=".55" stroke-width="2" stroke-linecap="round"/>
<polygon points="42,42 520,42 250,588 42,588" fill="url(#sheen)"/>
<g fill="none" stroke="#FFFFFF">
  <circle cx="946" cy="316" r="218" stroke-opacity=".58" stroke-width="2"/>
  <circle cx="946" cy="316" r="176" stroke-opacity=".38" stroke-width="1.5"/>
  <circle cx="946" cy="316" r="248" stroke-opacity=".24" stroke-width="1.5" stroke-dasharray="3 12"/>
  <path d="M760 128C850 72 1038 76 1122 158" stroke-opacity=".78" stroke-width="3" stroke-linecap="round"/>
  <path d="M754 500C858 560 1044 552 1128 466" stroke="#F2A05E" stroke-opacity=".48" stroke-width="3" stroke-linecap="round"/>
</g>
<ellipse cx="946" cy="526" rx="176" ry="24" fill="#7C93AA" opacity=".24" filter="url(#soft)"/>
${inner}
</svg>`;
}
const lockup = `<text x="96" y="126" font-family="${FONT}" font-size="43" font-weight="800" letter-spacing="3" fill="${V5.ink}">臥薪嘗胆</text>
<text x="99" y="162" font-family="${FONT}" font-size="18" font-weight="700" letter-spacing="8" fill="${V5.sub}">GASHIN SHOTAN</text>`;
const eyebrow = `<rect x="96" y="216" width="248" height="42" rx="21" fill="#FFFFFF" fill-opacity=".58" stroke="#FFFFFF" stroke-opacity=".9" stroke-width="1.5"/>
<circle cx="122" cy="237" r="6" fill="${V5.accent}"/><circle cx="140" cy="237" r="6" fill="${V5.flame}"/>
<text x="160" y="247" font-family="${FONT}" font-size="24" font-weight="700" letter-spacing="2" fill="${V5.sub}">国家試験 過去問演習</text>`;
const footer = `<line x1="96" y1="516" x2="1104" y2="516" stroke="${V5.hair}" stroke-width="1.5"/>
<text x="96" y="557" font-family="${FONT}" font-size="23" font-weight="600" fill="${V5.sub}">gashin.slophilia.com</text>
<text x="1104" y="557" text-anchor="end" font-family="${FONT}" font-size="20" font-weight="700" letter-spacing="3" fill="${V5.sub}">A SLOPHILIA PROJECT</text>`;
// Durable scale pill: stacked-sheets glyph (abundance) + wording that stays true as
// content grows. No exact counts, no session ranges.
function scalePill(text) {
  return `<rect x="96" y="410" width="574" height="64" rx="32" fill="#FFFFFF" fill-opacity=".56" stroke="#FFFFFF" stroke-opacity=".92" stroke-width="1.5"/>
<g fill="none" stroke="${V5.accentInk}" stroke-width="3" stroke-linejoin="round">
  <path d="M132 446l22-10 22 10-22 10z" fill="#FFFFFF" fill-opacity=".65"/>
  <path d="M132 436l22-10 22 10"/>
  <path d="M132 426l22-10 22 10"/>
</g>
<text x="196" y="454" font-family="${FONT}" font-size="31" font-weight="700" fill="${V5.sub}">${esc(text)}</text>`;
}
function qualSvg(r) {
  const len = Math.max(1, Array.from(r.displayName).length);
  const fs_ = Math.min(78, Math.floor(660 / len));
  return v5Frame(`${lockup}
${eyebrow}
<text x="94" y="${292 + fs_}" font-family="${FONT}" font-size="${fs_}" font-weight="800" letter-spacing="1" fill="${V5.ink}">${esc(r.displayName)}</text>
${scalePill('公式過去問を、原本どおりに')}
${footer}`);
}
function defaultSvg() {
  return v5Frame(`${lockup}
${eyebrow}
<text x="94" y="318" font-family="${FONT}" font-size="58" font-weight="800" letter-spacing="1" fill="${V5.ink}">数万問以上の過去問を、</text>
<text x="94" y="384" font-family="${FONT}" font-size="58" font-weight="800" letter-spacing="1" fill="${V5.ink}">原本どおりに。</text>
${scalePill('公式資料と照合した過去問演習')}
${footer}`);
}
const kumaOg = await kumaHero(428);
async function writeOg(svg, out) {
  mk(path.dirname(out));
  const base = await sharp(Buffer.from(svg)).png().toBuffer();
  await sharp(base).composite([{ input: kumaOg, left: 742, top: 98, blend: kumaBlend }])
    .flatten({ background: V5.bg }).jpeg({ quality: 88, mozjpeg: true }).toFile(out);
}

// ---------- katex ----------
const kdist = path.join(READER, 'node_modules', 'katex', 'dist');
mk(path.join(PUB, 'vendor', 'katex', 'fonts'));
fs.copyFileSync(path.join(kdist, 'katex.min.css'), path.join(PUB, 'vendor', 'katex', 'katex.min.css'));
for (const f of fs.readdirSync(path.join(kdist, 'fonts')).filter((f) => f.endsWith('.woff2'))) {
  fs.copyFileSync(path.join(kdist, 'fonts', f), path.join(PUB, 'vendor', 'katex', 'fonts', f));
}

// ---------- shared OG (per qualification) ----------
// One image per configured qualification (including those awaiting publication),
// so lib/assets.ts ogImageFor() never points at a missing file for a routable qualification.
const jobs = [];
for (const { config: reg } of activeQualifications()) {
  if (!reg.id || !/^[a-z][a-z-]*$/.test(reg.id) || !reg.displayName) continue;
  const rec = { id: reg.id, displayName: reg.displayName };
  jobs.push({ out: path.join(PUB, 'og', `${reg.id}.jpg`), rec, svg: () => qualSvg(rec) });
}
jobs.unshift({
  out: path.join(PUB, 'og', 'default.jpg'),
  rec: { id: 'default', displayName: '臥薪嘗胆' },
  svg: () => defaultSvg(),
});
let cache = {};
try { cache = JSON.parse(fs.readFileSync(CACHE, 'utf8')); } catch { /* none */ }
const next = {};
let made = 0, skipped = 0, removed = 0;
// drop everything else under public/og/: legacy per-question (og/q/), per-challenge
// (og/challenge/) and v4-static per-qualification (og/qual/) images, and images of
// qualifications no longer configured
const wanted = new Set(jobs.map((j) => j.out));
for (const e of fs.readdirSync(path.join(PUB, 'og'), { withFileTypes: true })) {
  const p = path.join(PUB, 'og', e.name);
  if (e.isDirectory()) { fs.rmSync(p, { recursive: true, force: true }); removed++; }
  else if (!wanted.has(p)) { fs.rmSync(p); removed++; }
}
async function runJob(j) {
  const h = crypto.createHash('sha256').update(TEMPLATE_VERSION + kumaBlend + JSON.stringify(j.rec)).digest('hex').slice(0, 16);
  const rel = path.relative(PUB, j.out);
  next[rel] = h;
  if (cache[rel] === h && fs.existsSync(j.out)) { skipped++; return; }
  await writeOg(j.svg(), j.out);
  made++;
}
for (const j of jobs) await runJob(j);
mk(path.dirname(CACHE));
fs.writeFileSync(CACHE, JSON.stringify(next));
const ogFiles = fs.readdirSync(path.join(PUB, 'og')).length;
console.log(`[ogp] v5 shared images: default + quals=${jobs.length - 1} generated=${made} unchanged=${skipped} removed-legacy=${removed} og-files=${ogFiles} template=${OG_VERSION} kuma=${kumaBlend} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
