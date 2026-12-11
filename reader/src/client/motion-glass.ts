/* Glass flagship motion flagship (motion-max lane 2026-12-11) — the JS half of styles/motion-max.css.

   Loaded lazily from Base.astro only while <html data-theme="glass"> (and again if the user
   switches to it). Layers on top of lane A (client/motion.ts) — it never edits lane A's state,
   it only reads lane A's hooks (data-motion-dir on #runner, the .m-fb-* feedback classes,
   --m-rx/--m-ry tilt vars, --motion-tilt token) and glassmax.ts' documented hooks
   (<html data-glassmax>, .gm-canvas, the 'gashin:themechange' event).

   Cost model — no continuous rAF:
   - scroll specular: one rAF per frame ONLY while scrolling or while the spring settles after
     the last scroll event (typically ≤ 0.6s), then the loop stops. Writes 3 custom properties on
     ≤ 4 bars per frame; reads scrollY only (no layout reads in the loop).
   - pointer: hover band rAF-throttled (one write per frame per event burst); press / release are
     Web Animations on `scale` / ::before (compositor), no JS per frame.
   - everything off when: theme ≠ glass (live), prefers-reduced-motion (live),
     html[data-motion="off"]. <html data-mm> marks "active" for the CSS. */

const root = document.documentElement;
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)');
const FINE = matchMedia('(hover: hover) and (pointer: fine)');
const isActive = () => root.dataset.theme !== 'calm' && !REDUCED.matches && root.dataset.motion !== 'off';
const SPRING_EASE = (typeof CSS !== 'undefined' && CSS.supports?.('transition-timing-function', 'linear(0, 1)'))
  ? 'linear(0, .18 6%, .52 14%, .86 24%, 1.06 34%, 1.08 40%, 1.05 48%, 1.005 60%, .992 70%, 1.002 84%, 1)'
  : 'cubic-bezier(.34, 1.56, .64, 1)';
const EASE = 'cubic-bezier(.2, .7, .2, 1)';

function cssMs(name: string, fallback: number) {
  // tokens are written as `calc(110ms * var(--mm-scale))` → computed "calc(110ms * 1)"
  const raw = getComputedStyle(root).getPropertyValue(name).trim();
  const m = /([\d.]+)\s*(ms|s)\b/.exec(raw);
  if (!m) return fallback;
  let v = parseFloat(m[1]) * (m[2] === 's' ? 1000 : 1);
  const k = /\*\s*([\d.]+)/.exec(raw);
  if (k) v *= parseFloat(k[1]);
  return Number.isFinite(v) ? v : fallback;
}
function rafThrottle(fn: () => void) {
  let queued = false;
  return () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; fn(); });
  };
}
const off: (() => void)[] = [];
function listen(t: EventTarget, type: string, fn: EventListener, opts?: AddEventListenerOptions) {
  t.addEventListener(type, fn, opts);
  off.push(() => t.removeEventListener(type, fn, opts));
}

/* ======================================================================================
   1. floating chrome: scroll-synced specular (position + velocity) with spring settle
   ====================================================================================== */

const BARS = '.site-header, .bottom-nav, .pr-top, .pr-foot';
/** tuning (per frame at 60fps; integrated with real dt) */
const SPEC = {
  period: 2400,      // px of scroll for one full band traverse (triangle wave −1 → 1 → −1)
  vMax: 2.6,         // px/ms treated as "full speed" (≈ a brisk flick)
  lead: .35,         // how far velocity pushes the band ahead of the position (in −1…1 units)
  k: 170,            // spring stiffness (1/s²)
  c: 17,             // damping (1/s) → ζ ≈ .65: one soft overshoot, settled in ≈ .5s
  rest: .0015,       // stop threshold
};
interface Spring { x: number; v: number }
const sp = { sx: { x: 0, v: 0 } as Spring, si: { x: 0, v: 0 } as Spring, ss: { x: 0, v: 0 } as Spring };
let bars: HTMLElement[] = [];
let looping = false;
let lastY = 0, lastT = 0, vel = 0, lastScrollAt = 0;
/** band geometry / tuning tokens (read at each burst start from motion-max.css) */
const tok = { bandW: .34, travel: .9, stretch: .85, rest: .32, boost: .2 };
function readTokens() {
  const cs = getComputedStyle(root);
  const n = (name: string, d: number) => { const v = parseFloat(cs.getPropertyValue(name)); return Number.isFinite(v) ? v : d; };
  tok.bandW = n('--mm-band-w', 34) / 100;
  tok.travel = n('--mm-spec-travel', .9);
  tok.stretch = n('--mm-spec-stretch', .85);
  tok.rest = n('--mm-spec-rest', .32);
  tok.boost = n('--mm-refr-boost', .2);
}

