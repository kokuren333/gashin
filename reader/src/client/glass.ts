/* Liquid Glass essence (V4.2) — real refraction + pointer rim light for the floating chrome.

   Provenance: the technique (rounded-box SDF → bevel height field → surface normal → inward
   rim refraction with a smooth falloff; layered lighting; render only on change) was studied
   from bilalgursen/liquid-glass (MIT) on 2026-12-10 and reimplemented here from scratch with our
   own code and parameters. No code or shader text was copied. Their WebGL2 + DOM-snapshot
   engine is deliberately NOT used: a snapshot goes stale under sticky/fixed glass while
   scrolling. Here the browser's live backdrop is bent by an SVG displacement filter instead.

   Contract:
   - No-JS / unsupported engines (Safari, Firefox, iOS any browser): nothing here runs or the
     refraction step is skipped, and the CSS glass in global.css renders unchanged.
   - Chromium only: `backdrop-filter: url(#lg-…) blur() saturate()` is set as an inline style on
     each floating surface. One hidden <svg> holds the filters, one filter per distinct size.
   - Displacement maps are generated on first sight and on (debounced) resize only. There is no
     rAF loop: the pointer light schedules at most one frame per pointer event burst. */

type Kind = 'bar' | 'capsule';
interface Shape { bevel: number; maxD: number }

/* bevel = width of the refracting rim band (CSS px); maxD = displacement at the very rim (px).
   Face (inside the bevel) has zero displacement, so text sitting on the glass never moves. */
/* V4.3: thicker, stronger rim (V4.2 was bar 20/24, capsule 24/32). The bevel is still capped at
   0.84 × the half-height in buildMap, so short bars always keep a flat, undisplaced face. */
const SHAPES: Record<Kind, Shape> = {
  bar: { bevel: 24, maxD: 32 },      // site header, practice top bar
  capsule: { bevel: 28, maxD: 42 },  // bottom nav, practice footer
};
const MAP_MAX = 640;                  // longest side of a displacement map (px)
const MAX_SURFACES = 3;               // refracted surfaces per page
const SEL = '[data-glass], .pr-top, .pr-foot';
const NS = 'http://www.w3.org/2000/svg';

const mq = (q: string) => typeof matchMedia === 'function' && matchMedia(q).matches;

/** Chromium is the only engine that renders an SVG url() inside backdrop-filter. WebKit parses
    it but paints nothing (it would drop the blur too), so gate on the engine as well. */
export function canRefract(): boolean {
  try {
    const brands = (navigator as Navigator & { userAgentData?: { brands?: { brand: string }[] } }).userAgentData?.brands || [];
    if (!brands.some((b) => b.brand === 'Chromium')) return false;
    if (!CSS.supports('backdrop-filter', 'url(#a) blur(1px)')) return false;
    if (mq('(prefers-reduced-transparency: reduce)')) return false;
    return true;
  } catch { return false; }
}

function kindOf(el: HTMLElement): Kind {
  const k = el.dataset.glass;
  if (k === 'bar' || k === 'capsule') return k;
  return el.classList.contains('pr-foot') ? 'capsule' : 'bar';
}

/* ---------- displacement map: rounded-rect SDF → rim normal → R/G around 128 ---------- */

/** Encodes the displacement field for a w×h rounded box (radius r) into an RGBA buffer of
    mw×mh pixels. R = x, G = y; 128 = no shift; ±127 = ±maxD. Exported for node sanity checks. */
