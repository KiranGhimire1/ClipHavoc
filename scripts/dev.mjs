import http from 'node:http';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
const root=path.resolve(import.meta.dirname,'..'); const dbDir=path.join(root,'.local');fs.mkdirSync(dbDir,{recursive:true});
const db=new DatabaseSync(path.join(dbDir,'dev.sqlite'));db.exec('PRAGMA foreign_keys=ON; CREATE TABLE IF NOT EXISTS _migrations(name TEXT PRIMARY KEY);');
for(const name of fs.readdirSync(path.join(root,'drizzle')).sort().filter(n=>n.endsWith('.sql'))){if(!db.prepare('SELECT name FROM _migrations WHERE name=?').get(name)){db.exec('BEGIN');try{db.exec(fs.readFileSync(path.join(root,'drizzle',name),'utf8'));db.prepare('INSERT INTO _migrations(name) VALUES(?)').run(name);db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}}}
const DB={prepare(sql){return stmt(sql,[])},async batch(statements){db.exec('BEGIN');try{const out=[];for(const s of statements)out.push(await s.execute());db.exec('COMMIT');return out}catch(e){db.exec('ROLLBACK');throw e}}};
function stmt(sql,params){return{async execute(){return db.prepare(sql).columns().length?this.all():this.run()},bind(...v){return stmt(sql,v)},async first(col){let r=db.prepare(sql).get(...params)||null;return col&&r?r[col]:r},async all(){return {success:true,results:db.prepare(sql).all(...params)}},async run(){const r=db.prepare(sql).run(...params);return{success:true,meta:{changes:r.changes,last_row_id:r.lastInsertRowid}}}}}
const localEmail=process.env.ADMIN_EMAIL||'admin@cliphavoc.test';const port=Number(process.env.PORT||3000);
const storage=path.join(dbDir,'storage');fs.mkdirSync(storage,{recursive:true});
function storagePath(key){if(!/^slot-media\/[a-z0-9-]{36}\.(jpg|png|webp|mp4|webm)$/.test(key))throw Error('Invalid local object key');return path.join(storage,key.split('/').at(-1))}
const BUCKET={async put(key,bytes){fs.writeFileSync(storagePath(key),bytes)},async get(key,options){try{const bytes=fs.readFileSync(storagePath(key));const r=options?.range;return{body:r?bytes.subarray(r.offset,r.offset+r.length):bytes}}catch(error){if(error.code==='ENOENT')return null;throw error}},async delete(key){fs.rmSync(storagePath(key),{force:true})}};
const localMembers={admin:{id:'local-demo-admin',email:localEmail,name:'Local Administrator'},member:{id:'local-demo-member',email:'member@cliphavoc.test',name:'Local Demo'},member2:{id:'local-demo-member-2',email:'member2@cliphavoc.test',name:'Demo Member 2'},member3:{id:'local-demo-member-3',email:'member3@cliphavoc.test',name:'Demo Member 3'}};

const server=http.createServer(async(req,res)=>{try{
 const origin='http://'+(req.headers.host||'localhost:'+port),url=new URL(req.url,origin);
 // This simulation is only in the local development launcher, not the production Worker.
 if(url.pathname==='/signin-with-chatgpt'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end('<!doctype html><html lang=en><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Local studio sign-in</title><body style="font:16px system-ui;background:#27201c;color:#f6eee1;padding:40px;max-width:640px;margin:auto"><h1>Local ClipHavoc Studio</h1><p>Development-only accounts. These do not create real accounts or affect the published website.</p><form method=post action="/__dev/login"><label>Choose a demo account <select name=member style="padding:10px;margin:12px"><option value=admin>Demo administrator</option><option value=member>Demo member 1</option><option value=member2>Demo member 2</option><option value=member3>Demo member 3</option></select></label><button style="display:block;padding:12px 20px;background:#a65a4e;color:white;border:0;border-radius:5px">Enter local studio</button></form><p><a style="color:#e7bd9c" href="/">Back to website</a></p></body></html>');return}
 if(url.pathname==='/__dev/login'&&req.method==='POST'){if(req.headers.origin&&req.headers.origin!==origin){res.writeHead(403);res.end('Forbidden');return}let raw='';for await(const c of req){raw+=c.toString();if(raw.length>1024){res.writeHead(413);res.end();return}}const member=new URLSearchParams(raw).get('member');if(!Object.hasOwn(localMembers,member)){res.writeHead(400);res.end('Invalid demo account');return}res.writeHead(303,{'Set-Cookie':'cliphavoc_dev='+member+'; Path=/; HttpOnly; SameSite=Lax',Location:'/app'});res.end();return}
 if(url.pathname==='/signout-with-chatgpt'){res.writeHead(303,{'Set-Cookie':'cliphavoc_dev=; Path=/; Max-Age=0',Location:'/'});res.end();return}
 const headers=new Headers();for(const [key,val] of Object.entries(req.headers))if(val!==undefined&&!key.startsWith('oai-authenticated-'))headers.set(key,Array.isArray(val)?val.join(', '):val);
 const account=(req.headers.cookie||'').match(/(?:^|;\s*)cliphavoc_dev=(admin|member2|member3|member)(?:;|$)/)?.[1];if(account){const member=localMembers[account];headers.set('oai-authenticated-user-id',member.id);headers.set('oai-authenticated-user-email',member.email);headers.set('oai-authenticated-user-full-name',member.name)}
 const chunks=[];let bytes=0;for await(const c of req){bytes+=c.length;if(bytes>34*1024*1024){res.writeHead(413);res.end('File is too large');return}chunks.push(c)}
 const request=new Request(url,{method:req.method,headers,...(!['GET','HEAD'].includes(req.method)?{body:Buffer.concat(chunks)}:{})});
 const worker=(await import(pathToFileURL(path.join(root,'dist/server/index.js')).href+'?v='+fs.statSync(path.join(root,'dist/server/index.js')).mtimeMs)).default;
 const out=await worker.fetch(request,{DB,BUCKET,ADMIN_EMAIL:localEmail});res.writeHead(out.status,Object.fromEntries(out.headers));res.end(Buffer.from(await out.arrayBuffer()));
 }catch(e){console.error(e);res.writeHead(500);res.end('Local preview error')}
});server.listen(port,process.env.HOST||'127.0.0.1',()=>console.log('ClipHavoc development server at http://localhost:'+port));
