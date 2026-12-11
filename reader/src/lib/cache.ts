import type { Env } from './env';

export const edgePolicy = 'public, max-age=0, s-maxage=86400, stale-while-revalidate=604800';
export function edgeCache(): Cache | undefined {
  return (globalThis.caches as (CacheStorage & { default?: Cache }) | undefined)?.default;
}
export function cacheKey(origin: string, name: string, revision: string) {
  const url = new URL('/__gashin_cache__', origin);
  url.searchParams.set('key', name);
  url.searchParams.set('rev', revision);
  return new Request(url);
}

const stores = new WeakMap<NonNullable<Env['CONTENT']>, Map<string, unknown>>();
export async function bundle<T>(env: Env | undefined, name: string, revision: number): Promise<T | null> {
  const bucket = env?.CONTENT;
  if (!bucket) return null;
  let store = stores.get(bucket);
  if (!store) {
    store = new Map();
    stores.set(bucket, store);
  }
  const id = `${name}@${revision}`;
  if (store.has(id)) {
    const existing = store.get(id);
    store.delete(id);
    store.set(id, existing);
    return existing as T;
  }
  const cache = edgeCache();
  const request = cacheKey(env.CACHE_ORIGIN || 'https://gashin.slophilia.com',
    `${env.SITE_ENV || 'local'}:r2:${name}`, String(revision));
  const hit = await cache?.match(request).catch(() => undefined);
  let parsed: T;
  if (hit) {
    parsed = await hit.json() as T;
  } else {
    const object = await bucket.get(name);
    if (!object) return null;
    const body = await object.text();
    parsed = JSON.parse(body) as T;
    await cache?.put(request, new Response(body, {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400' },
    })).catch(() => {});
  }
  store.set(id, parsed);
  if (store.size > 48) store.delete(store.keys().next().value!);
  return parsed;
}