export function buildMap(w: number, h: number, r: number, s: Shape, mw: number, mh: number): Uint8ClampedArray {
  const px = new Uint8ClampedArray(mw * mh * 4);
  const hx = w / 2, hy = h / 2;
  const bevel = Math.max(4, Math.min(s.bevel, Math.min(hx, hy) * 0.84));
  // Radius used for the field only: never tighter than the bevel, so the rim normal turns
  // smoothly around corners instead of snapping along the inner diagonal.
  const rr = Math.min(Math.max(r, bevel), hx, hy);
  const bx = hx - rr, by = hy - rr;
  for (let j = 0; j < mh; j++) {
    const py = ((j + 0.5) / mh) * h - hy;
    for (let i = 0; i < mw; i++) {
      const pxl = ((i + 0.5) / mw) * w - hx;
      const qx = Math.abs(pxl) - bx, qy = Math.abs(py) - by;
      // signed distance (negative inside) and its outward gradient
      let sd: number, nx: number, ny: number;
      if (qx > 0 && qy > 0) {
        const l = Math.hypot(qx, qy);
        sd = l - rr; nx = qx / l; ny = qy / l;
      } else if (qx > qy) {
        sd = qx - rr; nx = 1; ny = 0;
      } else {
        sd = qy - rr; nx = 0; ny = 1;
      }
      nx *= Math.sign(pxl) || 1; ny *= Math.sign(py) || 1;
      const depth = -sd;                       // 0 at the rim, grows inward
      let dx = 0, dy = 0;
      if (depth > -1 && depth < bevel) {
        // bevel height h(t) = 1 − (1 − t)³ → slope 3(1 − t)², normalised: (1 − t)².
        // Steepest at the rim, flat (zero) where the face begins.
        const t = Math.min(1, Math.max(0, depth / bevel));
        const m = (1 - t) * (1 - t);
        // sample the backdrop from further inside: the rim magnifies/compresses inward
        dx = -nx * m; dy = -ny * m;
      }
      const o = (j * mw + i) * 4;
      px[o] = 128 + Math.round(dx * 127);
      px[o + 1] = 128 + Math.round(dy * 127);
      px[o + 2] = 128;
      px[o + 3] = 255;
    }
  }
  return px;
}

function mapURL(w: number, h: number, r: number, s: Shape): string | null {
  const k = Math.min(1, MAP_MAX / Math.max(w, h));
  const mw = Math.max(2, Math.ceil(w * k)), mh = Math.max(2, Math.ceil(h * k));
  const c = document.createElement('canvas');
  c.width = mw; c.height = mh;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const img = ctx.createImageData(mw, mh);
  img.data.set(buildMap(w, h, r, s, mw, mh));
  ctx.putImageData(img, 0, 0);
  try { return c.toDataURL('image/png'); } catch { return null; }
}

/* ---------- filter registry (one shared hidden <svg>) ---------- */

let defs: SVGDefsElement | null = null;
const filters = new Map<string, SVGFilterElement>();
let seq = 0;

function ensureDefs(): SVGDefsElement {
  if (defs && defs.isConnected) return defs;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  // not display:none — a filter inside an undisplayed <svg> may not resolve
  svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none';
  defs = document.createElementNS(NS, 'defs') as SVGDefsElement;
  svg.appendChild(defs);
  document.body.appendChild(svg);
  return defs;
}

