// Build-time bundles auth, application APIs, and the static assets.
// The production entry point NEVER consumes identity headers or a development cookie.
const workerHeaders = {
  'X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'no-referrer',
  'X-Frame-Options':'DENY',
  'Permissions-Policy':'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), interest-cohort=()',
  'Cross-Origin-Opener-Policy':'same-origin',
  'Cross-Origin-Resource-Policy':'same-origin',
  'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; frame-src 'none'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'; worker-src 'none'"
};
function secured(response,production,privateResponse=true,mediaOrigins=[]){
 const headers=new Headers(response.headers);
 for(const [k,v] of Object.entries(workerHeaders))headers.set(k,v);
 if(production){
  headers.set('Strict-Transport-Security','max-age=31536000');
  if(mediaOrigins.length)headers.set('Content-Security-Policy',workerHeaders['Content-Security-Policy'].replace("img-src 'self' data: blob:;","img-src 'self' data: blob: "+mediaOrigins.join(' ')+";").replace("media-src 'self' blob:;","media-src 'self' blob: "+mediaOrigins.join(' ')+";"));
 }else headers.set('Content-Security-Policy',workerHeaders['Content-Security-Policy'].replace("img-src 'self' data: blob:;","img-src 'self' data: blob: https:;").replace("media-src 'self' blob:;","media-src 'self' blob: https:;"));
 if(privateResponse){headers.set('Cache-Control','private, no-store');headers.set('X-Robots-Tag','noindex, nofollow');}
 return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
}
const workerJson=(status,error)=>Response.json({error},{status,headers:{'Cache-Control':'private, no-store'}});
const workerText=(status,message)=>new Response(message,{status,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'private, no-store'}});
const workerRedirect=location=>new Response(null,{status:303,headers:{Location:location,'Cache-Control':'private, no-store'}});
async function workerRateLimit(binding,key){
 const result=await binding.limit({key});return result?.success===true;
}
const workerAuthPaths=new Set(['/login','/signup','/auth/callback','/logout','/signin-with-chatgpt','/signout-with-chatgpt']);
const workerMethods=new Set(['GET','HEAD','POST','PATCH','DELETE']);
function workerWriteOrigin(request,origin,production){
 if(['GET','HEAD'].includes(request.method))return true;
 const supplied=request.headers.get('origin'),site=request.headers.get('sec-fetch-site');
 return (production?supplied===origin:(!supplied||supplied===origin))&&(!site||site==='same-origin'||site==='none');
}
async function routeVerified(request,env,identity,production){
 const url=new URL(request.url),path=url.pathname;
 const appEnv={...env,IDENTITY:identity,PRODUCTION:production};
 if(!workerMethods.has(request.method))return workerJson(405,'Method not allowed.');
 if(!workerWriteOrigin(request,url.origin,production))return workerJson(403,'Forbidden request origin.');
 if(path.startsWith('/api/')||path.startsWith('/slot-media/')){
   // Do not invoke an API for unsupported oversized bodies; upload route enforces its own smaller per-type limits.
   const max=path==='/api/mediaupload'?32*1024*1024:160*1024;
   const declared=request.headers.get('content-length');
   if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>max))return workerJson(413,'Request too large.');
   if(request.method==='HEAD'&&!path.startsWith('/slot-media/'))return workerJson(405,'Method not allowed.');
   const response=await handleMedia(request,appEnv)||await handleApi(request,appEnv);
   return response||workerJson(404,'Not found.');
 }
 if(!['GET','HEAD'].includes(request.method))return workerText(405,'Method not allowed.');
 let assetPath=path;
 if(path==='/'||path==='/index.html'||['/about','/work','/services','/blog','/faq','/contact'].includes(path))assetPath='/public.html';
 if(path==='/app'||path==='/dashboard'||path==='/portal.html'||path.startsWith('/dashboard/')){
   if(!identity)return workerRedirect('/login');
   const member=await clipUser(request,appEnv);
   if(!member)return workerRedirect('/login');
   const target=member.role?'/dashboard/'+member.role:'/app';
   if(path!==target)return workerRedirect(target);
   assetPath='/portal.html';
 }
 const item=ASSETS[assetPath];
 if(item){
   const data=item.binary?Uint8Array.from(atob(item.body),c=>c.charCodeAt(0)):item.body;
   return new Response(request.method==='HEAD'?null:data,{headers:{'Content-Type':item.type,'Cache-Control':item.binary?'public, max-age=86400':'no-cache'}});
 }
 if(path==='/robots.txt')return workerText(200,'User-agent: *\nDisallow: /app\nDisallow: /dashboard\nDisallow: /api/\nDisallow: /login\nDisallow: /signup\nDisallow: /auth/');
 return workerText(404,'Not found.');
}
function publicAsset(path){return path.startsWith('/media/')||path==='/public.css'||path==='/portal.css'||path==='/public.js'||path==='/portal.js';}
export default {
 async fetch(request,env){
   let response;
   try{
     const url=new URL(request.url),path=url.pathname;
     let config;
     try{config=productionConfig(env);}catch{return secured(workerText(503,'ClipHavoc is not configured for production. Please contact the administrator.'),true);}
     if(url.origin!==config.origin)return secured(workerText(421,'Unrecognized site address.'),true);
     if(!workerMethods.has(request.method))return secured(workerJson(405,'Method not allowed.'),true);
     if(!workerWriteOrigin(request,config.origin,true))return secured(workerJson(403,'Forbidden request origin.'),true);
     // Cloudflare injects this IP at the edge. The identity is obtained solely from our validated session.
     const ip=request.headers.get('CF-Connecting-IP')||'unavailable';
     const authPath=workerAuthPaths.has(path);
     if(authPath&&!await workerRateLimit(env.AUTH_LIMIT,'auth:'+ip))return secured(workerJson(429,'Too many sign-in requests. Try again shortly.'),true);
     if((path.startsWith('/api/')||path.startsWith('/slot-media/'))&&!await workerRateLimit(env.API_LIMIT,'ip:'+ip))return secured(workerJson(429,'Too many requests. Try again shortly.'),true);
     const identity=publicAsset(path)?null:await productionSession(request,env,config);
     if(path.startsWith('/api/')&&!['GET','HEAD'].includes(request.method)){
       if(!identity)return secured(workerJson(401,'Sign in to use the studio.'),true);
       if(!await workerRateLimit(env.WRITE_LIMIT,'user:'+identity.id))return secured(workerJson(429,'Please slow down and try again.'),true);
     }
     response=authPath?await productionAuth(request,env,config,identity):await routeVerified(request,env,identity,true);
     return secured(response,true,!publicAsset(path),config.mediaOrigins);
   }catch{
     // Do not log user-provided URLs, bodies, database errors, tokens, or identity data.
     console.error('security:request_failed');
     return secured(workerJson(503,'The service is temporarily unavailable.'),true);
   }
 },
 async scheduled(_event,env,ctx){ctx.waitUntil(productionCleanup(env));}
};
// Explicit Node-only adapter entry point. It is not a routable Worker handler.
// No environment toggle, identity header, URL parameter, or cookie can select this path.
export async function localFetch(request,env,identity){
 try{return secured(await routeVerified(request,env,identity,false),false,!publicAsset(new URL(request.url).pathname));}
 catch{console.error('local:request_failed');return secured(workerJson(503,'The service is temporarily unavailable.'),false);}
}