/* one paused Web Animation per bar ::after; each frame rewrites its keyframe (effect-only update,
   no custom-property write → no style invalidation of the bar's subtree). null = unsupported →
   custom-property fallback. */
const bandAnims = new WeakMap<HTMLElement, Animation>();
const glowAnims = new Map<HTMLElement, Animation>();
let waapiBand: boolean | null = null;
function holdAnim(el: HTMLElement, kf: Keyframe, pseudo?: string): Animation | null {
  try {
    const a = el.animate([kf, kf], { duration: 1e6, fill: 'both', ...(pseudo ? { pseudoElement: pseudo } : {}) });
    a.pause();
    a.currentTime = 0;
    if (!(a.effect && typeof (a.effect as KeyframeEffect).setKeyframes === 'function')) { a.cancel(); return null; }
    return a;
  } catch { return null; }
}
function tri(y: number) {
  const p = ((y % SPEC.period) + SPEC.period) % SPEC.period / SPEC.period;   // 0…1
  return p < .5 ? p * 4 - 1 : 3 - p * 4;                                     // −1…1…−1
}
function step(s: Spring, target: number, dt: number) {
  const a = SPEC.k * (target - s.x) - SPEC.c * s.v;
  s.v += a * dt;
  s.x += s.v * dt;
  return Math.abs(target - s.x) < SPEC.rest && Math.abs(s.v) < SPEC.rest * 10;
}
/** band state for a bar: the transformed box is clamped inside the bar for the current stretch */
function bandKf(dir: number) {
  const si = Math.max(0, Math.min(1, sp.si.x));
  const scale = 1 + Math.max(0, sp.ss.x) * tok.stretch;
  const free = Math.max(0, .5 - (tok.bandW * scale) / 2 - .005);            // in bar widths
  const off = Math.max(-1, Math.min(1, dir * sp.sx.x)) * free * Math.min(1, tok.travel);
  return { off: off / tok.bandW, scale, opacity: tok.rest + si * (1 - tok.rest), si };
}
function writeBars(final: boolean) {
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    if (!b.isConnected) continue;
    // bottom chrome mirrors the top (light comes from above: the band crosses the other way)
    const dir = b.matches('.bottom-nav, .pr-foot') ? -1 : 1;
    const k = bandKf(dir);
    let a = bandAnims.get(b);
    if (final) {
      // at rest the band is pure CSS again (rest opacity follows <html data-glassmax> live);
      // only the resting position is written, once per scroll burst
      a?.cancel(); bandAnims.delete(b);
      glowAnims.get(b)?.cancel(); glowAnims.delete(b);
      b.style.setProperty('--mm-sx', k.off.toFixed(3));
      b.style.removeProperty('--mm-si'); b.style.removeProperty('--mm-ss');
      b.classList.remove('mm-moving');
      continue;
    }
    if (!a && waapiBand !== false) {
      a = holdAnim(b, { translate: '0 0' }, '::after') || undefined;
      waapiBand = !!a;
      if (a) bandAnims.set(b, a);
    }
    if (a) {
      // two identical keyframes: a single one would interpolate from the underlying CSS value
      const kf = { translate: `${(k.off * 100).toFixed(2)}% 0`, scale: `${k.scale.toFixed(3)} 1`, opacity: k.opacity.toFixed(3) };
      (a.effect as KeyframeEffect).setKeyframes([kf, kf]);
      // refraction response on glassmax.ts' canvas: only while moving (no filter at rest)
      const cv = b.querySelector<HTMLElement>(':scope > .gm-canvas');
      let g = glowAnims.get(b);
      if (final || !cv || !root.hasAttribute('data-glassmax')) { g?.cancel(); glowAnims.delete(b); }
      else {
        if (g && (g.effect as KeyframeEffect).target !== cv) { g.cancel(); g = undefined; }
        if (!g) { const ng = holdAnim(cv, { filter: 'none' }); if (ng) { g = ng; glowAnims.set(b, ng); } }
        const fk = { filter: `brightness(${(1 + k.si * tok.boost).toFixed(3)}) saturate(${(1 + k.si * .3).toFixed(3)})` };
        if (g?.effect) (g.effect as KeyframeEffect).setKeyframes([fk, fk]);
      }
    } else {
      b.style.setProperty('--mm-sx', k.off.toFixed(3));
      b.style.setProperty('--mm-si', k.si.toFixed(3));
      b.style.setProperty('--mm-ss', ((k.scale - 1) / (tok.stretch || 1)).toFixed(3));
      b.classList.toggle('mm-moving', !final);
    }
  }
}
function frame(t: number) {
  if (!isActive()) { looping = false; return; }
  const dt = Math.min(.05, Math.max(.001, (t - (lastT || t - 16)) / 1000));
  const y = scrollY;
  const raw = (y - lastY) / (dt * 1000);                // px/ms this frame
  lastY = y; lastT = t;
  // velocity: smoothed; decays to 0 once scroll events stop (spring settle takes over)
  const idle = performance.now() - lastScrollAt > 90;
  vel += ((idle ? 0 : raw) - vel) * .35;
  const nv = Math.max(-1, Math.min(1, vel / SPEC.vMax));
  const pos = tri(y);
  const tx = Math.max(-1, Math.min(1, pos + nv * SPEC.lead));
  const a = step(sp.sx, tx, dt), b = step(sp.si, Math.abs(nv), dt), c = step(sp.ss, Math.abs(nv), dt);
  const settled = idle && a && b && c && Math.abs(vel) < .01;
  if (settled) {
    sp.sx.x = tx; sp.si.x = 0; sp.ss.x = 0; sp.sx.v = sp.si.v = sp.ss.v = 0; vel = 0;
    writeBars(true);
    looping = false;
    stats.settles++;
    return;
  }
  writeBars(false);
  stats.frames++;
  requestAnimationFrame(frame);
}
function onScroll() {
  lastScrollAt = performance.now();
  if (looping || !isActive()) return;
  looping = true;
  readTokens();
  bars = [...document.querySelectorAll<HTMLElement>(BARS)];
  lastY = scrollY; lastT = 0;
  requestAnimationFrame(frame);
}
function initBarsAtRest() {
  readTokens();
  bars = [...document.querySelectorAll<HTMLElement>(BARS)];
  sp.sx.x = tri(scrollY);
  writeBars(true);
}
function clearBars() {
  document.querySelectorAll<HTMLElement>(BARS).forEach((b) => {
    bandAnims.get(b)?.cancel();
    bandAnims.delete(b);
    ['--mm-sx', '--mm-si', '--mm-ss'].forEach((p) => b.style.removeProperty(p));
    b.classList.remove('mm-moving');
  });
  glowAnims.forEach((g) => g.cancel());
  glowAnims.clear();
}
/** scroll-loop counters — read by the verify script (window.__gashinMotionMax) */
export const stats = { frames: 0, settles: 0, get waapi() { return waapiBand; } };

