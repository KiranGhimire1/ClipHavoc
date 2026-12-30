import http from 'node:http';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import { initLocalAuth, createMember, authenticate, startSession, sessionUser, endSession, userRole } from './local-auth.mjs';
const root=path.resolve(import.meta.dirname,'..'); const dbDir=path.join(root,'.local');fs.mkdirSync(dbDir,{recursive:true});
const db=new DatabaseSync(path.join(dbDir,'dev.sqlite'));db.exec('PRAGMA foreign_keys=ON; CREATE TABLE IF NOT EXISTS _migrations(name TEXT PRIMARY KEY);');
for(const name of fs.readdirSync(path.join(root,'drizzle')).sort().filter(n=>n.endsWith('.sql'))){if(!db.prepare('SELECT name FROM _migrations WHERE name=?').get(name)){db.exec('BEGIN');try{db.exec(fs.readFileSync(path.join(root,'drizzle',name),'utf8'));db.prepare('INSERT INTO _migrations(name) VALUES(?)').run(name);db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}}}
const DB={prepare(sql){return stmt(sql,[])},async batch(statements){db.exec('BEGIN');try{const out=[];for(const s of statements)out.push(await s.execute());db.exec('COMMIT');return out}catch(e){db.exec('ROLLBACK');throw e}}};
function stmt(sql,params){return{async execute(){return db.prepare(sql).columns().length?this.all():this.run()},bind(...v){return stmt(sql,v)},async first(col){let r=db.prepare(sql).get(...params)||null;return col&&r?r[col]:r},async all(){return {success:true,results:db.prepare(sql).all(...params)}},async run(){const r=db.prepare(sql).run(...params);return{success:true,meta:{changes:r.changes,last_row_id:r.lastInsertRowid}}}}}
initLocalAuth(db);
const port=Number(process.env.PORT||3000);
const storage=path.join(dbDir,'storage');fs.mkdirSync(storage,{recursive:true});
function storagePath(key){if(!/^slot-media\/[a-z0-9-]{36}\.(jpg|png|webp|mp4|webm)$/.test(key))throw Error('Invalid local object key');return path.join(storage,key.split('/').at(-1))}
const BUCKET={async put(key,bytes){fs.writeFileSync(storagePath(key),bytes)},async get(key,options){try{const bytes=fs.readFileSync(storagePath(key));const r=options?.range;return{body:r?bytes.subarray(r.offset,r.offset+r.length):bytes}}catch(error){if(error.code==='ENOENT')return null;throw error}},async delete(key){fs.rmSync(storagePath(key),{force:true})}};
// This launcher is for loopback development only, not for Internet deployment.
const host=process.env.HOST||'127.0.0.1';
if(!['127.0.0.1','localhost','::1'].includes(host))throw Error('Local authentication must run on a loopback address.');
const redirect=(res,location,cookie)=>{res.writeHead(303,{Location:location,'Cache-Control':'no-store',...(cookie?{'Set-Cookie':cookie}:{})});res.end()};
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const dashboard=user=>'/dashboard/'+(userRole(db,user)||'client');
const adminEmail=()=>db.prepare("SELECT email FROM local_auth_users WHERE kind='admin'").get()?.email||'';
const attempts=new Map();
function limited(key){
  const now=Date.now(), old=attempts.get(key);
  if(!old||old.until<now){attempts.set(key,{count:1,until:now+15*60*1000});return false;}
  return ++old.count>25;
}
function authPage(res,mode,role='',error='',values={},status=200){
 const signup=mode==='signup';
 const options=['client','clipper'].map(r=>`<label class="auth-role"><input name="role" type="radio" value="${r}" ${role===r?'checked':''} required><span><strong>${r==='client'?'Client':'Clipper'}</strong><small>${r==='client'?'Manage campaigns and reports.':'Find work, submit clips and earn.'}</small></span></label>`).join('');
 res.writeHead(status,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"});
 res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${signup?'Create account':'Log in'} | ClipHavoc</title><link rel="icon" href="/media/cliphavoc-logo.jpg"><link rel="stylesheet" href="/portal.css"><body><header class="top"><a class="logo" href="/" aria-label="ClipHavoc home"><img src="/media/cliphavoc-logo.jpg" alt="ClipHavoc"></a><a class="link" href="/">Back to website</a></header><main class="auth local-auth"><div class="auth-image" aria-hidden="true"></div><div class="auth-copy"><p class="eyebrow">THE CLIPHAVOC STUDIO</p><h1>${signup?'CREATE YOUR<br>ACCOUNT.':'WELCOME<br>BACK.'}</h1><p>${signup?'Choose your role and create your personal studio.':'Sign in to your admin, client or clipper dashboard. Your account determines your access.'}</p><form class="local-auth-form" method="post" action="/${mode}">${signup?`<label>Display name<input name="name" maxlength="80" required autocomplete="name" value="${esc(values.name)}"></label>`:''}<label>Email address<input type="email" name="email" maxlength="254" required autocomplete="email" value="${esc(values.email)}"></label><label>Password<input type="password" name="password" ${signup?'minlength="12"':''} maxlength="128" required autocomplete="${signup?'new-password':'current-password'}"></label>${signup?`<fieldset class="auth-roles"><legend>I'm joining as</legend>${options}</fieldset><p class="note">Use at least 12 characters for your password. Administrator accounts are created privately.</p>`:''}${error?`<p role="alert" class="auth-error">${esc(error)}</p>`:''}<button class="btn primary" type="submit">${signup?'Create account':'Log in'}</button></form><p class="auth-switch">${signup?'Already have an account? <a href="/login">Log in</a>':'New to ClipHavoc? <a href="/signup">Create an account</a>'}</p></div></main></body></html>`);
}
async function readForm(req){
 let raw='';for await(const chunk of req){raw+=chunk.toString();if(raw.length>8192)throw Error('Form is too large.');}
 return Object.fromEntries(new URLSearchParams(raw));
}
const server=http.createServer(async(req,res)=>{try{
 const origin='http://'+(req.headers.host||'localhost:'+port),url=new URL(req.url,origin);
 if(!['localhost','127.0.0.1','[::1]'].includes(url.hostname)){res.writeHead(400);res.end('Use localhost.');return;}
 const pathname=url.pathname;
 const user=sessionUser(db,req.headers.cookie);
 if(['/login','/signup','/logout','/signin-with-chatgpt','/signout-with-chatgpt'].includes(pathname)){
   if(req.method==='POST'&&((req.headers.origin&&req.headers.origin!==origin)||req.headers['sec-fetch-site']==='cross-site')){res.writeHead(403);res.end('Forbidden');return;}
   if(pathname==='/signin-with-chatgpt'&&req.method==='GET'){redirect(res,user?dashboard(user):'/login');return;}
   if(pathname==='/signout-with-chatgpt'&&req.method==='GET'){redirect(res,'/login',endSession(db,req.headers.cookie));return;}
   if(pathname==='/logout'&&req.method==='POST'){redirect(res,'/login',endSession(db,req.headers.cookie));return;}
   if(pathname==='/login'||pathname==='/signup'){
     const mode=pathname.slice(1);
     if(user){redirect(res,dashboard(user));return;}
     if(req.method==='GET'){authPage(res,mode,url.searchParams.get('role')||'client');return;}
     if(req.method==='POST'){
       if(limited(req.socket.remoteAddress+':'+mode)){authPage(res,mode,'client','Too many attempts. Please try again in 15 minutes.',{},429);return;}
       let data={};
       try{
         data=await readForm(req);
         const account=mode==='signup'?await createMember(db,data,adminEmail()||process.env.ADMIN_EMAIL||''):await authenticate(db,data.email,data.password);
         if(!account){authPage(res,mode,'client','Email or password is incorrect.',data,401);return;}
         redirect(res,dashboard(account),startSession(db,account.id));return;
       }catch(error){authPage(res,mode,['client','clipper'].includes(data.role)?data.role:'client',error.message,data,400);return;}
     }
   }
   res.writeHead(405);res.end('Method not allowed');return;
 }
 // Explicit local adapter identity; incoming request identity headers are ignored.
 const headers=new Headers();for(const [key,val] of Object.entries(req.headers))if(val!==undefined&&!key.startsWith('oai-authenticated-'))headers.set(key,Array.isArray(val)?val.join(', '):val);
 const identity=user?{id:user.id,email:user.email,name:user.name,admin:user.kind==='admin'}:null;
 const chunks=[];let bytes=0;for await(const c of req){bytes+=c.length;if(bytes>34*1024*1024){res.writeHead(413);res.end('File is too large');return}chunks.push(c)}
 const request=new Request(url,{method:req.method,headers,...(!['GET','HEAD'].includes(req.method)?{body:Buffer.concat(chunks)}:{})});
 const worker=(await import(pathToFileURL(path.join(root,'dist/server/index.js')).href+'?v='+fs.statSync(path.join(root,'dist/server/index.js')).mtimeMs));
 const out=await worker.localFetch(request,{DB,BUCKET},identity);res.writeHead(out.status,Object.fromEntries(out.headers));res.end(Buffer.from(await out.arrayBuffer()));
 }catch(e){console.error(e);res.writeHead(500);res.end('Local preview error')}
});server.listen(port,host,()=>console.log('ClipHavoc development server at http://localhost:'+port));
