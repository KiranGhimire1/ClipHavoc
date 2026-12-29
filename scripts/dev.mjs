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
const server=http.createServer(async(req,res)=>{try{
 const origin='http://'+(req.headers.host||'localhost:'+port),url=new URL(req.url,origin);
 // This simulation is only in the local development launcher, not the production Worker.
 if(url.pathname==='/signin-with-chatgpt'){res.writeHead(303,{'Set-Cookie':'cliphavoc_dev=member; Path=/; HttpOnly; SameSite=Lax',Location:'/app'});res.end();return}
 if(url.pathname==='/signout-with-chatgpt'){res.writeHead(303,{'Set-Cookie':'cliphavoc_dev=; Path=/; Max-Age=0',Location:'/'});res.end();return}
 const headers=new Headers();for(const [key,val] of Object.entries(req.headers))if(val!==undefined&&!key.startsWith('oai-authenticated-'))headers.set(key,Array.isArray(val)?val.join(', '):val);
 if((req.headers.cookie||'').includes('cliphavoc_dev=member')){headers.set('oai-authenticated-user-id','local-demo-member');headers.set('oai-authenticated-user-email','member@cliphavoc.test');headers.set('oai-authenticated-user-full-name','Local Demo')}
 const chunks=[];for await(const c of req)chunks.push(c);
 const request=new Request(url,{method:req.method,headers,...(!['GET','HEAD'].includes(req.method)?{body:Buffer.concat(chunks)}:{})});
 const worker=(await import(pathToFileURL(path.join(root,'dist/server/index.js')).href+'?v='+fs.statSync(path.join(root,'dist/server/index.js')).mtimeMs)).default;
 const out=await worker.fetch(request,{DB,ADMIN_EMAIL:localEmail});res.writeHead(out.status,Object.fromEntries(out.headers));res.end(Buffer.from(await out.arrayBuffer()));
 }catch(e){console.error(e);res.writeHead(500);res.end('Local preview error')}
});server.listen(port,'0.0.0.0',()=>console.log('ClipHavoc development server at http://localhost:'+port));
