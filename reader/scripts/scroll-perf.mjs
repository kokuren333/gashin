#!/usr/bin/env node
// Scroll frame times, JS on (glass refraction) vs JS off (CSS glass only).
// Usage: node scripts/scroll-perf.mjs <base>
import { chromium } from 'playwright';
const base = process.argv[2].replace(/\/$/, '');
const pass = process.env.GASHIN_STAGING_PASS || 'local-fixture';
const httpCredentials = { username: 'gashin', password: pass };
const browser = await chromium.launch();
for (const js of [true, false]) {
  for (const [name, url] of [['sessions', '/medical/sessions/'], ['question', '/medical/q/120-D-023/']]) {
    const ctx = await browser.newContext({
      httpCredentials, viewport: { width: 390, height: 844 },
    });
    const page = await ctx.newPage();
    if (!js) await page.route('**/*glass*', (r) => r.abort()); // CSS glass only, no refraction module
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
    console.log(JSON.stringify({
      js, screen: name, frames: frames.length, medianMs: pick(0.5), p95Ms: pick(0.95),
      maxMs: frames.length ? +frames.at(-1).toFixed(1) : null,
      over32ms: frames.filter((f) => f > 32).length,
    }));
    await ctx.close();
  }
}
await browser.close();
