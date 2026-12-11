// Small SSR helpers shared by the page frontmatter (frontend track).
import type { AstroGlobal } from 'astro';
import { runtime } from './env';

/** Worker bindings for this request (Astro.locals.runtime.env via @astrojs/cloudflare). */
export function envOf(Astro: Pick<AstroGlobal, 'locals'>) {
  return runtime(Astro.locals).env;
}

/** Render the V3 404 page with status 404 (unknown route, unpublished or rights-gated
 *  qualification, unknown question/area/challenge). */
export function notFound(Astro: Pick<AstroGlobal, 'rewrite' | 'response'>) {
  Astro.response.status = 404;
  return Astro.rewrite('/404');
}
