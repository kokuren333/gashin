#!/usr/bin/env node
// SLOPHILIA launch-blog card for 臥薪嘗胆 (720x480, WebP q76 + same-image JPG).
// Ren 2026-12-11 01:50: remake the blog article card with glass 薪KUMA.
// Blog cards are text-free scene illustrations: glass KUMA teaching beside a
// stack/open spread of official past-exam sheets in the liquid-glass scene.
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const READER = path.resolve(HERE, '..');
const ASSETS = path.resolve(READER, '../../goals/slophilia/files/gashin-assets');
const KUMA = path.join(ASSETS, 'maki-assets-glass/expressions/maki-expr-teaching.png');

const background = `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="480" viewBox="0 0 720 480">
<defs>
  <linearGradient id="scene" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#F7FBFD"/><stop offset=".48" stop-color="#E8F1F7"/><stop offset="1" stop-color="#D9E9F3"/>
  </linearGradient>
  <radialGradient id="blue" cx="18%" cy="4%" r="76%">
    <stop offset="0" stop-color="#8FC3EA" stop-opacity=".52"/><stop offset=".58" stop-color="#B9D9EF" stop-opacity=".18"/><stop offset="1" stop-color="#B9D9EF" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="mint" cx="98%" cy="18%" r="58%">
    <stop offset="0" stop-color="#BFE5D8" stop-opacity=".44"/><stop offset="1" stop-color="#BFE5D8" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="flame" cx="72%" cy="98%" r="52%">
    <stop offset="0" stop-color="#F6A85E" stop-opacity=".42"/><stop offset="1" stop-color="#F6A85E" stop-opacity="0"/>
  </radialGradient>
  <linearGradient id="paper" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#FFFFFF" stop-opacity=".96"/><stop offset="1" stop-color="#EAF4FA" stop-opacity=".82"/>
  </linearGradient>
  <linearGradient id="glass" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#FFFFFF" stop-opacity=".78"/><stop offset=".52" stop-color="#FFFFFF" stop-opacity=".42"/><stop offset="1" stop-color="#DCECF6" stop-opacity=".58"/>
  </linearGradient>
  <linearGradient id="sheen" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#FFFFFF" stop-opacity=".76"/><stop offset=".42" stop-color="#FFFFFF" stop-opacity=".08"/><stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/>
  </linearGradient>
  <filter id="soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="16"/></filter>
  <filter id="shadow" x="-30%" y="-30%" width="160%" height="170%">
    <feDropShadow dx="0" dy="10" stdDeviation="10" flood-color="#6E8CA6" flood-opacity=".28"/>
  </filter>
</defs>
<rect width="720" height="480" fill="url(#scene)"/>
<rect width="720" height="480" fill="url(#blue)"/>
<rect width="720" height="480" fill="url(#mint)"/>
<rect width="720" height="480" fill="url(#flame)"/>
<g stroke="#FFFFFF" stroke-opacity=".30"><path d="M0 120H720M0 240H720M0 360H720M180 0V480M360 0V480M540 0V480"/></g>
<g fill="#FFFFFF" opacity=".34" filter="url(#soft)">
  <ellipse cx="92" cy="66" rx="142" ry="48"/><ellipse cx="650" cy="96" rx="132" ry="58"/><ellipse cx="390" cy="464" rx="272" ry="54"/>
</g>
<g fill="none" stroke="#FFFFFF">
  <circle cx="508" cy="232" r="190" stroke-opacity=".46" stroke-width="2"/>
  <circle cx="508" cy="232" r="154" stroke-opacity=".30" stroke-width="1.5"/>
  <circle cx="508" cy="232" r="218" stroke-opacity=".20" stroke-width="1.5" stroke-dasharray="3 11"/>
  <path d="M348 78C436 28 594 34 672 104" stroke-opacity=".72" stroke-width="3" stroke-linecap="round"/>
  <path d="M340 392C446 446 602 438 682 366" stroke="#F2A05E" stroke-opacity=".42" stroke-width="3" stroke-linecap="round"/>
</g>

<!-- stacked official question sheets, left -->
<g filter="url(#shadow)">
  <g transform="rotate(-7 150 306)">
    <rect x="48" y="238" width="206" height="142" rx="16" fill="#CFE3F1" opacity=".72"/>
    <rect x="42" y="226" width="206" height="142" rx="16" fill="#E1EEF7" opacity=".82"/>
    <rect x="36" y="214" width="206" height="142" rx="16" fill="url(#paper)" stroke="#FFFFFF" stroke-width="2"/>
    <path d="M62 248h118M62 272h152M62 296h132M62 320h94" stroke="#9DBBD2" stroke-width="7" stroke-linecap="round" opacity=".72"/>
    <circle cx="202" cy="244" r="17" fill="none" stroke="#2E7CD6" stroke-width="6" opacity=".88"/>
    <path d="M62 214l76-34 104 52-76 34z" fill="url(#sheen)" opacity=".55"/>
  </g>
  <g transform="rotate(8 104 150)">
    <rect x="30" y="92" width="148" height="104" rx="14" fill="url(#glass)" stroke="#FFFFFF" stroke-width="2"/>
    <path d="M52 122h82M52 144h104M52 166h66" stroke="#8FB5D2" stroke-width="6" stroke-linecap="round" opacity=".66"/>
    <path d="M132 112l12 13 24-28" fill="none" stroke="#E86A2C" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
  </g>
  <g transform="rotate(-10 626 126)">
    <rect x="566" y="76" width="122" height="92" rx="14" fill="url(#glass)" stroke="#FFFFFF" stroke-width="2"/>
    <path d="M588 106h68M588 128h48" stroke="#8FB5D2" stroke-width="6" stroke-linecap="round" opacity=".62"/>
    <circle cx="656" cy="138" r="13" fill="none" stroke="#2E7CD6" stroke-width="5"/>
  </g>
</g>
<ellipse cx="500" cy="438" rx="190" ry="24" fill="#7C93AA" opacity=".22" filter="url(#soft)"/>
</svg>`;

