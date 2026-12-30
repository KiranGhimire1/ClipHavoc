// Production authentication: Auth0 Universal Login (OIDC Authorization Code + PKCE).
// No browser-supplied identity headers, role names, access tokens, or passwords are trusted.
// Only verified ID tokens exchanged server-to-server can create an app session.
const authEncoder = new TextEncoder();
const authDecoder = new TextDecoder('utf-8',{fatal:true});
const authSessionCookie = '__Host-cliphavoc-session';
const authFlowCookie = '__Host-cliphavoc-flow';
const authFlowSeconds = 600;
const authTime = () => Math.floor(Date.now()/1000);
const authError = (message='Authentication failed.') => new Error(message);
function authB64(bytes) {return btoa(String.fromCharCode(...bytes)).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');}
function authUnb64(s) {
  if(typeof s!=='string'||!s.length||!/^[A-Za-z0-9_-]+$/.test(s)||s.length%4===1)throw authError();
  const result=Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-s.length%4)%4)),c=>c.charCodeAt(0));
  if(authB64(result)!==s)throw authError();
  return result;
}
function authRandom(){return authB64(crypto.getRandomValues(new Uint8Array(32)));}
async function authHash(s){return authB64(new Uint8Array(await crypto.subtle.digest('SHA-256',authEncoder.encode(s))));}
function authCookieValue(request,name) {
  // Reject duplicate cookies instead of guessing which credential to trust.
  const values=(request.headers.get('cookie')||'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(name+'='));
  if(values.length!==1)return '';
  const value=values[0].slice(name.length+1);
  return /^[A-Za-z0-9_-]{43}$/.test(value)?value:'';
}
function authCookie(name,value,maxAge){return name+'='+value+'; Path=/; Max-Age='+maxAge+'; HttpOnly; Secure; SameSite=Lax';}
function authHttpsOrigin(raw,issuer=false){
  if(typeof raw!=='string')throw authError();
  const u=new URL(raw);
  if(u.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash||u.pathname!=='/')throw authError();
  if(raw!==(issuer?u.origin+'/':u.origin))throw authError();
  return raw;
}
export function productionMediaOrigins(env){
  const raw=env.MEDIA_ALLOWED_ORIGINS||'';
  if(typeof raw!=='string'||raw.length>2048)throw authError();
  const origins=raw.split(',').map(value=>value.trim()).filter(Boolean);
  if(origins.length>10)throw authError();
  return [...new Set(origins.map(value=>authHttpsOrigin(value)))];
}
export function productionClipLinkOrigins(env){
  // Direct source/submission links are distinct from media embed origins.
  const defaults='https://drive.google.com,https://docs.google.com,https://www.youtube.com,https://youtu.be,https://www.tiktok.com,https://www.instagram.com,https://www.dropbox.com,https://www.facebook.com,https://vimeo.com';
  const raw=env.CLIP_LINK_ALLOWED_ORIGINS||defaults;
  if(typeof raw!=='string'||raw.length>4096)throw authError();
  const origins=raw.split(',').map(x=>x.trim()).filter(Boolean);
  if(!origins.length||origins.length>25)throw authError();
  return [...new Set(origins.map(x=>authHttpsOrigin(x)))];
}
export function productionConfig(env){
  const origin=authHttpsOrigin(env.APP_ORIGIN), issuer=authHttpsOrigin(env.OIDC_ISSUER,true);
  if(!env.DB||!env.BUCKET||!env.AUTH_LIMIT?.limit||!env.API_LIMIT?.limit||!env.WRITE_LIMIT?.limit||
    typeof env.OIDC_CLIENT_ID!=='string'||!env.OIDC_CLIENT_ID.length||
    typeof env.OIDC_CLIENT_SECRET!=='string'||env.OIDC_CLIENT_SECRET.length<16||
    typeof env.ADMIN_SUBJECT!=='string'||!env.ADMIN_SUBJECT.trim()||env.ADMIN_SUBJECT.length>255)throw authError('Production configuration incomplete.');
  return {origin,issuer,clientId:env.OIDC_CLIENT_ID,clientSecret:env.OIDC_CLIENT_SECRET,adminSubject:env.ADMIN_SUBJECT,mediaOrigins:productionMediaOrigins(env),clipLinkOrigins:productionClipLinkOrigins(env)};
}
async function authJson(response,limit=65536){
  if(!response.ok||!response.body)throw authError();
  let size=0,text='';const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
  for(;;){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){await reader.cancel();throw authError();}text+=decoder.decode(value,{stream:true});}
  return JSON.parse(text+decoder.decode());
}
function authParseObject(s){
  const v=JSON.parse(authDecoder.decode(authUnb64(s)));
  if(!v||typeof v!=='object'||Array.isArray(v))throw authError();return v;
}
function authInt(x){return Number.isSafeInteger(x)&&x>=0;}
export async function verifyProductionIdToken(token, config, flow, fetcher=fetch, now=authTime()){
  if(typeof token!=='string'||token.length>16384)throw authError();
  const pieces=token.split('.');if(pieces.length!==3)throw authError();
  const header=authParseObject(pieces[0]), claims=authParseObject(pieces[1]);
  // Pin the signing algorithm and configured issuer; never obtain a key from a token-supplied URL.
  if(header.alg!=='RS256'||typeof header.kid!=='string'||!header.kid||header.kid.length>256||
     'crit' in header||'jku' in header||'jwk' in header||'x5u' in header||'b64' in header)throw authError();
  const jwks=await authJson(await fetcher(config.issuer+'.well-known/jwks.json',{redirect:'error',headers:{Accept:'application/json'},signal:AbortSignal.timeout(8000)}));
  if(!Array.isArray(jwks.keys)||jwks.keys.length>20)throw authError();
  const keys=jwks.keys.filter(k=>k?.kid===header.kid);
  if(keys.length!==1)throw authError();
  const key=keys[0];
  if(key.kty!=='RSA'||(key.use&&key.use!=='sig')||(key.alg&&key.alg!=='RS256')||
    authUnb64(key.n).length<256||authUnb64(key.n).length>1024)throw authError();
  const rsa=await crypto.subtle.importKey('jwk',{kty:'RSA',n:key.n,e:key.e,alg:'RS256',ext:true},{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
  if(!await crypto.subtle.verify('RSASSA-PKCS1-v1_5',rsa,authUnb64(pieces[2]),authEncoder.encode(pieces[0]+'.'+pieces[1])))throw authError();
  const aud=Array.isArray(claims.aud)?claims.aud:[claims.aud];
  if(claims.iss!==config.issuer||aud.length!==1||aud[0]!==config.clientId||
    (claims.azp!==undefined&&claims.azp!==config.clientId)||
    typeof claims.sub!=='string'||!claims.sub.trim()||claims.sub.length>255||
    claims.nonce!==flow.nonce||
    !authInt(claims.exp)||claims.exp<=now||!authInt(claims.iat)||claims.iat>now+60||claims.iat<flow.created_at-60||
    (claims.nbf!==undefined&&(!authInt(claims.nbf)||claims.nbf>now+60))||
    !authInt(claims.auth_time)||claims.auth_time>now+60||claims.auth_time<flow.created_at-60)throw authError();
  if(claims.email_verified!==true||typeof claims.email!=='string'||claims.email.length>254||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(claims.email)||/[\u0000-\u001f\u007f]/.test(claims.email))throw authError('Verified email required.');
  // Fail closed: the provider must attest freshly completed multi-factor authentication.
  if(!Array.isArray(claims.amr)||!claims.amr.includes('mfa'))throw authError('Multi-factor authentication required.');
  const name=typeof claims.name==='string'?claims.name.replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,80):'';
  return {id:'oidc:'+await authHash(config.issuer+'\n'+claims.sub),subject:claims.sub,email:claims.email.toLowerCase(),name:name||'Studio member',admin:claims.sub===config.adminSubject};
}
export async function productionSession(request,env,config,now=authTime()){
  const token=authCookieValue(request,authSessionCookie);
  if(!token)return null;
  const hash=await authHash(token);
  const row=await env.DB.prepare(`SELECT s.* FROM auth_sessions s LEFT JOIN profiles p ON p.id=s.user_id
    WHERE s.token_hash=? AND s.issuer=? AND s.client_id=? AND s.expires_at>? AND COALESCE(p.suspended,0)=0`)
    .bind(hash,config.issuer,config.clientId,now).first();
  if(!row)return null;
  const admin=row.subject===config.adminSubject;
  const idle=admin?900:1800;
  if(+admin!==row.owner_at_login||row.last_seen<=now-idle)return null;
  // Refresh idle timeout sparingly, without extending the absolute expiry.
  const path=new URL(request.url).pathname;
  const activity=path.startsWith('/dashboard/')||path==='/app'||(path.startsWith('/api/')&&!['/api/me','/api/content','/api/plans','/api/mediaslots'].includes(path));
  if(activity&&row.last_seen<=now-60)await env.DB.prepare('UPDATE auth_sessions SET last_seen=? WHERE token_hash=? AND expires_at>?').bind(now,hash,now).run();
  return {id:row.user_id,email:row.email,name:row.name,admin,sessionHash:hash};
}
function authRedirect(location,cookies=[]){
  const headers=new Headers({Location:location,'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'});
  for(const cookie of cookies)headers.append('Set-Cookie',cookie);
  return new Response(null,{status:303,headers});
}
function authFailure(status=401,message='Sign-in could not be completed. Please verify your email, complete multi-factor authentication, and try again.'){
  // All displayed content is a fixed server-authored string; provider errors and tokens are never rendered or logged.
  return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><title>ClipHavoc sign-in</title><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/portal.css"><main class="auth-copy"><h1>Sign-in unavailable</h1><p>'+message+'</p><a class="btn primary" href="/login">Try again</a><a class="link" href="/">Back to website</a></main></html>',{status,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store','Set-Cookie':authCookie(authFlowCookie,'',0)}});
}
async function startProductionLogin(request,env,config,signup,now){
 const state=authRandom(),browser=authRandom(),verifier=authRandom(),nonce=authRandom();
 await env.DB.prepare('INSERT INTO auth_login_flows VALUES(?,?,?,?,?,?)').bind(await authHash(state),await authHash(browser),verifier,nonce,now,now+authFlowSeconds).run();
 const authorize=new URL('authorize',config.issuer);
 authorize.search=new URLSearchParams({client_id:config.clientId,response_type:'code',redirect_uri:config.origin+'/auth/callback',scope:'openid profile email',state,nonce,code_challenge:await authHash(verifier),code_challenge_method:'S256',prompt:'login',max_age:'0',...(signup?{screen_hint:'signup'}:{})});
 return authRedirect(authorize.href,[authCookie(authFlowCookie,browser,authFlowSeconds)]);
}
async function finishProductionLogin(request,env,config,now,fetcher){
 const u=new URL(request.url),state=u.searchParams.get('state'),code=u.searchParams.get('code'),browser=authCookieValue(request,authFlowCookie);
 if(u.searchParams.getAll('state').length!==1||u.searchParams.getAll('code').length!==1||u.searchParams.has('error')||
   !state||!/^[A-Za-z0-9_-]{43}$/.test(state)||!browser||!code||code.length>4096)return authFailure();
 // One atomic consume prevents replays and binds the authorization response to the initiating browser.
 const flow=await env.DB.prepare('DELETE FROM auth_login_flows WHERE state_hash=? AND browser_hash=? AND expires_at>? RETURNING verifier,nonce,created_at')
   .bind(await authHash(state),await authHash(browser),now).first();
 if(!flow)return authFailure();
 try {
  const tokens=await authJson(await fetcher(config.issuer+'oauth/token',{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),headers:{'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'},body:new URLSearchParams({grant_type:'authorization_code',client_id:config.clientId,client_secret:config.clientSecret,code_verifier:flow.verifier,code,redirect_uri:config.origin+'/auth/callback'})}));
  const identity=await verifyProductionIdToken(tokens.id_token,config,flow,fetcher,authTime());
  const blocked=await env.DB.prepare('SELECT suspended FROM profiles WHERE id=?').bind(identity.id).first();
  if(blocked?.suspended) return authFailure(403,'This account is unavailable. Contact ClipHavoc support.');
  const old=authCookieValue(request,authSessionCookie);
  const token=authRandom(), hash=await authHash(token);
  const lifetime=identity.admin?1800:28800;
  const writes=[];
  if(old)writes.push(env.DB.prepare('DELETE FROM auth_sessions WHERE token_hash=?').bind(await authHash(old)));
  writes.push(env.DB.prepare('INSERT INTO auth_sessions VALUES(?,?,?,?,?,?,?,?,?,?,?)').bind(hash,identity.id,config.issuer,config.clientId,identity.subject,identity.email,identity.name,+identity.admin,now,now,now+lifetime));
  await env.DB.batch(writes);
  return authRedirect('/app',[authCookie(authFlowCookie,'',0),authCookie(authSessionCookie,token,lifetime)]);
 } catch { console.warn('security:oidc_callback_rejected');return authFailure(); }
}
export async function productionAuth(request,env,config,identity,fetcher=fetch,now=authTime()){
  const path=new URL(request.url).pathname;
  if(['/login','/signup','/signin-with-chatgpt'].includes(path)){
    if(request.method!=='GET')return authFailure(405,'Method not allowed.');
    if(identity)return authRedirect('/app');
    return startProductionLogin(request,env,config,path==='/signup',now);
  }
  if(path==='/auth/callback'){
    if(request.method!=='GET')return authFailure(405,'Method not allowed.');
    return finishProductionLogin(request,env,config,now,fetcher);
  }
  if(path==='/logout'||path==='/signout-with-chatgpt'){
    if(request.method!=='POST')return authFailure(405,'Use the sign-out button in your dashboard.');
    const token=authCookieValue(request,authSessionCookie);
    if(token)await env.DB.prepare('DELETE FROM auth_sessions WHERE token_hash=?').bind(await authHash(token)).run();
    return authRedirect('/',[authCookie(authSessionCookie,'',0),authCookie(authFlowCookie,'',0)]);
  }
  return null;
}
export async function productionCleanup(env,now=authTime()){
  await env.DB.batch([env.DB.prepare('DELETE FROM auth_login_flows WHERE expires_at<=?').bind(now),
    env.DB.prepare('DELETE FROM auth_sessions WHERE expires_at<=? OR last_seen<=?').bind(now,now-1800)]);
}
