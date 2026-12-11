/* Motion layer (motion track 2026-12-11) — the JS half of styles/motion.css.

   Physical-glass motion: spring settle, specular sweep, subtle scale. Everything here is an
   enhancement on top of a page that is complete without it:
   - no content is ever hidden by this module except below-the-fold entrance items (.m-defer),
     which the IntersectionObserver releases the moment they reach the viewport;
   - no continuous rAF loops: pointer / scroll handlers are rAF-throttled (one frame per event
     burst), the score count-up is a bounded ≤ 560ms tween;
   - prefers-reduced-motion (checked live), html[data-motion="off"] → nothing runs, states are instant;
   - calm theme (html[data-theme="calm"]) → no tilt / no pop-shake-sweep (CSS neutralises them too).
   Practice-flow hooks are data attributes set by runner.ts (data-motion-dir, data-motion-grade,
   aria-busy / data-motion-done on the share button); this module only observes. */

const root = document.documentElement;
const mm = (q: string) => matchMedia(q);
const REDUCED = mm('(prefers-reduced-motion: reduce)');
const FINE = mm('(hover: hover) and (pointer: fine)');
export const motionOff = () => REDUCED.matches || root.dataset.motion === 'off';
const isCalm = () => root.dataset.theme === 'calm';
const cssNum = (name: string, fallback: number) => {
  const v = parseFloat(getComputedStyle(root).getPropertyValue(name));
  return Number.isFinite(v) ? v : fallback;
};
/** run fn at most once per frame */
function rafThrottle(fn: () => void) {
  let queued = false;
  return () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; fn(); });
  };
}

/* ---------- entrances: release below-the-fold items as they scroll in ---------- */
// Must match the entrance selector list in motion.css (§2).
const ENTER = [
  '.portal-copy', '.portal-lead', '.portal-top .stat-chips > li', '.page-top .eyebrow', '.page-top .page-title',
  '.hero', '.prog-card', '.qual-tiles > .tile', '.tiles > .tile', '.rows > li', '.card-grid > *', '.note-card',
  '.code-search', '.empty', '.sum-list > li',
].join(',');

function wireEntrances() {
  if (motionOff() || !('IntersectionObserver' in window)) return;
  const seen = new WeakSet<Element>();
  const io = new IntersectionObserver((entries) => {
    let k = 0;
    for (const e of entries) {
      const el = e.target as HTMLElement;
      if (!seen.has(el)) {
        // first report: on screen → its CSS entrance is already running; leave it alone.
        // Below the fold → park it at the from-keyframe until it scrolls in.
        seen.add(el);
        if (e.isIntersecting || e.boundingClientRect.top < innerHeight) { io.unobserve(el); continue; }
        el.classList.add('m-defer');
        continue;
      }
      if (!e.isIntersecting) continue;
      io.unobserve(el);
      // items revealed by the same scroll step stagger among themselves (≤ 5 steps)
      el.style.setProperty('--m-i', String(Math.min(k++, 5)));
      el.classList.replace('m-defer', 'm-in');
    }
  }, { rootMargin: '0px 0px 40px 0px' });
  document.querySelectorAll(ENTER).forEach((el) => io.observe(el));
  // never leave anything parked: printing, or the user switching motion off mid-page
  const releaseAll = () => document.querySelectorAll('.m-defer').forEach((el) => el.classList.remove('m-defer'));
  addEventListener('beforeprint', releaseAll);
  REDUCED.addEventListener?.('change', releaseAll);
}

/* ---------- 読み物 / table-text disclosures: height tween (native <details> kept) ---------- */
// Native semantics stay intact: the summary click still toggles <details open>; we only take over
// the timing so the height can tween. Keyboard (Enter/Space → click) and screen readers get the
// native expanded/collapsed state. No-JS: plain native toggle.
const discAnims = new WeakMap<HTMLDetailsElement, Animation>();
function animateDisclosure(d: HTMLDetailsElement, summary: HTMLElement, open: boolean) {
  const running = discAnims.get(d);
  const body = d.querySelector<HTMLElement>(':scope > .disc-body');
  const from = d.getBoundingClientRect().height;
  running?.cancel();
  body?.getAnimations().forEach((x) => x.cancel());
  d.style.overflow = 'clip';
  let to: number;
  if (open) {
    d.open = true;
    to = d.getBoundingClientRect().height;
  } else {
    const cs = getComputedStyle(d);
    to = summary.getBoundingClientRect().height + parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);
  }
  const dur = open ? 300 : 240;
  const a = d.animate({ height: [`${from}px`, `${to}px`] }, { duration: dur, easing: open ? 'cubic-bezier(.2,.7,.2,1)' : 'cubic-bezier(.4,0,.2,1)' });
  discAnims.set(d, a);
  if (body) body.animate(open
    ? { opacity: [0, 1], translate: ['0 -6px', '0 0'] }
    : { opacity: [1, 0], translate: ['0 0', '0 -4px'] }, { duration: open ? dur : dur * .7, easing: 'ease-out', fill: open ? 'none' : 'forwards' });
  const done = () => {
    if (discAnims.get(d) !== a) return;
    discAnims.delete(d);
    if (!open) d.open = false;
    d.style.overflow = '';
    body?.getAnimations().forEach((x) => x.cancel());
  };
  a.onfinish = done;
  d.dataset.motionDisc = open ? 'opening' : 'closing';
  a.finished.then(() => { if (d.dataset.motionDisc) delete d.dataset.motionDisc; }, () => {});
}
function wireDisclosures() {
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || motionOff() || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const summary = (e.target as Element | null)?.closest?.('summary');
    const d = summary?.parentElement;
    if (!summary || !(d instanceof HTMLDetailsElement) || !d.classList.contains('disc') || d.firstElementChild !== summary) return;
    if (typeof d.animate !== 'function') return;
    e.preventDefault();
    // mid-close re-click reopens (open is still true while closing)
    const opening = !d.open || d.dataset.motionDisc === 'closing';
    animateDisclosure(d, summary as HTMLElement, opening);
  });
}

