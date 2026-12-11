// Server store for shared sets: D1 index + R2 objects, grading separated.
import { validateBundle, LIMITS, type Bundle, type Visibility } from './core';
import type { Env } from '../../lib/env';

export const sharedEnabled = (env?:Env)=> env?.ENABLE_SHARED_SETS==='true';
export const publicAllowed = (env?:Env)=> env?.SHARED_ALLOW_PUBLIC==='true';
const json=(o:unknown,s=200)=>new Response(JSON.stringify(o),{status:s,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}});
export { json };
async function sha256(s:string){const h=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s));
  return [...new Uint8Array(h)].map(b=>b.toString(16).padStart(2,'0')).join('')}
function newId(){const a=new Uint8Array(9);crypto.getRandomValues(a);
  return [...a].map(b=>'0123456789ABCDEFGHJKMNPQRSTVWXYZ'[b%32]).join('')}
function newToken(){const a=new Uint8Array(24);crypto.getRandomValues(a);
  return [...a].map(b=>b.toString(16).padStart(2,'0')).join('')}

export async function ensureSchema(env:Env){
  const db=env.INDEX!; const stmts=[
   `CREATE TABLE IF NOT EXISTS shared_sets(set_id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL DEFAULT 'public',visibility TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'active',current_version INTEGER NOT NULL DEFAULT 1,title TEXT NOT NULL,description TEXT NOT NULL,language TEXT NOT NULL DEFAULT 'ja',question_count INTEGER NOT NULL,exam_category TEXT,difficulty TEXT,source_type TEXT NOT NULL,license TEXT NOT NULL,tags_json TEXT NOT NULL DEFAULT '[]',curriculum_refs_json TEXT NOT NULL DEFAULT '[]',author_display_name TEXT,author_hash TEXT NOT NULL,manage_token_hash TEXT NOT NULL,generator_model TEXT,play_count INTEGER NOT NULL DEFAULT 0,report_count INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,updated_at TEXT NOT NULL)`,
   `CREATE INDEX IF NOT EXISTS idx_shared_public ON shared_sets(tenant_id,visibility,status,created_at DESC)`,
   `CREATE TABLE IF NOT EXISTS shared_reports(id INTEGER PRIMARY KEY AUTOINCREMENT,set_id TEXT NOT NULL,reason TEXT NOT NULL,detail TEXT,reporter_ip_hash TEXT NOT NULL,created_at TEXT NOT NULL)`,
   `CREATE TABLE IF NOT EXISTS shared_rate(ip_hash TEXT NOT NULL,day TEXT NOT NULL,count INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(ip_hash,day))`];
  for(const s of stmts) await db.prepare(s).all();
  try{ await db.prepare(`CREATE VIRTUAL TABLE IF NOT EXISTS shared_sets_fts USING fts5(set_id UNINDEXED,title,description,tags_text,content='')`).all(); }catch{}
}
async function putBundle(env:Env,setId:string,version:number,b:Bundle){
  const base=`shared/public/${setId}/v${version}`;
  const questions=b.questions.map((q,i)=>{const {grading,...rest}=q as any;
    return {...rest,id:`sh-${setId}-${String(i+1).padStart(3,'0')}`,origId:q.id}});
  const grading=Object.fromEntries(b.questions.map((q,i)=>[`sh-${setId}-${String(i+1).padStart(3,'0')}`,q.grading]));
  const idMap=Object.fromEntries(b.questions.map((q,i)=>[q.id,`sh-${setId}-${String(i+1).padStart(3,'0')}`]));
  const explanations=b.explanations.map(x=>({...x,questionId:idMap[x.questionId]??x.questionId}));
  const put=(k:string,v:unknown)=>env.CONTENT!.put(`${base}/${k}`,JSON.stringify(v));
  await Promise.all([put('manifest.json',b.manifest),put('questions.json',questions),
    put('grading.json',grading),put('explanations.json',explanations)]);
}
export async function createSet(env:Env,req:Request){
  await ensureSchema(env);
  const body:any=await req.json().catch(()=>null);
  const visibility=(body?.visibility??'unlisted') as Visibility;
  if(visibility==='public'&&!publicAllowed(env)) return json({error:'公開ライブラリは現在ゲート中です（Local/Unlistedのみ）'},403);
  if(!['unlisted','public'].includes(visibility)) return json({error:'visibility不正'},400);
  const bundle=body?.bundle as Bundle;
  const errs=validateBundle(bundle,visibility);
  if(errs.length) return json({error:'検証不合格',errors:errs},422);
  const ip=req.headers.get('cf-connecting-ip')??req.headers.get('x-forwarded-for')??'local';
  const ipHash=await sha256(ip);const day=new Date().toISOString().slice(0,10);
  const rate:any=await env.INDEX!.prepare('SELECT count FROM shared_rate WHERE ip_hash=? AND day=?').bind(ipHash,day).first();
  if((rate?.count??0)>=LIMITS.ratePerDay) return json({error:`投稿上限（${LIMITS.ratePerDay}セット/日）`},429);
  const setId=newId(),token=newToken(),tokenHash=await sha256(token),now=new Date().toISOString(),m=bundle.manifest;
  await putBundle(env,setId,1,bundle);
  await env.INDEX!.prepare(`INSERT INTO shared_sets(set_id,tenant_id,visibility,title,description,language,question_count,exam_category,difficulty,source_type,license,tags_json,curriculum_refs_json,author_display_name,author_hash,manage_token_hash,generator_model,created_at,updated_at) VALUES(?,'public',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(setId,visibility,m.title,m.description,m.language??'ja',bundle.questions.length,m.examCategory??null,m.difficulty??null,
      m.sourceType,m.license,JSON.stringify(m.tags??[]),JSON.stringify(m.curriculumRefs??[]),m.authorDisplayName??null,
      tokenHash.slice(0,8),tokenHash,m.provenance?.generatorModel??null,now,now).all();
  try{await env.INDEX!.prepare('INSERT INTO shared_sets_fts(set_id,title,description,tags_text) VALUES(?,?,?,?)')
    .bind(setId,m.title,m.description,(m.tags??[]).join(' ')).all();}catch{}
  await env.INDEX!.prepare('INSERT INTO shared_rate(ip_hash,day,count) VALUES(?,?,1) ON CONFLICT(ip_hash,day) DO UPDATE SET count=count+1').bind(ipHash,day).all();
  return json({setId,manageToken:token,url:`/shared/play/${setId}/`,visibility},201);
}
export async function searchSets(env:Env,url:URL){
  await ensureSchema(env);
  const q=url.searchParams.get('q')?.trim()??'',cat=url.searchParams.get('category')??'',sort=url.searchParams.get('sort')??'new';
  const order=sort==='plays'?'play_count DESC':sort==='count'?'question_count DESC':'created_at DESC';
  let rows:any[]=[];
  if(q){ try{ const r:any=await env.INDEX!.prepare(
    `SELECT s.* FROM shared_sets s JOIN shared_sets_fts f ON f.set_id=s.set_id WHERE shared_sets_fts MATCH ? AND s.visibility='public' AND s.status='active' ORDER BY s.${order} LIMIT 50`)
    .bind(q.replace(/"/g,'')).all(); rows=r.results??[]; }catch{ rows=[]; }
    if(!rows.length){ const like=`%${q}%`; const r:any=await env.INDEX!.prepare(
      `SELECT * FROM shared_sets WHERE visibility='public' AND status='active' AND (title LIKE ? OR description LIKE ? OR tags_json LIKE ?) ORDER BY ${order} LIMIT 50`)
      .bind(like,like,like).all(); rows=r.results??[]; }
  } else { const r:any=await env.INDEX!.prepare(
    `SELECT * FROM shared_sets WHERE visibility='public' AND status='active' ${cat?'AND exam_category=?':''} ORDER BY ${order} LIMIT 50`)
    .bind(...(cat?[cat]:[])).all(); rows=r.results??[]; }
  return json({sets:rows.map(publicRow)});
}
const publicRow=(r:any)=>({setId:r.set_id,title:r.title,description:r.description,questionCount:r.question_count,
  examCategory:r.exam_category,difficulty:r.difficulty,tags:JSON.parse(r.tags_json||'[]'),
  authorDisplayName:r.author_display_name,authorHash:r.author_hash,playCount:r.play_count,createdAt:r.created_at,visibility:r.visibility});
async function getRow(env:Env,setId:string){await ensureSchema(env);
  return env.INDEX!.prepare('SELECT * FROM shared_sets WHERE set_id=?').bind(setId).first<any>();}
async function getObj(env:Env,key:string){const o=await env.CONTENT!.get(key);return o?JSON.parse(await o.text()):null}
export async function getSet(env:Env,setId:string){
  const row:any=await getRow(env,setId);
  if(!row||row.status!=='active') return json({error:'not found'},404);
  const base=`shared/public/${setId}/v${row.current_version}`;
  const [manifest,questions]=await Promise.all([getObj(env,`${base}/manifest.json`),getObj(env,`${base}/questions.json`)]);
  await env.INDEX!.prepare('UPDATE shared_sets SET play_count=play_count+1 WHERE set_id=?').bind(setId).all();
  return json({set:publicRow(row),manifest,questions}); // grading never included
}
export async function gradeSet(env:Env,setId:string,req:Request){
  const row:any=await getRow(env,setId);
  if(!row||row.status!=='active') return json({error:'not found'},404);
  const body:any=await req.json().catch(()=>({}));
  const base=`shared/public/${setId}/v${row.current_version}`;
  const [grading,explanations]=await Promise.all([getObj(env,`${base}/grading.json`),getObj(env,`${base}/explanations.json`)]);
  // only the requested questions are graded/returned (per-question immediate grading
  // must not leak the rest of the set answers/explanations)
  const wanted=Object.keys(body.answers??{});
  const results=Object.entries(grading??{}).filter(([qid])=>wanted.includes(qid)).map(([qid,g]:any)=>{
    const picked:string[]=body.answers?.[qid]??[];const ans:string[]=g?.answerLabels??[];
    const correct=picked.length===ans.length&&ans.every(a=>picked.includes(a));
    return {questionId:qid,correct,answerLabels:ans,picked};});
  return json({results,explanations:(explanations??[]).filter((x:any)=>wanted.includes(x.questionId))});
}
export async function reportSet(env:Env,setId:string,req:Request){
  const row:any=await getRow(env,setId); if(!row) return json({error:'not found'},404);
  const body:any=await req.json().catch(()=>({}));
  const ip=req.headers.get('cf-connecting-ip')??'local';const ipHash=await sha256(ip);
  await env.INDEX!.prepare('INSERT INTO shared_reports(set_id,reason,detail,reporter_ip_hash,created_at) VALUES(?,?,?,?,?)')
    .bind(setId,body.reason??'other',body.detail??null,ipHash,new Date().toISOString()).all();
  const c:any=await env.INDEX!.prepare('SELECT COUNT(DISTINCT reporter_ip_hash) AS n FROM shared_reports WHERE set_id=?').bind(setId).first();
  const copyright:any=await env.INDEX!.prepare("SELECT COUNT(*) AS n FROM shared_reports WHERE set_id=? AND reason='copyright'").bind(setId).first();
  if((copyright?.n??0)>=1||(c?.n??0)>=3)
    await env.INDEX!.prepare("UPDATE shared_sets SET status='hidden',report_count=? WHERE set_id=?").bind(c?.n??0,setId).all();
  return json({ok:true});
}
export async function manageSet(env:Env,setId:string,req:Request){
  const row:any=await getRow(env,setId); if(!row) return json({error:'not found'},404);
  const token=req.headers.get('x-manage-token')??'';
  if(await sha256(token)!==row.manage_token_hash) return json({error:'manageToken不一致'},403);
  if(req.method==='DELETE'){
    await env.INDEX!.prepare("UPDATE shared_sets SET status='deleted',updated_at=? WHERE set_id=?").bind(new Date().toISOString(),setId).all();
    return json({ok:true,deleted:true});}
  const body:any=await req.json().catch(()=>null);
  const errs=validateBundle(body?.bundle,row.visibility);
  if(errs.length) return json({error:'検証不合格',errors:errs},422);
  const v=row.current_version+1;await putBundle(env,setId,v,body.bundle);
  await env.INDEX!.prepare('UPDATE shared_sets SET current_version=?,title=?,description=?,question_count=?,updated_at=? WHERE set_id=?')
    .bind(v,body.bundle.manifest.title,body.bundle.manifest.description,body.bundle.questions.length,new Date().toISOString(),setId).all();
  return json({ok:true,version:v});
}
