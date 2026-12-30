import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import worker, {verifyProductionIdToken, productionConfig, productionSession, productionCleanup} from '../dist/server/index.js';

const origin='https://studio.example.test';
const issuer='https://identity.example.test/';
const clientId='test-client';
const ownerSubject='auth0|trusted-owner';
const now=()=>Math.floor(Date.now()/1000);
const b64=value=>Buffer.from(value).toString('base64url');
const hash=async value=>b64(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)));
const keys=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
const jwk={...await crypto.subtle.exportKey('jwk',keys.publicKey),kid:'test-key',alg:'RS256',use:'sig'};
async function jwt(claims,header={alg:'RS256',kid:'test-key'},privateKey=keys.privateKey){
 const text=b64(JSON.stringify(header))+'.'+b64(JSON.stringify(claims));
 const sig=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',privateKey,new TextEncoder().encode(text));
 return text+'.'+b64(sig);
}
function claims(nonce,changes={}){
 return {iss:issuer,aud:clientId,sub:'auth0|member',name:'Verified user',email:'member@example.test',email_verified:true,
  nonce,amr:['pwd','mfa'],iat:now(),auth_time:now(),exp:now()+300,...changes};
}
function setup(t){
 const sql=new DatabaseSync(':memory:');
 sql.exec('PRAGMA foreign_keys=ON');
 for(const migration of readdirSync(new URL('../drizzle/',import.meta.url)).filter(n=>n.endsWith('.sql')).sort())sql.exec(readFileSync(new URL('../drizzle/'+migration,import.meta.url),'utf8'));
 t.after(()=>sql.close());
 function stmt(query,args=[]){
   return {bind(...params){return stmt(query,params)},async first(){return sql.prepare(query).get(...args)||null},async all(){return {results:sql.prepare(query).all(...args)}},async run(){return {meta:sql.prepare(query).run(...args)}},execute(){const s=sql.prepare(query);return s.columns().length?{results:s.all(...args)}:{meta:s.run(...args)}}};
 }
 const DB={prepare:query=>stmt(query),async batch(statements){sql.exec('BEGIN');try{const out=statements.map(s=>s.execute());sql.exec('COMMIT');return out;}catch(e){sql.exec('ROLLBACK');throw e;}}};
 const bucket=new Map();
 const BUCKET={async put(k,v){bucket.set(k,new Uint8Array(v));},async get(k){const body=bucket.get(k);return body?{body}:null;},async delete(k){bucket.delete(k);}};
 const allow={limit:async()=>({success:true})};
 const env={DB,BUCKET,APP_ORIGIN:origin,OIDC_ISSUER:issuer,OIDC_CLIENT_ID:clientId,OIDC_CLIENT_SECRET:'fake-test-only-secret-123',ADMIN_SUBJECT:ownerSubject,CLIP_LINK_ALLOWED_ORIGINS:'https://example.test',AUTH_LIMIT:allow,API_LIMIT:allow,WRITE_LIMIT:allow};
 const call=(path,opts={})=>{
   const {cookie,method='GET',headers={},body,originHeader=origin,environment=env}=opts;
   return worker.fetch(new Request(path.startsWith('https://')?path:origin+path,{method,headers:{'CF-Connecting-IP':'192.0.2.10',...(cookie?{Cookie:cookie}:{}),...(!['GET','HEAD'].includes(method)&&originHeader!==null?{Origin:originHeader}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{}),...headers},...(body!==undefined?{body:JSON.stringify(body)}:{})}),environment);
 };
 return {env,sql,call};
}
function cookieOf(response,name){return response.headers.getSetCookie().find(x=>x.startsWith(name+'='))?.split(';')[0];}
async function startFlow(call,signup=false){
 const res=await call(signup?'/signup':'/login');
 assert.equal(res.status,303);
 const url=new URL(res.headers.get('Location'));
 assert.equal(url.origin,new URL(issuer).origin);
 assert.equal(url.searchParams.get('redirect_uri'),origin+'/auth/callback');
 assert.equal(url.searchParams.get('response_type'),'code');
 assert.equal(url.searchParams.get('code_challenge_method'),'S256');
 assert.equal(url.searchParams.get('prompt'),'login');
 assert.equal(url.searchParams.get('max_age'),'0');
 const cookie=cookieOf(res,'__Host-cliphavoc-flow');
 assert.ok(cookie);assert.match(res.headers.getSetCookie()[0],/Secure; SameSite=Lax/);
 return {cookie,nonce:url.searchParams.get('nonce'),state:url.searchParams.get('state'),challenge:url.searchParams.get('code_challenge')};
}
async function completeFlow(t,call,flow,changes={},header){
 const original=globalThis.fetch;
 globalThis.fetch=async (url,opts)=>{
   if(url===issuer+'oauth/token'){
    assert.equal(opts.redirect,'error');
    assert.equal(opts.body.get('redirect_uri'),origin+'/auth/callback');
    assert.equal(await hash(opts.body.get('code_verifier')),flow.challenge);
    return Response.json({id_token:await jwt(claims(flow.nonce,changes),header)});
   }
   assert.equal(url,issuer+'.well-known/jwks.json');
   assert.equal(opts.redirect,'error');
   return Response.json({keys:[jwk]});
 };
 try{return await call('/auth/callback?code=fixture&state='+flow.state,{cookie:flow.cookie});}
 finally{globalThis.fetch=original;}
}
async function login(t,call,claimsChanges={}){
 const flow=await startFlow(call);
 const result=await completeFlow(t,call,flow,claimsChanges);
 assert.equal(result.status,303,await result.text());
 assert.equal(result.headers.get('location'),'/app');
 const cookie=cookieOf(result,'__Host-cliphavoc-session');
 assert.ok(cookie);assert.ok(result.headers.getSetCookie().some(x=>x.includes('HttpOnly; Secure; SameSite=Lax')));
 return cookie;
}

