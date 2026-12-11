#!/usr/bin/env node
// SLOPHILIA contents card for 臥薪嘗胆 (720x480, WebP q76 + same-image JPG).
// Ren 2026-12-11 01:47: present glass KUMA like the other contents cards
// (シン武蔵/KANIKAMA): full-bleed large KUMA portrait, no text/poster layout.
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { fileURLToPath } from 'node:url';
const HERE=path.dirname(fileURLToPath(import.meta.url));
const READER=path.resolve(HERE,'..');
const OUT=path.resolve(READER,'../../goals/slophilia/files/gashin-assets');
const MASTER=path.join(READER,'brand-src','maki-icon-glass-b-alpha.png');
const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="720" height="480" viewBox="0 0 720 480">
<defs>
<linearGradient id="scene" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F7FBFD"/><stop offset=".48" stop-color="#EAF3F8"/><stop offset="1" stop-color="#DCEBF4"/></linearGradient>
<radialGradient id="blue" cx="18%" cy="8%" r="72%"><stop offset="0" stop-color="#9CC9EA" stop-opacity=".48"/><stop offset=".58" stop-color="#B9D9EF" stop-opacity=".18"/><stop offset="1" stop-color="#B9D9EF" stop-opacity="0"/></radialGradient>
<radialGradient id="mint" cx="96%" cy="22%" r="58%"><stop offset="0" stop-color="#BFE5D8" stop-opacity=".42"/><stop offset="1" stop-color="#BFE5D8" stop-opacity="0"/></radialGradient>
<radialGradient id="flame" cx="72%" cy="96%" r="52%"><stop offset="0" stop-color="#F6B26B" stop-opacity=".36"/><stop offset="1" stop-color="#F6B26B" stop-opacity="0"/></radialGradient>
<filter id="soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="18"/></filter>
</defs>
<rect width="720" height="480" fill="url(#scene)"/><rect width="720" height="480" fill="url(#blue)"/><rect width="720" height="480" fill="url(#mint)"/><rect width="720" height="480" fill="url(#flame)"/>
<g fill="#FFFFFF" opacity=".34" filter="url(#soft)"><ellipse cx="104" cy="78" rx="150" ry="54"/><ellipse cx="646" cy="118" rx="138" ry="66"/><ellipse cx="360" cy="458" rx="250" ry="58"/></g>
<g fill="#8FBFDF" opacity=".16" filter="url(#soft)"><circle cx="74" cy="360" r="72"/><circle cx="668" cy="330" r="86"/><circle cx="540" cy="38" r="62"/></g>
</svg>`;
const kuma=await sharp(MASTER).resize(820,820).extract({left:50,top:96,width:720,height:480}).png().toBuffer();
const base=await sharp(Buffer.from(svg)).png().toBuffer();
const composed=await sharp(base).composite([{input:kuma,left:0,top:0}]).flatten({background:'#EAF3F8'}).png().toBuffer();
fs.mkdirSync(OUT,{recursive:true});
await sharp(composed).webp({quality:76}).toFile(path.join(OUT,'contents-card.webp'));
await sharp(composed).jpeg({quality:88,mozjpeg:true}).toFile(path.join(OUT,'contents-card.jpg'));
for(const f of ['contents-card.webp','contents-card.jpg']) console.log(f,fs.statSync(path.join(OUT,f)).size);