/* ---------- press: the glass highlight shifts to the press point ---------- */
const PRESSABLE = 'a.tile, .rows > li';
function setPoint(el: HTMLElement, x: number, y: number) {
  const b = el.getBoundingClientRect();
  el.style.setProperty('--m-px', `${Math.round(x - b.left)}px`);
  el.style.setProperty('--m-py', `${Math.round(y - b.top)}px`);
  return b;
}
function wirePress() {
  document.addEventListener('pointerdown', (e) => {
    if (motionOff() || isCalm()) return;
    const el = (e.target as Element | null)?.closest?.<HTMLElement>(PRESSABLE);
    if (el) setPoint(el, e.clientX, e.clientY);
  }, { passive: true, capture: true });
}

/* ---------- hover lift + tilt (fine pointer only): ≤ --motion-tilt, specular follows ---------- */
function wireTilt() {
  if (!FINE.matches) return;
  let cur: HTMLElement | null = null, x = 0, y = 0;
  const clear = (el: HTMLElement) => { ['--m-rx', '--m-ry', '--m-px', '--m-py'].forEach((p) => el.style.removeProperty(p)); };
  const paint = rafThrottle(() => {
    if (!cur) return;
    const b = setPoint(cur, x, y);
    if (!cur.matches('a.tile')) return;
    const max = cssNum('--motion-tilt', 2);
    const nx = Math.max(0, Math.min(1, (x - b.left) / b.width)) - .5;
    const ny = Math.max(0, Math.min(1, (y - b.top) / b.height)) - .5;
    cur.style.setProperty('--m-rx', `${(-ny * 2 * max).toFixed(2)}deg`);
    cur.style.setProperty('--m-ry', `${(nx * 2 * max).toFixed(2)}deg`);
  });
  document.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
    if (motionOff() || isCalm()) { if (cur) { clear(cur); cur = null; } return; }
    const el = (e.target as Element | null)?.closest?.<HTMLElement>('a.tile, .rows > li:has(> a.row-main, > a.rv-row)') || null;
    if (el !== cur) { if (cur) clear(cur); cur = el; }
    if (!cur) return;
    x = e.clientX; y = e.clientY;
    paint();
  }, { passive: true });
  root.addEventListener('pointerleave', () => { if (cur) { clear(cur); cur = null; } }, { passive: true });
}

/* ---------- header specular follows scroll (fallback where scroll-driven animations are missing) ---------- */
function wireHeaderScroll() {
  const header = document.querySelector<HTMLElement>('.site-header');
  if (!header || motionOff()) return;
  if (typeof CSS !== 'undefined' && CSS.supports?.('animation-timeline: scroll()')) return; // pure CSS
  const update = rafThrottle(() => header.style.setProperty('--m-scroll', Math.min(1, scrollY / 1400).toFixed(3)));
  addEventListener('scroll', update, { passive: true });
  update();
}

/* ---------- KUMA expression swap on an already-visible image (hero repaint) ---------- */
function wireKumaSwap() {
  const imgs = document.querySelectorAll<HTMLImageElement>('img.kuma-hero, img.kuma-portal');
  if (!imgs.length) return;
  let armed = false;
  // pre-paint / first-load swaps (FLASH fix, theme sync) are not reactions: arm after the page settles
  const arm = () => setTimeout(() => { armed = true; }, 400);
  if (document.readyState === 'complete') arm(); else addEventListener('load', arm, { once: true });
  const mo = new MutationObserver((recs) => {
    if (!armed || motionOff()) return;
    for (const r of recs) {
      const img = r.target as HTMLImageElement;
      const play = () => {
        img.classList.remove('m-swap');
        void img.offsetWidth; // restart
        img.classList.add('m-swap');
      };
      if (img.complete) play(); else img.addEventListener('load', play, { once: true });
    }
  });
  imgs.forEach((i) => mo.observe(i, { attributes: true, attributeFilter: ['src'] }));
  document.addEventListener('animationend', (e) => {
    const t = e.target as Element;
    if (t.classList?.contains('m-swap')) t.classList.remove('m-swap');
  });
}