test('launch fails closed without Cloudflare bindings and configured secure authentication',async t=>{
 const {call,env}=setup(t);
 for(const config of ['APP_ORIGIN','OIDC_ISSUER','OIDC_CLIENT_SECRET','OIDC_CLIENT_ID','ADMIN_SUBJECT','AUTH_LIMIT','API_LIMIT','WRITE_LIMIT','DB','BUCKET']){
  assert.equal((await call('/',{environment:{...env,[config]:undefined}})).status,503,config);
 }
 assert.equal((await call('https://spoof.example.test/')).status,421);
 const result=await call('/');
 assert.equal(result.status,200);
 assert.match(result.headers.get('content-security-policy'),/script-src 'self';/);
 assert.match(result.headers.get('content-security-policy'),/frame-ancestors 'none'/);
 assert.equal(result.headers.get('x-frame-options'),'DENY');
 assert.match(result.headers.get('strict-transport-security'),/max-age=31536000/);
});

test('JWT validation refuses tampered signatures, unsafe algorithms and all invalid identity claims',async t=>{
 const {env}=setup(t),config=productionConfig(env),flow={nonce:'unique-nonce',created_at:now()};
 const fetcher=async()=>Response.json({keys:[jwk]});
 const base=claims(flow.nonce);
 const token=await jwt(base);
 assert.equal((await verifyProductionIdToken(token,config,flow,fetcher)).admin,false);
 const wrongKey=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
 await assert.rejects(verifyProductionIdToken(await jwt(base,{alg:'RS256',kid:'test-key'},wrongKey.privateKey),config,flow,fetcher));
 for(const header of [{alg:'none',kid:'test-key'},{alg:'HS256',kid:'test-key'},{alg:'RS256',kid:'wrong'},{alg:'RS256',kid:'test-key',jku:'https://untrusted.example.test/jwks'},{alg:'RS256',kid:'test-key',crit:['x']}])
   await assert.rejects(verifyProductionIdToken(await jwt(base,header),config,flow,fetcher));
 for(const change of [{iss:'https://other.example.test/'},{aud:'wrong'},{aud:[clientId,'other']},{azp:'other'},{nonce:'wrong'},{exp:now()-1},{iat:now()+1000},{iat:now()-10000},{nbf:now()+1000},{auth_time:now()-10000},{auth_time:undefined},{email_verified:false},{email_verified:'true'},{email:'invalid'},{amr:['pwd']},{amr:undefined},{sub:''}]){
   await assert.rejects(verifyProductionIdToken(await jwt({...base,...change}),config,flow,fetcher),JSON.stringify(change));
 }
 await assert.rejects(verifyProductionIdToken(token,config,flow,async()=>Response.json({keys:[jwk,jwk]})));
 await assert.rejects(verifyProductionIdToken(token,config,flow,async()=>new Response('x'.repeat(70000))));
});

