import type { APIRoute } from 'astro';
import { runtime } from '../../lib/env';
import { search } from '../../lib/search-handler';

export const GET: APIRoute = async ({ locals, url }) => Response.json(
  await search(runtime(locals).env, url.searchParams.get('code') ?? '', url.searchParams.get('qual')),
  { headers: { 'Cache-Control': 'no-store' } },
);
