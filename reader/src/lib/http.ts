import type { Env } from './env';

export const asset = /^\/(?:_astro\/|brand\/|vendor\/|og\/|favicon\.ico$|manifest\.webmanifest$|sw\.js$|offline\.html$)/;
export async function validAuth(header: string | null, user: string, password: string) {
  const match = /^Basic ([A-Za-z0-9+/]+={0,2})$/i.exec(header ?? '');
  let supplied = new Uint8Array();
  try { if (match) supplied = Uint8Array.from(atob(match[1]), (char) => char.charCodeAt(0)); } catch {}
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', supplied),
    crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${user}:${password}`)),
  ]);
  let diff = 0;
  const actual = new Uint8Array(a);
  const expected = new Uint8Array(b);
  for (let i = 0; i < expected.length; i++) diff |= actual[i] ^ expected[i];
  return diff === 0;
}

// CSP (Ren 2026-12-11 pre-launch): everything is same-origin except figure images on the
// assets domain; share/report links are navigations, not subresources. 'unsafe-inline' for
// script/style is required today by the pre-paint flash-fix inline scripts (Base theme paint,
// NavBadgePaint, hero paint — define:vars variants), inline onerror image fallbacks, the
// @view-transition inline style, style attributes, and KaTeX-generated style attributes.
// Tightening path: externalize pre-paint scripts as classic scripts with data-* config and
// replace onerror attributes with delegated error listeners, then drop script 'unsafe-inline'.
// KaTeX fonts/CSS are vendored same-origin (/vendor/katex), glass SVG filters are same-document
// fragments, share-image download uses blob: URLs.
export const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' https://assets.gashin.slophilia.com data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "media-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "frame-src 'none'",
].join('; ');

export function headersFor(env: Env | undefined, response: Response, policy?: string) {
  const result = new Response(response.body, response);
  if (env?.NOINDEX === '1') result.headers.set('X-Robots-Tag', 'noindex,nofollow');
  result.headers.set('Content-Security-Policy', contentSecurityPolicy);
  result.headers.set('X-Content-Type-Options', 'nosniff');
  result.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  result.headers.set('X-Frame-Options', 'DENY');
  result.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  if (env?.BASIC_PASS) result.headers.set('Cache-Control', 'private, no-store');
  else if (policy) result.headers.set('Cache-Control', policy);
  return result;
}

export async function authResponse(env: Env | undefined, request: Request) {
  if (env?.BASIC_PASS && !await validAuth(request.headers.get('Authorization'), env.BASIC_USER ?? 'gashin', env.BASIC_PASS)) {
    return headersFor(env, new Response('Authentication required', {
      status: 401, headers: { 'WWW-Authenticate': 'Basic realm="Gashin", charset="UTF-8"' },
    }));
  }
  return null;
}