/* ======================================================================================
   2. press deformation + 4. touch tilt + highlight travel
   ====================================================================================== */

const PRESSABLE = '.btn, a.tile, .rows > li:has(> a.row-main, > a.rv-row), .opt, .bottom-nav a, .key';
const MAX_DX = 6, MAX_DY = 4;          // px the squash may move the far edge (caps big tiles)
const SQUASH_X = .985, SQUASH_Y = .955; // ratios for small controls
interface Press { el: HTMLElement; anims: Animation[]; sx: number; sy: number; touchTilt: boolean; id: number }
let press: Press | null = null;

function pressable(t: EventTarget | null): HTMLElement | null {
  let el: HTMLElement | null = null;
  try { el = (t as Element | null)?.closest?.<HTMLElement>(PRESSABLE) || null; } catch { return null; }   // no :has()
  if (!el) return null;
  if (el.matches('.opt.is-graded, .btn:disabled, .btn[aria-disabled="true"], .key:disabled')) return null;
  return el;
}
function tryAnimate(el: HTMLElement, kf: Keyframe[], opts: KeyframeAnimationOptions): Animation | null {
  try { return typeof el.animate === 'function' ? el.animate(kf, opts) : null; } catch { return null; }
}
function onDown(e: PointerEvent) {
  if (!isActive() || e.button !== 0 || !e.isPrimary) return;
  const el = pressable(e.target);
  if (!el) return;
  if (press) release(true);
  const r = el.getBoundingClientRect();
  if (r.width < 4 || r.height < 4) return;
  const lx = Math.max(0, Math.min(r.width, e.clientX - r.left)), ly = Math.max(0, Math.min(r.height, e.clientY - r.top));
  el.style.setProperty('--mm-ox', `${Math.round(lx)}px`);
  el.style.setProperty('--mm-oy', `${Math.round(ly)}px`);
  el.classList.add('mm-press');
  // asymmetric squash: compress along y, a little along x; capped in px for large surfaces
  const sx = Math.max(1 - MAX_DX / r.width, SQUASH_X), sy = Math.max(1 - MAX_DY / r.height, SQUASH_Y);
  const anims: Animation[] = [];
  getAnimationsOn(el).forEach((a) => a.cancel());
  const sq = tryAnimate(el, [{ scale: '1 1' }, { scale: `${sx} ${sy}` }], { duration: cssMs('--mm-press-in', 110), easing: EASE, fill: 'forwards' });
  if (sq) { anims.push(sq); mine.add(sq); }
  // highlight: starts at the contact point, travels to the far edge
  const cx = lx / r.width;
  const dir = cx < .5 ? 1 : -1;
  const hl = tryAnimate(el, [
    { translate: `${((cx - .5) * 100).toFixed(1)}% 0`, opacity: 0 },
    { opacity: 1, offset: .22 },
    { translate: `${dir * 75}% 0`, opacity: 0 },
  ], { duration: 620, easing: EASE, pseudoElement: '::before' });
  if (hl) { anims.push(hl); mine.add(hl); }
  // touch: card tilts toward the touch point (fine pointers already tilt via lane A's hover)
  let touchTilt = false;
  if (e.pointerType !== 'mouse' && el.matches('a.tile')) {
    const max = parseFloat(getComputedStyle(root).getPropertyValue('--motion-tilt')) || 3;
    const nx = lx / r.width - .5, ny = ly / r.height - .5;
    el.style.setProperty('--m-rx', `${(-ny * 2 * max).toFixed(2)}deg`);
    el.style.setProperty('--m-ry', `${(nx * 2 * max).toFixed(2)}deg`);
    touchTilt = true;
  }
  press = { el, anims, sx, sy, touchTilt, id: e.pointerId };
}
const mine = new WeakSet<Animation>();
function getAnimationsOn(el: HTMLElement) {
  return (typeof el.getAnimations === 'function' ? el.getAnimations() : []).filter((a) => mine.has(a));
}
function release(instant = false) {
  const p = press;
  press = null;
  if (!p) return;
  const { el } = p;
  if (p.touchTilt) { el.style.removeProperty('--m-rx'); el.style.removeProperty('--m-ry'); }
  // spring back from wherever the squash got to (a quick tap releases mid press-in)
  const from = el.isConnected ? getComputedStyle(el).scale : 'none';
  p.anims[0]?.cancel();
  if (instant || !el.isConnected || !isActive()) { p.anims[1]?.cancel(); done(el); return; }
  const back = tryAnimate(el, [{ scale: from && from !== 'none' ? from : `${p.sx} ${p.sy}` }, { scale: '1 1' }], { duration: cssMs('--mm-release', 560), easing: SPRING_EASE });
  if (!back) { done(el); return; }
  mine.add(back);
  const hl = p.anims[1];
  Promise.all([back.finished, hl ? hl.finished : Promise.resolve()]).then(() => { if (press?.el !== el) done(el); }, () => {});
}
function done(el: HTMLElement) {
  el.classList.remove('mm-press');
  el.style.removeProperty('--mm-ox');
  el.style.removeProperty('--mm-oy');
}