function filterFor(w: number, h: number, r: number, kind: Kind): string | null {
  const key = `${kind}:${w}x${h}r${r}`;
  const hit = filters.get(key);
  if (hit) return hit.id;
  const s = SHAPES[kind];
  const href = mapURL(w, h, r, s);
  if (!href) return null;
  const f = document.createElementNS(NS, 'filter') as SVGFilterElement;
  f.id = `lg-${++seq}`;
  const set = (el: Element, a: Record<string, string | number>) => { for (const k in a) el.setAttribute(k, String(a[k])); };
  set(f, { x: 0, y: 0, width: w, height: h, filterUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' });
  const im = document.createElementNS(NS, 'feImage');
  set(im, { href, x: 0, y: 0, width: w, height: h, preserveAspectRatio: 'none', result: 'lgmap' });
  const dm = document.createElementNS(NS, 'feDisplacementMap');
  // shift = scale × (C/255 − ½); C = 128 ± 127 ⇒ scale ≈ 2 × maxD
  set(dm, { in: 'SourceGraphic', in2: 'lgmap', scale: (s.maxD * 2).toFixed(1), xChannelSelector: 'R', yChannelSelector: 'G' });
  f.append(im, dm);
  ensureDefs().appendChild(f);
  filters.set(key, f);
  return f.id;
}

/* ---------- surfaces ---------- */

interface Tracked { key: string; filter: string | null }
const tracked = new Map<HTMLElement, Tracked>();
let refract = false;
let ro: ResizeObserver | null = null;
let resizeTimer = 0;
const dirty = new Set<HTMLElement>();

function cssPx(v: string) { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; }

function apply(el: HTMLElement) {
  const w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight);
  const prev = tracked.get(el);
  if (!w || !h) { if (prev) prev.key = ''; return; }
  const cs = getComputedStyle(el);
  const r = Math.round(Math.min(cssPx(cs.borderTopLeftRadius), w / 2, h / 2));
  const kind = kindOf(el);
  const key = `${kind}:${w}x${h}r${r}`;
  if (prev && prev.key === key) return;
  const id = filterFor(w, h, r, kind);
  if (id) {
    // blur / saturate come from tokens.css so the frost stays a design token
    const v = `url(#${id}) blur(var(--glass-refract-blur, 10px)) saturate(var(--glass-refract-sat, 210%)) brightness(var(--glass-refract-bright, 1.08))`;
    el.style.setProperty('backdrop-filter', v);
    el.classList.add('is-refracted');
  }
  tracked.set(el, { key, filter: id });
}

function prune() {
  const live = new Set<string>();
  for (const [el, t] of tracked) {
    if (!el.isConnected) { tracked.delete(el); ro?.unobserve(el); continue; }
    if (t.filter) live.add(t.filter);
  }
  for (const [k, f] of filters) if (!live.has(f.id)) { f.remove(); filters.delete(k); }
}

function scan() {
  prune();
  const els = Array.from(document.querySelectorAll<HTMLElement>(SEL));
  for (const el of els) {
    if (tracked.has(el)) continue;
    if (refract && tracked.size < MAX_SURFACES) {
      apply(el);
      ro?.observe(el);
    } else if (!refract) {
      tracked.set(el, { key: '', filter: null });   // pointer light only
    }
  }
}

function onResize(entries: ResizeObserverEntry[]) {
  for (const e of entries) dirty.add(e.target as HTMLElement);
  clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    for (const el of dirty) if (el.isConnected) apply(el);
    dirty.clear();
    prune();
  }, 140);
}

/* ---------- pointer-leaning rim light (fine pointer, motion allowed) ---------- */

function wirePointerLight() {
  if (!mq('(hover: hover) and (pointer: fine)') || mq('(prefers-reduced-motion: reduce)')) return;
  let x = -1e4, y = -1e4, queued = false;
  const REACH = 180;
  const paint = () => {
    queued = false;
    for (const el of tracked.keys()) {
      if (!el.isConnected) continue;
      const b = el.getBoundingClientRect();
      const near = x > b.left - REACH && x < b.right + REACH && y > b.top - REACH && y < b.bottom + REACH;
      if (near) {
        el.style.setProperty('--mx', `${Math.round(x - b.left)}px`);
        el.style.setProperty('--my', `${Math.round(y - b.top)}px`);
      } else if (el.style.getPropertyValue('--mx')) {
        el.style.removeProperty('--mx');
        el.style.removeProperty('--my');
      }
    }
  };
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(paint); } };
  document.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' || e.pointerType === 'pen') { x = e.clientX; y = e.clientY; queue(); } }, { passive: true });
  document.documentElement.addEventListener('pointerleave', () => { x = y = -1e4; queue(); }, { passive: true });
}

let started = false;
export function initGlass() {
  if (started || typeof document === 'undefined') return;
  started = true;
  refract = canRefract();
  if (refract && typeof ResizeObserver === 'function') ro = new ResizeObserver(onResize);
  scan();
  // the practice runner re-renders its bars (innerHTML / outerHTML): pick new ones up before
  // paint (MutationObserver callbacks run as microtasks), so the frost never flickers
  let pending = false;
  new MutationObserver((list) => {
    if (pending) return;
    for (const m of list) {
      for (const n of m.addedNodes) {
        if (n instanceof HTMLElement && (n.matches(SEL) || n.querySelector(SEL))) {
          pending = true;
          queueMicrotask(() => { pending = false; scan(); });
          return;
        }
      }
    }
  }).observe(document.body, { childList: true, subtree: true });
  wirePointerLight();
}