test('browser-bound one-use login flow and secure cookies; wrong or replayed callbacks denied',async t=>{
 const {call,sql}=setup(t);
 const flow=await startFlow(call,true);
 assert.equal((await call('/auth/callback?code=fixture&state='+flow.state)).status,401);
 const wrong=await startFlow(call);
 assert.equal((await call('/auth/callback?code=fixture&state='+flow.state,{cookie:wrong.cookie})).status,401);
 assert.equal((await call('/auth/callback?code=fixture&state='+flow.state+'&state=extra',{cookie:flow.cookie})).status,401);
 const result=await completeFlow(t,call,flow);
 assert.equal(result.status,303);
 assert.equal((await call('/auth/callback?code=fixture&state='+flow.state,{cookie:flow.cookie})).status,401);
 const c=cookieOf(result,'__Host-cliphavoc-session');
 assert.ok(c);
 assert.notEqual(sql.prepare('SELECT token_hash FROM auth_sessions').get().token_hash,c.split('=')[1]);
 assert.equal((await call('/api/me',{cookie:c})).status,200);
 assert.equal((await call('/dashboard/admin',{cookie:c})).headers.get('location'),'/app');
 const expired=await startFlow(call);
 sql.prepare('UPDATE auth_login_flows SET expires_at=0').run();
 assert.equal((await call('/auth/callback?code=fixture&state='+expired.state,{cookie:expired.cookie})).status,401);
});

test('no header spoof, email-based admin escalation, forged cookies, anonymous API or role URL bypass',async t=>{
 const {call}=setup(t);
 const spoof={'oai-authenticated-user-id':'owner','oai-authenticated-user-email':'admin@example.test','oai-authenticated-user-full-name':'Admin','x-role':'admin'};
 for(const path of ['/app','/dashboard','/dashboard/admin','/portal.html']){
   const r=await call(path,{headers:spoof,cookie:'cliphavoc_dev=admin'});assert.equal(r.status,303);assert.equal(r.headers.get('location'),'/login');
 }
 for(const path of ['/api/dashboard','/api/users','/api/mediaslots/work-1','/api/mediaupload']){
   if(path==='/api/dashboard')assert.equal((await call(path,{headers:spoof,cookie:'__Host-cliphavoc-session='+'a'.repeat(43)})).status,401);
   else assert.equal((await call(path,{method:'POST',body:{},headers:spoof})).status,401);
 }
 const cookie=await login(t,call,{email:'admin@example.test',sub:'auth0|not-the-owner'});
 const me=await (await call('/api/me',{cookie,headers:spoof})).json();
 assert.equal(me.user.role,null);
 for(const role of ['admin','manager'])assert.equal((await call('/api/onboard',{cookie,method:'POST',body:{role}})).status,400);
 assert.equal((await call('/api/onboard',{cookie,method:'POST',body:{role:'client'}})).status,201);
 assert.equal((await call('/dashboard/admin',{cookie})).headers.get('location'),'/dashboard/client');
 assert.equal((await call('/api/users/any',{cookie,method:'PATCH',body:{role:'manager'}})).status,403);
 assert.equal((await call('/api/mediaupload',{cookie,method:'POST',body:{}})).status,403);
 assert.equal((await call('/api/funding/any',{cookie,method:'PATCH',body:{amount:1000}})).status,403);
});

