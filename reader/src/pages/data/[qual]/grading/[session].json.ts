import type { APIRoute } from 'astro';
import { runtime } from '../../../../lib/env';
import { gradingResponse } from '../../../../lib/grading-handler';

export const GET: APIRoute = ({ locals, params }) =>
  gradingResponse(runtime(locals).env, params.qual ?? '', params.session);
