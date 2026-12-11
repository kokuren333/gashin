import { runtime } from '../../../../lib/env';
import { sharedEnabled, getSet, manageSet, json } from '../../../../modules/shared-sets/server';
const h=(fn:any)=>async({locals,params,request}:any)=>{const {env}=runtime(locals);
  return sharedEnabled(env)?fn(env,params.setId,request):json({error:'not found'},404)};
export const GET=h((env:any,id:string)=>getSet(env,id));
export const PUT=h(manageSet); export const DELETE=h(manageSet);
