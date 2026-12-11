import { runtime } from '../../../../../lib/env';
import { sharedEnabled, gradeSet, json } from '../../../../../modules/shared-sets/server';
export const POST=async({locals,params,request}:any)=>{const {env}=runtime(locals);
  return sharedEnabled(env)?gradeSet(env,params.setId,request):json({error:'not found'},404)};
