import type { APIRoute } from 'astro';
import { runtime } from '../../../lib/env';
import { qualificationIndex } from '../../../lib/bundle-response';

export const GET: APIRoute = ({ locals, params }) => qualificationIndex(runtime(locals).env, params.qual ?? '');
