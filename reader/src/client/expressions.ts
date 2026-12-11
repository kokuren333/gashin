// Expression-set theme hook (Ren 2026-12-10 23:34): glass expressions by
// default (Liquid Glass theme), 薪KUMA v3 in the Calm theme.
// Server rendering always emits the glass set; this swaps the path segment
// whenever <html data-theme> says calm, and keeps swapping on theme change
// and on dynamically injected result/empty-state images. The theme track owns
// data-theme (glass / calm) and its pre-paint application; this
// module only keys off that attribute, so the two compose in either order.
import { EXPR_VERSION, type ExprName } from '../lib/assets';

const EXPR_SRC = /\/brand\/expressions-(?:glass|v3)\/(\w+)\.webp(?:\?.*)?$/;

function exprSet(): 'glass' | 'v3' {
  return document.documentElement.dataset.theme === 'calm' ? 'v3' : 'glass';
}

/** Expression URL for client-injected markup, correct for the current theme. */
export function exprSrc(name: ExprName): string {
  return `/brand/expressions-${exprSet()}/${name}.webp?v=${EXPR_VERSION}`;
}

function syncOne(el: Element) {
  for (const attr of ['src', 'data-expr-normal', 'data-expr-thinking', 'data-expr-encourage', 'data-expr-joy', 'data-expr-cheer']) {
    const v = el.getAttribute(attr);
    const m = v && EXPR_SRC.exec(v);
    if (m) el.setAttribute(attr, exprSrc(m[1] as ExprName));
  }
}

function syncAll(root: ParentNode = document) {
  root.querySelectorAll('img[src*="/brand/expressions-"], [data-expr-normal]').forEach(syncOne);
}

export function initExprTheme() {
  syncAll();
  // theme switch (data-theme on <html>) re-skins every expression on the page
  new MutationObserver(() => syncAll()).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });
  // runner/review inject result and empty-state images after load
  new MutationObserver((records) => {
    for (const r of records) {
      r.addedNodes.forEach((n) => {
        if (n instanceof Element) {
          if (n.matches('img[src*="/brand/expressions-"]')) syncOne(n);
          syncAll(n);
        }
      });
    }
  }).observe(document.body, { childList: true, subtree: true });
}
