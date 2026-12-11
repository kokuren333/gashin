import { runtime } from '../../../../lib/env';
import { sharedEnabled, createSet, searchSets, json } from '../../../../modules/shared-sets/server';
export const GET=async({locals,url}:any)=>{const {env}=runtime(locals);
  return sharedEnabled(env)?searchSets(env,url):json({error:'not found'},404)};
export const POST=async({locals,request}:any)=>{const {env}=runtime(locals);
  return sharedEnabled(env)?createSet(env,request):json({error:'not found'},404)};
