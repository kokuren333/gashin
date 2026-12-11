// Figure lightbox with pinch / wheel zoom and pan, plus prev/next navigation across
// all figures of the same question (Package C). Progressive enhancement over <a href=image>.
let dlg: HTMLDialogElement | null = null;
let group: HTMLAnchorElement[] = [];
let index = 0;

function build() {
  dlg = document.createElement('dialog');
  dlg.className = 'lightbox';
  dlg.innerHTML = `<div class="lb-stage"><div class="lb-img"></div></div>
<div class="lb-bar"><button type="button" class="lb-btn" data-nav="prev" aria-label="前の図">‹ 前</button><span class="lb-count" aria-live="polite"></span><button type="button" class="lb-btn" data-nav="next" aria-label="次の図">次 ›</button><button type="button" class="lb-btn" data-z="out" aria-label="縮小">－</button><button type="button" class="lb-btn" data-z="reset">等倍</button><button type="button" class="lb-btn" data-z="in" aria-label="拡大">＋</button><button type="button" class="lb-btn lb-close" aria-label="閉じる">閉じる</button></div>`;
  document.body.appendChild(dlg);
  const stage = dlg.querySelector<HTMLElement>('.lb-stage')!;
  const img = dlg.querySelector<HTMLElement>('.lb-img')!;
  let scale = 1, tx = 0, ty = 0;
  const apply = () => { img.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`; };
  const reset = () => { scale = 1; tx = 0; ty = 0; apply(); };
  (dlg as HTMLDialogElement & { _reset?: () => void })._reset = reset;
  const showFigure = (i: number) => {
    if (!group.length) return;
    index = Math.max(0, Math.min(group.length - 1, i));
    const a = group[index];
    const box = dlg!.querySelector<HTMLElement>('.lb-img')!;
    box.innerHTML = '';
    const srcs = [...a.querySelectorAll('img')];
    if (!srcs.length) { const im = document.createElement('img'); im.src = a.href; box.appendChild(im); }
    for (const s of srcs) { const im = document.createElement('img'); im.src = s.currentSrc || s.src; im.alt = s.alt; im.draggable = false; box.appendChild(im); }
    reset();
    const multi = group.length > 1;
    dlg!.querySelector<HTMLElement>('.lb-count')!.textContent = multi ? `${index + 1} / ${group.length}` : '';
    // collapse (not just hide) nav + count when there is nothing to page through, so the
    // bar fits 390px (UI round 2: 閉じる was clipped with 7 buttons on a phone)
    dlg!.querySelector<HTMLButtonElement>('[data-nav="prev"]')!.style.display = multi ? '' : 'none';
    dlg!.querySelector<HTMLButtonElement>('[data-nav="next"]')!.style.display = multi ? '' : 'none';
    dlg!.querySelector<HTMLElement>('.lb-count')!.style.display = multi ? '' : 'none';
    dlg!.querySelector<HTMLButtonElement>('[data-nav="prev"]')!.disabled = index === 0;
    dlg!.querySelector<HTMLButtonElement>('[data-nav="next"]')!.disabled = index === group.length - 1;
  };
  (dlg as HTMLDialogElement & { _show?: (i: number) => void })._show = showFigure;
  // explanation table figure (inline SVG): deep clone into .lb-img; zoom/pan below transform .lb-img
  const showSvg = (src: SVGSVGElement) => {
    group = []; index = 0;
    const box = dlg!.querySelector<HTMLElement>('.lb-img')!;
    box.innerHTML = '';
    const svg = src.cloneNode(true) as SVGSVGElement;
    const natural = Number(src.getAttribute('width')) || src.viewBox?.baseVal?.width || src.getBoundingClientRect().width;
    svg.style.maxWidth = 'none';
    svg.style.width = `${Math.min(natural, innerWidth * 0.94)}px`;
    svg.style.height = 'auto';
    svg.removeAttribute('height');
    svg.classList.add('lb-svg');
    box.appendChild(svg);
    reset();
    dlg!.querySelector<HTMLElement>('.lb-count')!.textContent = '';
    for (const n of ['prev', 'next']) {
      const b = dlg!.querySelector<HTMLButtonElement>(`[data-nav="${n}"]`)!;
      b.style.display = 'none'; b.disabled = true;
    }
    dlg!.querySelector<HTMLElement>('.lb-count')!.style.display = 'none';
  };
  (dlg as HTMLDialogElement & { _showSvg?: (s: SVGSVGElement) => void })._showSvg = showSvg;
  const pts = new Map<number, { x: number; y: number }>();
  let startDist = 0, startScale = 1, last: { x: number; y: number } | null = null, downAt: { x: number; y: number } | null = null;
  stage.addEventListener('pointerdown', (e) => { stage.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (pts.size === 2) { const [a, b] = [...pts.values()]; startDist = Math.hypot(a.x - b.x, a.y - b.y); startScale = scale; } last = { x: e.clientX, y: e.clientY }; if (pts.size === 1) downAt = { x: e.clientX, y: e.clientY }; });
  stage.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (startDist > 0) scale = Math.min(8, Math.max(1, startScale * (d / startDist)));
      apply();
    } else if (pts.size === 1 && last && scale > 1) {
      tx += e.clientX - last.x; ty += e.clientY - last.y; last = { x: e.clientX, y: e.clientY }; apply();
    }
  });
  const up = (e: PointerEvent) => {
    const wasSingle = pts.size === 1;
    pts.delete(e.pointerId); if (pts.size < 2) startDist = 0; last = null; if (scale <= 1) { tx = 0; ty = 0; apply(); }
    // swipe (only when not zoomed): horizontal flick moves between figures
    if (wasSingle && downAt && scale === 1 && group.length > 1) {
      const dx = e.clientX - downAt.x, dy = e.clientY - downAt.y;
      if (Math.abs(dx) > 60 && Math.abs(dx) > 1.6 * Math.abs(dy)) showFigure(index + (dx < 0 ? 1 : -1));
    }
    downAt = null;
  };
  stage.addEventListener('pointerup', up);
  stage.addEventListener('pointercancel', up);
  stage.addEventListener('wheel', (e) => { e.preventDefault(); scale = Math.min(8, Math.max(1, scale * (e.deltaY < 0 ? 1.15 : 1 / 1.15))); if (scale === 1) { tx = 0; ty = 0; } apply(); }, { passive: false });
  stage.addEventListener('dblclick', () => { scale = scale > 1 ? 1 : 2.5; tx = 0; ty = 0; apply(); });
  dlg.querySelector('.lb-bar')!.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement).closest('button');
    if (!t) return;
    if (t.classList.contains('lb-close')) { dlg!.close(); return; }
    if (t.dataset.nav === 'prev') { showFigure(index - 1); return; }
    if (t.dataset.nav === 'next') { showFigure(index + 1); return; }
    const z = t.dataset.z;
    if (z === 'in') scale = Math.min(8, scale * 1.5);
    if (z === 'out') scale = Math.max(1, scale / 1.5);
    if (z === 'reset') { scale = 1; tx = 0; ty = 0; }
    apply();
  });
  dlg.addEventListener('keydown', (e) => {
    if (group.length < 2) return;
    if (e.key === 'ArrowRight') showFigure(index + 1);
    if (e.key === 'ArrowLeft') showFigure(index - 1);
  });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg!.close(); });
}

export function initLightbox() {
  document.addEventListener('click', (e) => {
    const tb = (e.target as HTMLElement).closest<HTMLElement>('[data-lightbox-table]');
    if (tb && !e.defaultPrevented && e.button === 0) {
      const svg = tb.querySelector('svg');
      if (!svg) return;
      e.preventDefault();
      if (!dlg) build();
      (dlg as HTMLDialogElement & { _showSvg?: (s: SVGSVGElement) => void })._showSvg?.(svg);
      dlg!.showModal();
      return;
    }
    const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[data-lightbox]');
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    if (!dlg) build();
    // navigation group = every figure link of the same question (article), in page order
    const scope = a.closest('article.qv') || a.closest('.pr-body') || document.body;
    group = [...scope.querySelectorAll<HTMLAnchorElement>('a[data-lightbox]')];
    if (!group.includes(a)) group = [a];
    (dlg as HTMLDialogElement & { _show?: (i: number) => void })._show?.(group.indexOf(a));
    dlg!.showModal();
  });
}
