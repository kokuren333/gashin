import { defineMiddleware } from 'astro:middleware';
import { cacheKey, edgeCache, edgePolicy } from './lib/cache';
import { authResponse, headersFor } from './lib/http';
import { runtime } from './lib/env';
import { publicSession, revision } from './lib/index-db';
import { registry } from './lib/site';

export const onRequest = defineMiddleware(async ({ locals, request, url, params }, next) => {
  const { env, ctx } = runtime(locals);
  const denied = await authResponse(env, request);
  if (denied) return denied;
  const respond = (response: Response, policy?: string) => headersFor(env, response, policy);
  if (url.pathname.startsWith('/__gashin_cache__')) return respond(new Response('Not found', { status: 404 }));
  if (/^\/(?:shared|api\/shared)(?:\/|$)/.test(url.pathname) && env?.ENABLE_SHARED_SETS !== 'true')
    return respond(new Response('Not found', { status: 404 }));
  if (/^\/(?:api|data)(?:\/|$)/.test(url.pathname)) return respond(await next());
  if (/^\/shared(?:\/|$)/.test(url.pathname)) return respond(await next());
  // Page routes have one canonical form, with a trailing slash (V3 `trailingSlash: 'always'`), so
  // canonical/og:url and the HTML cache key never see the slash-less variant. Files (a dot in the
  // last segment), /api, /data (handled above) and /404 (target of page-level Astro.rewrite) are left alone.
  if (url.pathname !== '/404' && !url.pathname.endsWith('/') && !/\.[^/]*$/.test(url.pathname) && ['GET', 'HEAD'].includes(request.method)) {
    return respond(new Response(null, { status: 301, headers: { Location: `${url.pathname}/${url.search}` } }), 'public, max-age=3600');
  }
  const q = /^\/([^/]+)\/q\/([1-9]\d{0,8})-[A-Za-z]+-\d{3}\/?$/.exec(url.pathname);
  const session = q ? await publicSession(env, q[1], Number(q[2])) : null;
  if ((q && !session) || (!q && params.qual && !await registry(env, params.qual))) {
    // V3 404 page (pages/404.astro sets status 404); never enters the HTML cache.
    const page = await next('/404');
    return respond(new Response(page.body, { status: 404, headers: page.headers }));
  }
  const cache = edgeCache();
  if (request.method !== 'GET' || url.search || !env?.INDEX || !cache) return respond(await next());
  const rev = session ? `${session.nav_revision}.${session.qual_meta_revision}.${session.revision}`
    : params.qual ? (await Promise.all([revision(env, '@nav'), revision(env, params.qual)])).join('.')
    : String(await revision(env));
  const key = cacheKey(url.origin, `${env.SITE_ENV ?? 'local'}:html:${url.pathname}`, `${env.BUILD_REVISION ?? 'local'}:${rev}`);
  const saved = await cache.match(key).catch(() => undefined);
  if (saved) {
    const hit = respond(saved, 'public, max-age=0, must-revalidate');
    hit.headers.set('X-Gashin-Cache', 'HIT');
    return hit;
  }
  const response = await next();
  if (!response.ok || !response.headers.get('Content-Type')?.startsWith('text/html') || response.headers.has('Set-Cookie')) {
    return respond(response);
  }
  const stored = new Response(response.body, response);
  const tag = q ? `${q[1]}-${q[2]},${q[1]}-${url.pathname.split('/')[3]}` : params.qual ?? 'gashin';
  stored.headers.set('Cache-Tag', `${tag},rev-${rev}`);
  stored.headers.set('Cache-Control', edgePolicy);
  const write = cache.put(key, stored.clone()).catch(() => {});
  if (ctx) ctx.waitUntil(write);
  else await write;
  // Only the revision-keyed internal response receives a shared TTL.
  const result = respond(stored, 'public, max-age=0, must-revalidate');
  result.headers.set('X-Gashin-Cache', 'MISS');
  return result;
});