/* ---------- fine pointer: specular band follows the pointer over cards ---------- */
let hoverEl: HTMLElement | null = null, hx = .5;
const paintHover = rafThrottle(() => { hoverEl?.style.setProperty('--mm-hx', hx.toFixed(3)); });
function onMove(e: PointerEvent) {
  if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
  if (!isActive()) return;
  const el = (e.target as Element | null)?.closest?.<HTMLElement>('a.tile') || null;
  if (el !== hoverEl) { hoverEl?.style.removeProperty('--mm-hx'); hoverEl = el; }
  if (!el) return;
  const r = el.getBoundingClientRect();
  hx = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
  paintHover();
}

/* ======================================================================================
   3. bottom-nav pill: one glass pill that travels with a stretch
   ====================================================================================== */

let nav: HTMLElement | null = null;
let ro: ResizeObserver | null = null;
function placePill() {
  if (!nav || !isActive()) return false;
  const cur = nav.querySelector<HTMLElement>('a[aria-current="page"]');
  if (!cur || !nav.getClientRects().length) { root.removeAttribute('data-mm-pill'); return false; }
  const nb = nav.getBoundingClientRect(), cb = cur.getBoundingClientRect();
  // offsets relative to the nav's padding box (the pseudo's containing block)
  const x = cb.left - nb.left - nav.clientLeft, y = cb.top - nb.top - nav.clientTop;
  nav.style.setProperty('--mm-pill-x', `${x.toFixed(1)}px`);
  nav.style.setProperty('--mm-pill-y', `${y.toFixed(1)}px`);
  nav.style.setProperty('--mm-pill-w', `${cb.width.toFixed(1)}px`);
  nav.style.setProperty('--mm-pill-h', `${cb.height.toFixed(1)}px`);
  root.setAttribute('data-mm-pill', '');
  return true;
}
function wirePill() {
  nav = document.querySelector<HTMLElement>('.bottom-nav');
  if (!nav) return;
  placePill();
  if (typeof ResizeObserver === 'function') {
    ro = new ResizeObserver(() => placePill());
    ro.observe(nav);
    off.push(() => { ro?.disconnect(); ro = null; });
  }
  listen(nav, 'click', ((e: MouseEvent) => {
    if (!isActive() || !nav || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element | null)?.closest?.<HTMLElement>('a');
    const cur = nav.querySelector<HTMLElement>('a[aria-current="page"]');
    if (!a || !cur || a === cur || !root.hasAttribute('data-mm-pill')) return;
    const from = cur.getBoundingClientRect().left, to = a.getBoundingClientRect().left;
    const x0 = parseFloat(nav.style.getPropertyValue('--mm-pill-x')) || 0;
    const y0 = nav.style.getPropertyValue('--mm-pill-y') || '0px';
    const x1 = x0 + (to - from);
    // travel: stretch along the motion while in flight, settle with a spring at the target.
    // fill forwards: the page is navigating away; the new page draws its pill at the target.
    const dur = cssMs('--mm-pill-dur', 420);
    const opts = { duration: dur, fill: 'forwards' as FillMode, pseudoElement: '::before' };
    // position: one spring (overshoots the target slightly, settles)
    tryAnimate(nav, [{ translate: `${x0}px ${y0}` }, { translate: `${x1}px ${y0}` }], { ...opts, easing: SPRING_EASE });
    // shape: stretches along the travel, compresses on arrival, settles (separate property → composes)
    tryAnimate(nav, [
      { scale: '1 1' }, { scale: '1.24 .88', offset: .38 }, { scale: '.97 1.03', offset: .7 }, { scale: '1 1' },
    ], { ...opts, easing: 'ease-in-out' });
  }) as EventListener);
  // bfcache restore: drop the travelled pill, re-measure
  listen(window, 'pageshow', ((e: PageTransitionEvent) => {
    if (!e.persisted || !nav) return;
    try { nav.getAnimations({ subtree: true }).forEach((a) => a.cancel()); } catch { /* old engines */ }
    placePill();
  }) as EventListener);
}
function clearPill() {
  root.removeAttribute('data-mm-pill');
  if (nav) ['--mm-pill-x', '--mm-pill-y', '--mm-pill-w', '--mm-pill-h'].forEach((p) => nav!.style.removeProperty(p));
}

