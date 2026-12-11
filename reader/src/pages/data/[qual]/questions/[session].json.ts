import type { APIRoute } from 'astro';
import { runtime } from '../../../../lib/env';
import { sessionBundle } from '../../../../lib/bundle-response';

export const GET: APIRoute = ({ locals, params }) =>
  sessionBundle(runtime(locals).env, params.qual ?? '', params.session, 'questions');
