#!/usr/bin/env node
// Glass V4.2 verification: screenshots 390/1280, overflow, glass contrast worst-case,
// scroll frame times under 4x CPU throttle. Usage: node scripts/verify-glass.mjs <base> <outDir> <label>
// Auth via GASHIN_LOCAL_PASS (default local-fixture) / GASHIN_STAGING_PASS.
import { chromium } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2].replace(/\/$/, '');
const out = process.argv[3];
const label = process.argv[4] || 'after';
fs.mkdirSync(out, { recursive: true });
const pass = process.env.GASHIN_STAGING_PASS || process.env.GASHIN_LOCAL_PASS || 'local-fixture';
const httpCredentials = { username: 'gashin', password: pass };
const screens = [
  ['portal', '/'],
  ['qualtop', '/medical/'],
  ['question', '/medical/q/120-D-023/'],
];
const browser = await chromium.launch();
const report = { label, base, overflow: [], glass: null, scroll: null, errors: [] };

for (const w of [390, 768, 1280, 1920]) {
  const ctx = await browser.newContext({
    httpCredentials, viewport: { width: w, height: w === 390 ? 844 : 900 },
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => report.errors.push(`${w}: ${e.message}`));
  for (const [name, url] of screens) {
    await page.goto(base + url, { waitUntil: 'networkidle' });
    await page.waitForTimeout(600);
    const ov = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth, iw: document.documentElement.clientWidth,
    }));
    report.overflow.push({ width: w, screen: name, overflow: ov.sw - ov.iw });
    if (w === 390 || w === 1280) {
      await page.screenshot({ path: `${out}/${label}-${name}-${w}.png` });
    }
    if (w === 390 && name === 'qualtop') {
      // scroll a bit so content sits under the floating chrome, then shoot again
      await page.evaluate(() => window.scrollTo(0, 700));
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${out}/${label}-qualtop-scrolled-390.png` });
      await page.evaluate(() => window.scrollTo(0, 0));
    }
  }
  await ctx.close();
}

// glass introspection + worst-case contrast (floating tint composited over pure black)
{
  const ctx = await browser.newContext({ httpCredentials, viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await page.goto(base + '/medical/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  report.glass = await page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    const parse = (s) => {
      const m = /rgba?\(([^)]+)\)/.exec(s || '');
      if (!m) return null;
      const p = m[1].split(',').map((x) => parseFloat(x));
      return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
    };
    const lum = ({ r, g, b }) => {
      const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const contrast = (c1, c2) => {
      const [l1, l2] = [lum(c1), lum(c2)].sort((a, b) => b - a);
      return (l1 + 0.05) / (l2 + 0.05);
    };
    const over = (fg, bg) => ({
      r: fg.r * fg.a + bg.r * (1 - fg.a),
      g: fg.g * fg.a + bg.g * (1 - fg.a),
      b: fg.b * fg.a + bg.b * (1 - fg.a),
    });
    const strong = parse(cs.getPropertyValue('--glass-strong').trim()) ||
      (() => { const d = document.createElement('div'); d.style.background = cs.getPropertyValue('--glass-strong'); document.body.append(d); const v = parse(getComputedStyle(d).backgroundColor); d.remove(); return v; })();
    const ink = parse(cs.getPropertyValue('--ink').trim()) || { r: 28, g: 33, b: 40, a: 1 };
    const inkSub = parse(cs.getPropertyValue('--ink-sub').trim()) || { r: 72, g: 80, b: 91, a: 1 };
    // V4.3: secondary text ON floating glass uses --ink-sub-float (scoped in global.css)
    const hexRgb = (h) => { const m = /^#([0-9a-f]{6})$/i.exec(h || ''); return m ? { r: parseInt(m[1].slice(0, 2), 16), g: parseInt(m[1].slice(2, 4), 16), b: parseInt(m[1].slice(4), 16), a: 1 } : null; };
    const inkSubFloat = hexRgb(cs.getPropertyValue('--ink-sub-float').trim()) || parse(cs.getPropertyValue('--ink-sub-float').trim()) || inkSub;
    const navLabel = document.querySelector('.bottom-nav a:not([aria-current])');
    const navLabelColor = navLabel ? parse(getComputedStyle(navLabel).color) : null;
    const black = { r: 0, g: 0, b: 0 };
    const faceOnBlack = over(strong, black);
    // pessimistic: cool caustic (.16) AND inner shading ring (.08) both at full strength under text
    const worstOnBlack = over({ r: 28, g: 33, b: 40, a: 0.08 }, over({ r: 120, g: 175, b: 240, a: 0.16 }, faceOnBlack));
    const els = [...document.querySelectorAll('[data-glass]')].map((el) => ({
      tag: el.tagName, cls: el.className.toString().slice(0, 40),
      backdrop: getComputedStyle(el).backdropFilter,
    }));
    return {
      glassStrong: cs.getPropertyValue('--glass-strong').trim(),
      glassFilter: cs.getPropertyValue('--glass-filter').trim(),
      contrastInkOnBlack: +contrast(ink, faceOnBlack).toFixed(2),
      contrastInkSubOnBlack: +contrast(inkSub, faceOnBlack).toFixed(2),
      glassFilterFloat: cs.getPropertyValue('--glass-filter-float').trim(),
      contrastInkSubFloatOnBlack: +contrast(inkSubFloat, faceOnBlack).toFixed(2),
      worstStacked: { ink: +contrast(ink, worstOnBlack).toFixed(2), inkSubFloat: +contrast(inkSubFloat, worstOnBlack).toFixed(2) },
      bottomNavLabelOnBlack: navLabelColor ? +contrast(navLabelColor, faceOnBlack).toFixed(2) : null,
      dataGlassCount: els.length,
      dataGlass: els,
      svgFilters: document.querySelectorAll('svg filter').length,
    };
  });
  await ctx.close();
}

// scroll perf: 390px, 4x CPU throttle, programmatic scroll over qualtop + question
for (const [name, url] of [['sessions', '/medical/sessions/'], ['question', '/medical/q/120-D-023/']]) {
  const ctx = await browser.newContext({ httpCredentials, viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.goto(base + url, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  const frames = await page.evaluate(async () => {
    const times = [];
    let last = performance.now();
    const total = document.documentElement.scrollHeight - innerHeight;
    await new Promise((resolve) => {
      let y = 0;
      const step = (t) => {
        times.push(t - last); last = t;
        y += Math.max(24, total / 90);
        window.scrollTo(0, y);
        if (y < total) requestAnimationFrame(step); else resolve();
      };
      requestAnimationFrame(step);
    });
    return times.slice(2);
  });
  frames.sort((a, b) => a - b);
  const pick = (q) => frames.length ? +frames[Math.min(frames.length - 1, Math.floor(frames.length * q))].toFixed(1) : null;
  (report.scroll ??= {})[name] = {
    frames: frames.length, medianMs: pick(0.5), p95Ms: pick(0.95), maxMs: frames.length ? +frames.at(-1).toFixed(1) : null,
    over32ms: frames.filter((f) => f > 32).length,
  };
  await ctx.close();
}

await browser.close();
fs.writeFileSync(`${out}/report-${label}.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
