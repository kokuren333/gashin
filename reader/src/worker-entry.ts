import { createExports as astroExports } from '@astrojs/cloudflare/entrypoints/server.js';
import { asset, authResponse, headersFor } from './lib/http';
import type { Env } from './lib/env';

export function createExports(manifest: Parameters<typeof astroExports>[0]) {
  const { default: astro } = astroExports({ ...manifest, assets: new Set([...manifest.assets].filter((url) => asset.test(url))) });
  return {
    default: {
      async fetch(request: Request, env: Env, ctx: Parameters<typeof astro.fetch>[2]) {
        const { pathname, origin } = new URL(request.url);
        if (asset.test(pathname) && env.ASSETS && ['GET', 'HEAD'].includes(request.method)) {
          const denied = await authResponse(env, request);
          if (denied) return denied;
          const response = await env.ASSETS.fetch(request);
          // Only content-hashed build output is immutable. /og/*, /brand/*, /vendor/* and favicon
          // keep stable names across rebuilds, so they get a short max-age to let regenerated files propagate.
          const policy = pathname === '/sw.js' ? 'public, max-age=0, must-revalidate'
            : pathname.startsWith('/_astro/') ? 'public, max-age=31536000, immutable'
            : 'public, max-age=3600, stale-while-revalidate=86400';
          return headersFor(env, response, response.ok ? policy : undefined);
        }
        return headersFor(env, await astro.fetch(request as unknown as Parameters<typeof astro.fetch>[0], { ...env, CACHE_ORIGIN: origin } as Parameters<typeof astro.fetch>[1], ctx));
      },
    },
  };
}
