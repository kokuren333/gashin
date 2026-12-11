// Local (device-only) shared sets in IndexedDB. Namespace: gashin-shared / history:shared:*
import type { Bundle } from './core';
export interface LocalSet { id:string; bundle:Bundle; createdAt:string }
function db():Promise<IDBDatabase>{return new Promise((res,rej)=>{
  const r=indexedDB.open('gashin-shared',1);
  r.onupgradeneeded=()=>r.result.createObjectStore('sets',{keyPath:'id'});
  r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);})}
async function tx<T>(mode:IDBTransactionMode,fn:(s:IDBObjectStore)=>IDBRequest<T>):Promise<T>{
  const d=await db();return new Promise((res,rej)=>{const q=fn(d.transaction('sets',mode).objectStore('sets'));
    q.onsuccess=()=>res(q.result);q.onerror=()=>rej(q.error);})}
export const localPut=(s:LocalSet)=>tx('readwrite',st=>st.put(s));
export const localGet=(id:string)=>tx<LocalSet|undefined>('readonly',st=>st.get(id));
export const localAll=()=>tx<LocalSet[]>('readonly',st=>st.getAll());
export const localDelete=(id:string)=>tx('readwrite',st=>st.delete(id));
export const esc=(s:unknown)=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export function blocksHtml(blocks:any[]=[]):string{
  return blocks.map(b=>b.type==='table'
    ? `<table>${(b.rows??[]).map((r:string[])=>`<tr>${r.map(c=>`<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>`
    : `<p class="para">${esc(b.text??'')}</p>`).join('');}