/* ======================================================================================
   5. practice: shimmer sweep across the question card on question change
   6. feedback cleanup (Glass flagship renames lane A's animations, so lane A's animationend
      cleanup would not fire for them; this mirrors it)
   ====================================================================================== */

const swept = new WeakSet<Element>();
function wirePractice() {
  const host = document.getElementById('runner');
  if (!host) return;
  // the server-rendered / first card never sweeps
  host.querySelectorAll('.qv').forEach((q) => swept.add(q));
  const mo = new MutationObserver((recs) => {
    if (!isActive()) return;
    if (!recs.some((r) => r.type === 'childList' && r.target === host)) return;
    const dir = host.dataset.motionDir;
    if (dir !== 'fwd' && dir !== 'back') return;
    // only a NEW question card sweeps (the runner also swaps the footer / result in place)
    const qv = host.querySelector<HTMLElement>(':scope > .pr-body .qv');
    if (!qv || swept.has(qv)) return;
    swept.add(qv);
    qv.classList.add(dir === 'fwd' ? 'mm-sweep-fwd' : 'mm-sweep-back');
  });
  mo.observe(host, { childList: true });
  off.push(() => mo.disconnect());
  listen(host, 'animationstart', ((e: AnimationEvent) => {
    // a feedback animation takes over `scale`: drop any running press/release spring on it
    if (e.animationName !== 'mm-pop' && e.animationName !== 'mm-wobble') return;
    const t = e.target as HTMLElement;
    getAnimationsOn(t).forEach((a) => a.cancel());
    if (press?.el === t) { press.anims.forEach((a) => a.cancel()); press = null; }
    done(t);
  }) as EventListener);
  listen(host, 'animationend', ((e: AnimationEvent) => {
    const t = e.target as HTMLElement;
    if (e.pseudoElement) {
      if (e.animationName === 'mm-burst') t.classList.remove('m-fb-sweep');
      else if (e.animationName === 'mm-sweep-fwd' || e.animationName === 'mm-sweep-back') t.classList.remove('mm-sweep-fwd', 'mm-sweep-back');
      return;
    }
    if (e.animationName === 'mm-pop') t.classList.remove('m-fb-pop');
    else if (e.animationName === 'mm-wobble') t.classList.remove('m-fb-shake');
  }) as EventListener);
}