/* ---------- practice flow (runner host) ---------- */
function countUp(el: HTMLElement, dur = 560) {
  // "12 / 20" or "85%": count the first number up from 0; final text restored verbatim.
  const final = el.textContent || '';
  const m = /^(\D*)(\d+)(.*)$/s.exec(final);
  if (!m) return;
  const target = Number(m[2]);
  if (!target) return;
  const width = m[2].length;
  // figure space = digit width under tabular-nums → the text box never changes size while counting
  const fmt = (n: number) => `${m[1]}${String(n).padStart(width, ' ')}${m[3]}`;
  const t0 = performance.now();
  el.textContent = fmt(0);
  const step = (t: number) => {
    const p = Math.min(1, (t - t0) / dur);
    if (p >= 1 || !el.isConnected) { el.textContent = final; return; }
    el.textContent = fmt(Math.round(target * (1 - (1 - p) ** 3)));
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function growBar(bar: HTMLElement | null, fromRatio: number, dur: number) {
  if (!bar || typeof bar.animate !== 'function' || !(fromRatio < 1)) return;
  bar.animate({ transform: [`scaleX(${Math.max(0, fromRatio)})`, 'scaleX(1)'], transformOrigin: ['left center', 'left center'] },
    { duration: dur, easing: 'cubic-bezier(.2,.7,.2,1)' });
}
const pctOf = (el: HTMLElement | null) => (el ? parseFloat(el.style.width) : NaN);

function feedback(host: HTMLElement) {
  delete host.dataset.motionGrade;
  if (motionOff()) return;
  const opts = [...host.querySelectorAll<HTMLElement>('.opt.is-graded')];
  for (const o of opts) {
    if (o.classList.contains('st-picked-correct')) o.classList.add('m-fb-pop', 'm-fb-sweep');
    else if (o.classList.contains('st-picked-wrong')) o.classList.add('m-fb-shake');
    else if (o.classList.contains('st-missed')) o.classList.add('m-fb-sweep');
  }
  host.dataset.motionFeedback = String(opts.filter((o) => /\bm-fb-/.test(o.className)).length);
}

function wirePractice() {
  const host = document.getElementById('runner');
  if (!host) return;
  let lastPct = NaN, lastPos = '';
  const onRender = () => {
    // progress bar / counter: animate from the previous question's value
    const fill = host.querySelector<HTMLElement>('.pr-top .progress > span');
    const pct = pctOf(fill);
    const pos = host.querySelector<HTMLElement>('.pr-pos');
    if (!motionOff()) {
      if (Number.isFinite(lastPct) && Number.isFinite(pct) && pct > 0 && pct !== lastPct) growBar(fill, lastPct / pct, 300);
      if (pos && lastPos && pos.textContent !== lastPos) pos.classList.add('m-tick');
    }
    if (Number.isFinite(pct)) lastPct = pct;
    if (pos) lastPos = pos.textContent || '';
    // session result: score count-up + bar
    const sum = host.querySelector<HTMLElement>('[data-summary]');
    if (sum && !sum.dataset.motionDone) {
      sum.dataset.motionDone = '1';
      if (!motionOff()) {
        sum.querySelectorAll<HTMLElement>('[data-score], [data-accuracy]').forEach((el) => countUp(el));
        growBar(sum.querySelector<HTMLElement>('.sum-head .progress > span'), 0, 560);
      }
      lastPct = NaN; lastPos = '';
    }
  };
  const mo = new MutationObserver((recs) => {
    let rendered = false, graded = false, done: HTMLElement | null = null;
    for (const r of recs) {
      if (r.type === 'childList' && r.target === host) rendered = true;
      else if (r.type === 'attributes') {
        const t = r.target as HTMLElement;
        if (r.attributeName === 'class' && t.classList.contains('is-graded')) graded = true;
        else if (r.attributeName === 'data-motion-done' && t.hasAttribute('data-motion-done')) done = t;
      }
    }
    if (rendered) onRender();
    if (graded && host.dataset.motionGrade) feedback(host);
    if (done && (motionOff() || isCalm())) done.removeAttribute('data-motion-done');
  });
  mo.observe(host, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'data-motion-done'] });
  // one-shot classes clear themselves so the same element can react again
  host.addEventListener('animationend', (e) => {
    const t = e.target as HTMLElement;
    if (e.pseudoElement) { if (e.animationName === 'm-sweep') t.classList.remove('m-fb-sweep'); return; }
    if (e.animationName === 'm-pop' && t.classList.contains('m-fb-pop')) t.classList.remove('m-fb-pop');
    else if (e.animationName === 'm-shake') t.classList.remove('m-fb-shake');
    else if (e.animationName === 'm-tick') t.classList.remove('m-tick');
    if (e.animationName === 'm-pop' && t.hasAttribute('data-motion-done')) t.removeAttribute('data-motion-done');
  });
  onRender();
}

let started = false;
export function initMotion() {
  if (started) return;
  started = true;
  wireEntrances();
  wireDisclosures();
  wirePress();
  wireTilt();
  wireHeaderScroll();
  wireKumaSwap();
  wirePractice();
}