test('role dashboards, same-origin write protection, session revocation, suspension and verified contact address',async t=>{
 const {call,sql,env}=setup(t);
 const client=await login(t,call,{sub:'auth0|client',email:'actual@example.test'});
 const owner=await login(t,call,{sub:ownerSubject,email:'owner@example.test'});
 const c=await (await call('/api/me',{cookie:client})).json();
 assert.equal((await call('/api/onboard',{cookie:client,method:'POST',originHeader:null,body:{role:'client'}})).status,403);
 assert.equal((await call('/api/onboard',{cookie:client,method:'POST',originHeader:'https://other.example.test',body:{role:'client'}})).status,403);
 assert.equal((await call('/api/onboard',{cookie:client,method:'POST',headers:{'Sec-Fetch-Site':'cross-site'},body:{role:'client'}})).status,403);
 assert.equal((await call('/api/onboard',{cookie:client,method:'POST',body:{role:'client'}})).status,201);
 assert.equal((await call('/dashboard/client',{cookie:client})).status,200);
 assert.equal((await call('/dashboard/admin',{cookie:owner})).status,200);
 assert.equal((await call('/api/contact',{method:'POST',body:{name:'Test',email:'other@example.test',message:'Test'}})).status,401);
 assert.equal((await call('/api/contact',{cookie:client,method:'POST',body:{name:'Test',email:'other@example.test',message:'Test'}})).status,201);
 const adminDash=await (await call('/api/dashboard',{cookie:owner})).json();
 assert.equal(adminDash.inquiries[0].email,'actual@example.test');
 const clientDash=await (await call('/api/dashboard',{cookie:client})).json();
 assert.deepEqual(clientDash.inquiries,[]);assert.deepEqual(clientDash.users,[]);
 assert.equal((await call('/api/users/'+encodeURIComponent(c.user.id),{cookie:owner,method:'PATCH',body:{suspended:true}})).status,200);
 assert.equal((await call('/api/dashboard',{cookie:client})).status,401);
 assert.equal(sql.prepare('SELECT count(*) AS n FROM auth_sessions WHERE user_id=?').get(c.user.id).n,0);
 const blocked=await startFlow(call);assert.equal((await completeFlow(t,call,blocked,{sub:'auth0|client',email:'actual@example.test'})).status,403);
 assert.equal((await call('/api/users/'+encodeURIComponent(c.user.id),{cookie:owner,method:'PATCH',body:{suspended:false}})).status,200);
 assert.equal((await call('/api/dashboard',{cookie:client})).status,401);
 const renewed=await login(t,call,{sub:'auth0|client',email:'actual@example.test'});
 assert.equal((await call('/api/dashboard',{cookie:renewed})).status,200);
 assert.equal((await call('/logout',{cookie:renewed,method:'GET'})).status,405);
 assert.equal((await call('/logout',{cookie:renewed,method:'POST',originHeader:'https://other.example.test'})).status,403);
 assert.equal((await call('/logout',{cookie:renewed,method:'POST'})).status,303);
 assert.equal((await call('/api/dashboard',{cookie:renewed})).status,401);
 // Fresh owner session cannot be used after the configured owner subject changes.
 assert.equal((await call('/api/dashboard',{cookie:owner,environment:{...env,ADMIN_SUBJECT:'auth0|new-owner'}})).status,401);
});

test('per-IP and per-user limits, expiry, idle timeout, duplicate cookies and alias rejection',async t=>{
 const {call,sql,env}=setup(t);
 const deny={limit:async()=>({success:false})};
 assert.equal((await call('/login',{environment:{...env,AUTH_LIMIT:deny}})).status,429);
 assert.equal((await call('/api/plans',{environment:{...env,API_LIMIT:deny}})).status,429);
 const cookie=await login(t,call);
 assert.equal((await call('/api/onboard',{cookie,method:'POST',body:{role:'client'},environment:{...env,WRITE_LIMIT:deny}})).status,429);
 assert.equal((await call('/api/dashboard',{cookie:cookie+'; '+cookie})).status,401);
 sql.prepare('UPDATE auth_sessions SET last_seen=?').run(now()-1900);
 assert.equal((await (await call('/api/me',{cookie})).json()).user,null);
 await productionCleanup(env,now());
 assert.equal(sql.prepare('SELECT count(*) AS n FROM auth_sessions').get().n,0);
 const admin=await login(t,call,{sub:ownerSubject});
 sql.prepare('UPDATE auth_sessions SET expires_at=?').run(now()-1);
 assert.equal((await call('/api/dashboard',{cookie:admin})).status,401);
});