/* ======================================================================================
   lifecycle
   ====================================================================================== */

let started = false;
let wired = false;
function activate() {
  if (!isActive()) { deactivate(); return; }
  root.setAttribute('data-mm', '');
  initBarsAtRest();
  if (!placePill() && nav) root.removeAttribute('data-mm-pill');
}
function deactivate() {
  root.removeAttribute('data-mm');
  if (press) release(true);
  hoverEl?.style.removeProperty('--mm-hx'); hoverEl = null;
  clearBars();
  clearPill();
  document.querySelectorAll('.mm-sweep-fwd, .mm-sweep-back').forEach((el) => el.classList.remove('mm-sweep-fwd', 'mm-sweep-back'));
}

export function initMotionGlass(): void {
  if (started) { activate(); return; }
  started = true;
  (window as Window & { __gashinMotionMax?: typeof stats }).__gashinMotionMax = stats;
  if (!wired) {
    wired = true;
    listen(window, 'scroll', onScroll, { passive: true });
    listen(document, 'pointerdown', onDown as EventListener, { passive: true, capture: true });
    const up = ((e: PointerEvent) => { if (press && e.pointerId === press.id) release(); }) as EventListener;
    listen(document, 'pointerup', up, { passive: true, capture: true });
    listen(document, 'pointercancel', up, { passive: true, capture: true });
    listen(window, 'blur', () => release(true));
    if (FINE.matches) {
      listen(document, 'pointermove', onMove as EventListener, { passive: true });
      listen(root, 'pointerleave', () => { hoverEl?.style.removeProperty('--mm-hx'); hoverEl = null; }, { passive: true });
    }
    wirePill();
    wirePractice();
    // live switches: theme (no reload), reduced motion, lane A's master switch
    listen(document, 'gashin:themechange', () => requestAnimationFrame(activate));
    listen(REDUCED, 'change', activate);
    const mo = new MutationObserver(activate);
    mo.observe(root, { attributes: true, attributeFilter: ['data-motion'] });
    off.push(() => mo.disconnect());
  }
  activate();
}

/** full teardown (not needed in normal use: deactivate() already makes everything inert) */
export function stopMotionMax(): void {
  deactivate();
  while (off.length) off.pop()!();
  started = wired = false;
}