const foreground = `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="480" viewBox="0 0 720 480">
<defs>
  <linearGradient id="pageL" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0" stop-color="#F8FCFE"/><stop offset="1" stop-color="#E3EEF6"/>
  </linearGradient>
  <linearGradient id="pageR" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0" stop-color="#E8F2F8"/><stop offset="1" stop-color="#FFFFFF"/>
  </linearGradient>
  <linearGradient id="desk" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#FFFFFF" stop-opacity=".72"/><stop offset="1" stop-color="#BFD9EA" stop-opacity=".46"/>
  </linearGradient>
  <filter id="shadow" x="-30%" y="-30%" width="160%" height="170%">
    <feDropShadow dx="0" dy="9" stdDeviation="9" flood-color="#6E8CA6" flood-opacity=".26"/>
  </filter>
</defs>
<!-- open exam booklet on a glass desk -->
<g filter="url(#shadow)">
  <path d="M92 414h536l-34 42H126z" fill="url(#desk)" stroke="#FFFFFF" stroke-width="2"/>
  <path d="M142 402c70-24 138-22 198 8v48c-60-28-128-30-198-8z" fill="url(#pageL)" stroke="#FFFFFF" stroke-width="2"/>
  <path d="M578 402c-70-24-138-22-198 8v48c60-28 128-30 198-8z" fill="url(#pageR)" stroke="#FFFFFF" stroke-width="2"/>
  <path d="M360 410v48" stroke="#A9C4D8" stroke-width="3"/>
  <path d="M176 414c44-11 88-10 132 3M176 432c44-11 88-10 132 3M412 417c44-13 88-14 132-3M412 435c44-13 88-14 132-3" fill="none" stroke="#9DBBD2" stroke-width="5" stroke-linecap="round" opacity=".68"/>
  <circle cx="300" cy="424" r="11" fill="none" stroke="#2E7CD6" stroke-width="4"/>
  <path d="M466 420l10 11 20-23" fill="none" stroke="#E86A2C" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
</g>
</svg>`;

const kuma = await sharp(KUMA).resize(452, 452).png().toBuffer();
const base = await sharp(Buffer.from(background)).png().toBuffer();
const withKuma = await sharp(base)
  .composite([{ input: kuma, left: 270, top: 8 }])
  .png()
  .toBuffer();
const composed = await sharp(withKuma)
  .composite([{ input: Buffer.from(foreground), left: 0, top: 0 }])
  .flatten({ background: '#EAF3F8' })
  .png()
  .toBuffer();

fs.mkdirSync(ASSETS, { recursive: true });
const webp = path.join(ASSETS, 'blog-launch-card.webp');
const jpg = path.join(ASSETS, 'blog-launch-card.jpg');
await sharp(composed).webp({ quality: 76 }).toFile(webp);
await sharp(composed).jpeg({ quality: 88, mozjpeg: true }).toFile(jpg);
for (const f of [webp, jpg]) console.log(path.basename(f), fs.statSync(f).size);
