// Static-asset paths used by templates. Pure (no fs): in the Worker there is no filesystem,
// so existence is guaranteed by the build instead (scripts/gen-ogp.mjs).

/** Brand icon (glass candidate B, Ren 2026-12-10) — entrance symbol: header lockup, exercise header
 *  chips, favicon, apple-touch-icon. /brand/* and /favicon.ico are served with max-age=3600 under
 *  stable names, so every reference carries this version query; bump it whenever the icon art changes.
 *  kuma-256.png is glass B too (Ren 2026-12-10 23:04) and carries the same version at its call sites. */
export const BRAND_ICON_VERSION = 'glass-b2';
export const BRAND_ICON = {
  /** transparent 192px (header lockup, exercise chips) */
  mark: `/brand/icon-192.png?v=${BRAND_ICON_VERSION}`,
  /** transparent 512px (app-icon size variant) */
  mark512: `/brand/icon-512.png?v=${BRAND_ICON_VERSION}`,
  /** opaque on #EEF1F4 */
  favicon: `/brand/favicon.png?v=${BRAND_ICON_VERSION}`,
  faviconIco: `/favicon.ico?v=${BRAND_ICON_VERSION}`,
  appleTouch: `/brand/apple-touch-icon.png?v=${BRAND_ICON_VERSION}`,
} as const;

export type ExprName = 'normal' | 'joy' | 'encourage' | 'thinking' | 'teaching' | 'surprised' | 'cheer' | 'sleepy';
/** Expression art version; bump when either set changes (same max-age=3600 stable-name rule). */
export const EXPR_VERSION = 'glass-expr1';
/** 薪KUMA expression image, glass set (Ren 2026-12-10 23:34). Default for the
 *  Liquid Glass theme. Server rendering always emits this set;
 *  src/client/expressions.ts swaps to v3 when <html data-theme="calm">. */
export function brandExpr(name: ExprName): string {
  return `/brand/expressions-glass/${name}.webp?v=${EXPR_VERSION}`;
}
/** 薪KUMA v3 expression image — the Calm theme set (Ren 2026-12-10 23:34). */
export function brandExprV3(name: ExprName): string {
  return `/brand/expressions-v3/${name}.webp?v=${EXPR_VERSION}`;
}

/** Shared OG image version; bump whenever the card design/counts change so social
 *  crawlers do not keep serving the previous stable-name JPG from cache. */
export const OG_IMAGE_VERSION = 'glass-og3';
/** Shared OG image: one per qualification (/og/{qual}.jpg), else /og/default.jpg.
 *  gen-ogp.mjs renders an image for EVERY config/qualifications/*.json entry, so any
 *  routable qualification has one. No per-question / per-challenge images exist. */
export function ogImageFor(qual?: string | null): string {
  const path = qual && /^[a-z][a-z-]*$/.test(qual) ? `/og/${qual}.jpg` : '/og/default.jpg';
  return `${path}?v=${OG_IMAGE_VERSION}`;
}