test('production cannot bypass deposit safeguards with a legacy non-USD campaign',async t=>{
 const {call}=setup(t);
 const cookie=await login(t,call,{sub:ownerSubject});
 const campaign={title:'Test',brief:'Private campaign details',sourceUrl:'https://example.test/private',platform:'youtube',budget:'250',rate:'10',currency:'NPR'};
 assert.equal((await call('/api/campaigns',{cookie,method:'POST',body:campaign})).status,400);
 assert.equal((await call('/api/campaigns',{cookie,method:'POST',body:{...campaign,currency:'USD',platforms:['youtube']}})).status,201);
});

test('private briefs and source links are restricted; unapproved hosts, inactive members and duplicate receipts are rejected',async t=>{
 const {call,sql}=setup(t);
 const owner=await login(t,call,{sub:ownerSubject,email:'owner@example.test'});
 const client=await login(t,call,{sub:'auth0|client',email:'client@example.test'});
 const clipper=await login(t,call,{sub:'auth0|clipper',email:'clipper@example.test'});
 const other=await login(t,call,{sub:'auth0|other',email:'other@example.test'});
 const onboard=async(cookie,role)=>(await call('/api/onboard',{cookie,method:'POST',body:{role}})).json();
 const member=(await onboard(clipper,'clipper')).user;
 const otherMember=(await onboard(other,'client')).user;
 const customer=(await onboard(client,'client')).user;
 const patchUser=(id,body)=>call('/api/users/'+encodeURIComponent(id),{cookie:owner,method:'PATCH',body});
 assert.equal((await patchUser(member.id,{verified:true})).status,200);
 // Role updates revoke the existing browser session: authenticate again.
 const verified=await login(t,call,{sub:'auth0|clipper',email:'clipper@example.test'});
 const campaign={title:'Private client campaign',brief:'Confidential campaign brief',sourceUrl:'https://example.test/private',platform:'youtube',platforms:['youtube'],budget:'250',rate:'10',currency:'USD',clientId:customer.id};
 assert.equal((await call('/api/campaigns',{cookie:owner,method:'POST',body:{...campaign,sourceUrl:'https://unsafe.example.test/footage'}})).status,400);
 const makeCampaign=async body=>{
   const r=await call('/api/campaigns',{cookie:owner,method:'POST',body});assert.equal(r.status,201,await r.clone().text());return (await r.json()).id;
 };
 const first=await makeCampaign(campaign);
 const second=await makeCampaign({...campaign,title:'Second campaign',clientId:otherMember.id});
 const adminApply=await call('/api/applications',{cookie:owner,method:'POST',body:{campaignId:first}});assert.equal(adminApply.status,403);
 let view=await (await call('/api/dashboard',{cookie:verified})).json();
 assert.equal(view.campaigns.find(c=>c.id===first).sourceUrl,'');
 assert.equal(view.campaigns.find(c=>c.id===first).brief,'');
 assert.equal((await (await call('/api/dashboard',{cookie:client})).json()).campaigns.length,1);
 assert.equal((await (await call('/api/dashboard',{cookie:client})).json()).campaigns[0].id,first);
 assert.equal((await (await call('/api/dashboard',{cookie:other})).json()).campaigns[0].id,second);
 const fund=(campaignId,reference)=>call('/api/funding/'+campaignId,{cookie:owner,method:'PATCH',body:{amount:'125',reference}});
 assert.equal((await fund(first,'receipt-1')).status,200);
 assert.equal((await fund(second,'RECEIPT-1')).status,409);
 assert.equal(sql.prepare('SELECT count(*) AS n FROM campaign_funding').get().n,1);
 const application=await (await call('/api/applications',{cookie:verified,method:'POST',body:{campaignId:first}})).json();
 assert.equal((await patchUser(member.id,{suspended:true})).status,200);
 assert.equal((await call('/api/applications/'+application.id,{cookie:owner,method:'PATCH',body:{status:'accepted'}})).status,409);
 assert.equal((await patchUser(member.id,{suspended:false})).status,200);
 const back=await login(t,call,{sub:'auth0|clipper',email:'clipper@example.test'});
 assert.equal((await call('/api/applications/'+application.id,{cookie:owner,method:'PATCH',body:{status:'accepted'}})).status,200);
 view=await (await call('/api/dashboard',{cookie:back})).json();
 assert.equal(view.campaigns.find(c=>c.id===first).sourceUrl,'https://example.test/private');
 assert.equal(view.campaigns.find(c=>c.id===first).brief,'Confidential campaign brief');
 assert.equal((await call('/api/campaigns/'+first,{cookie:owner,method:'PATCH',body:{status:'closed'}})).status,200);
 view=await (await call('/api/dashboard',{cookie:back})).json();
 assert.equal(view.campaigns.find(c=>c.id===first).sourceUrl,'');
});

