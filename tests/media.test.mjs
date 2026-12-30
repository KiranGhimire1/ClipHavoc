import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {handleMedia} from '../src/media-api.js';

function setup(t){
 const sql=new DatabaseSync(':memory:');
 for(const migration of ['0000_cliphavoc.sql','0001_studio.sql','0002_media_slots.sql'])sql.exec(readFileSync(new URL('../drizzle/'+migration,import.meta.url),'utf8'));
 t.after(()=>sql.close());
 const DB={async batch(statements){sql.exec('BEGIN');try{const results=[];for(const statement of statements)results.push(await statement.run());sql.exec('COMMIT');return results;}catch(error){sql.exec('ROLLBACK');throw error}},prepare(q){const s=sql.prepare(q);let args=[];return{bind(...x){args=x;return this},async first(){return s.get(...args)||null},async all(){return{results:s.all(...args)}},async run(){return{meta:s.run(...args)}}}}};
 const storage=new Map();
 const BUCKET={async put(k,v){storage.set(k,new Uint8Array(v))},async get(k,opt){const v=storage.get(k);if(!v)return null;return{body:opt?.range?v.slice(opt.range.offset,opt.range.offset+opt.range.length):v}},async delete(k){storage.delete(k)}};
 const env={DB,BUCKET};
 return async function call(path,method='GET',body,role='visitor',headers={}){
   const identity=role==='visitor'?null:{id:role,email:role+'@example.test',name:role,admin:role==='owner'};
   const json=body&&!(body instanceof Uint8Array);
   return await handleMedia(new Request('https://studio.example.test'+path,{method,headers:{...(json?{'Content-Type':'application/json'}:{}),...headers},body:json?JSON.stringify(body):body}),{...env,IDENTITY:identity})
 }
}
test('seven fixed media slots retain last saved content on blank replacement',async t=>{
 const api=setup(t);
 const initial=await (await api('/api/mediaslots')).json();assert.equal(initial.slots.length,7);assert.equal(initial.slots[0].imageUrl,'');
 assert.equal((await api('/api/mediaslots/work-1','PATCH',{imageUrl:'https://example.test/thumb.webp'},'member')).status,403);
 assert.equal((await api('/api/mediaslots/work-1','PATCH',{imageUrl:'javascript:alert(1)'},'owner')).status,400);
 const saved=await (await api('/api/mediaslots/work-1','PATCH',{title:'A better concept',imageUrl:'https://example.test/old.webp',videoUrl:'https://example.test/clip.mp4'},'owner')).json();
 assert.equal(saved.slot.title,'A better concept');
 const blank=await (await api('/api/mediaslots/work-1','PATCH',{imageUrl:'',videoUrl:'',title:''},'owner')).json();
 assert.equal(blank.slot.imageUrl,'https://example.test/old.webp');
 assert.equal(blank.slot.videoUrl,'https://example.test/clip.mp4');
 const replacement=await (await api('/api/mediaslots/work-1','PATCH',{imageUrl:'https://example.test/new.webp'},'owner')).json();
 assert.equal(replacement.slot.imageUrl,'https://example.test/new.webp');
 assert.equal(replacement.slot.videoUrl,'https://example.test/clip.mp4');
 assert.equal((await (await api('/api/mediaslots')).json()).slots.find(x=>x.id==='work-2').imageUrl,'');
 assert.equal((await api('/api/mediaslots/work-8','PATCH',{},'owner')),null);
});
test('uploads are admin-only, format-checked, private until linked, range-readable and replaceable',async t=>{
 const api=setup(t),png=Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/f9sAAAAASUVORK5CYII=','base64'));
 assert.equal((await api('/api/mediaupload','POST',png,'member',{'Content-Type':'image/png'})).status,403);
 assert.equal((await api('/api/mediaupload','POST',png,'owner',{'Content-Type':'video/mp4'})).status,400);
 assert.equal((await api('/api/mediaupload','POST',png,'owner',{'Content-Type':'image/png','Origin':'https://other.test'})).status,403);
 const res=await api('/api/mediaupload','POST',png,'owner',{'Content-Type':'image/png'});
 assert.equal(res.status,201);
 const {url,kind}=await res.json();assert.equal(kind,'image');
 assert.equal((await api(url)).status,404);
 assert.equal((await api(url,'GET',undefined,'owner')).status,200);
 assert.equal((await api('/api/mediaslots/hero-1','PATCH',{videoUrl:url},'owner')).status,400);
 assert.equal((await api('/api/mediaslots/hero-1','PATCH',{imageUrl:url},'owner')).status,200);
 const visible=await api(url);assert.equal(visible.status,200);assert.deepEqual(new Uint8Array(await visible.arrayBuffer()),png);
 const range=await api(url,'GET',undefined,'visitor',{Range:'bytes=0-3'});assert.equal(range.status,206);assert.equal(range.headers.get('content-range'),'bytes 0-3/'+png.length);
 assert.deepEqual(new Uint8Array(await range.arrayBuffer()),png.slice(0,4));
 await api('/api/mediaslots/hero-1','PATCH',{imageUrl:'https://example.test/new.jpg'},'owner');
 assert.equal((await api(url)).status,404);
});