test('external media is denied by default; configured media hosts, uploads and request-size limits enforced',async t=>{
 const {call,env}=setup(t);
 const owner=await login(t,call,{sub:ownerSubject});
 const mediaRequest=(path,body,environment=env)=>call(path,{cookie:owner,method:'PATCH',body,environment});
 assert.equal((await mediaRequest('/api/mediaslots/work-1',{imageUrl:'https://thirdparty.example.test/thumb.webp'})).status,400);
 const approvedEnv={...env,MEDIA_ALLOWED_ORIGINS:'https://thirdparty.example.test'};
 assert.equal((await mediaRequest('/api/mediaslots/work-1',{imageUrl:'https://thirdparty.example.test/thumb.webp'},approvedEnv)).status,200);
 assert.match((await call('/',{environment:approvedEnv})).headers.get('content-security-policy'),/img-src[^;]*https:\/\/thirdparty\.example\.test/);
 assert.equal((await call('/',{environment:{...env,MEDIA_ALLOWED_ORIGINS:"https://example.test; script-src *"}})).status,503);
 assert.equal((await call('/api/content',{cookie:owner,method:'POST',body:{type:'blog',title:'Test',body:'Test',image:'https://untrusted.example.test/a.png'}})).status,400);
 assert.equal((await call('/api/contact',{cookie:owner,method:'POST',headers:{'Content-Length':'9999999'},body:{}})).status,413);
 assert.equal((await call('/api/dashboard',{cookie:owner,method:'OPTIONS'})).status,405);
 const png=new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/f9sAAAAASUVORK5CYII=','base64'));
 const malformed=new Uint8Array(png);new DataView(malformed.buffer).setUint32(16,90000);
 const upload=async(bytes,mime)=>worker.fetch(new Request(origin+'/api/mediaupload',{method:'POST',headers:{Cookie:owner,Origin:origin,'Content-Type':mime},body:bytes}),env);
 assert.equal((await upload(malformed,'image/png')).status,400);
 assert.equal((await upload(new TextEncoder().encode('<svg><script>alert(1)</script></svg>'),'image/png')).status,400);
 const jpeg=readFileSync(new URL('../src/assets/cliphavoc-logo.jpg',import.meta.url));
 const webp=readFileSync(new URL('../src/assets/warm-portraits.webp',import.meta.url));
 for(const [bytes,mime] of [[png,'image/png'],[jpeg,'image/jpeg'],[webp,'image/webp']]){
   const result=await upload(bytes,mime);
   assert.equal(result.status,201,await result.clone().text());
   const {url}=await result.json();
   assert.equal((await call(url)).status,404);
   assert.equal((await call(url,{cookie:owner})).headers.get('x-content-type-options'),'nosniff');
 }
});

test('passive session checks do not extend inactivity deadlines',async t=>{
 const {call,sql}=setup(t);
 const owner=await login(t,call,{sub:ownerSubject});
 const old=now()-120;
 sql.prepare('UPDATE auth_sessions SET last_seen=?').run(old);
 assert.equal((await (await call('/api/me',{cookie:owner})).json()).user.role,'admin');
 assert.equal(sql.prepare('SELECT last_seen FROM auth_sessions').get().last_seen,old);
 assert.equal((await call('/api/dashboard',{cookie:owner})).status,200);
 assert.ok(sql.prepare('SELECT last_seen FROM auth_sessions').get().last_seen>old);
});
