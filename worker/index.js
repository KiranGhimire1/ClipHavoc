// This file is bundled with API routes and embedded static assets at build time.
const securityHeaders = {
  'X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'strict-origin-when-cross-origin',
  'X-Frame-Options':'SAMEORIGIN',
  'Permissions-Policy':'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; media-src 'self' blob: https:; frame-src https:; connect-src 'self' https:; object-src 'none'; base-uri 'self'; form-action 'self'"
};
const outgoing=(body,type,cache='no-store',status=200)=>new Response(body,{status,headers:{...securityHeaders,'Content-Type':type,'Cache-Control':cache}});
export default {
  async fetch(request, env) {
    const url=new URL(request.url);
    if(url.pathname.startsWith('/api/')||url.pathname.startsWith('/slot-media/')) {
      try {
        if(!['GET','HEAD','OPTIONS'].includes(request.method)) {
          const origin=request.headers.get('Origin');
          if(origin && origin!==url.origin)return outgoing(JSON.stringify({error:'Forbidden origin'}),'application/json','no-store',403);
        }
        const response=await handleMedia(request,env)||await handleApi(request,env);
        if(response)return response;
      } catch(error) { console.error('API error',error?.message);return outgoing(JSON.stringify({error:'An unexpected server error occurred.'}),'application/json','no-store',500); }
      return outgoing(JSON.stringify({error:'Not found'}),'application/json','no-store',404);
    }
    if(request.method!=='GET'&&request.method!=='HEAD') return outgoing('Method not allowed','text/plain','no-store',405);
    let path=url.pathname;
    if(path==='/'||path==='/index.html'||['/about','/work','/services','/blog','/faq','/contact'].includes(path))path='/public.html';
    if(['/app','/login','/signup','/dashboard'].includes(path))path='/portal.html';
    const item=ASSETS[path];
    if(item){const data=item.binary?Uint8Array.from(atob(item.body),c=>c.charCodeAt(0)):item.body;return outgoing(request.method==='HEAD'?null:data,item.type,item.binary?'public, max-age=86400':'no-cache');}
    if(path==='/robots.txt')return outgoing('User-agent: *\nDisallow: /app\nDisallow: /api/\nDisallow: /login\nDisallow: /signup\n','text/plain');
    return outgoing('<!doctype html><html lang="en"><title>Not found | ClipHavoc</title><body style="font:20px Arial;background:#111;color:#fff;padding:10%"><h1>404 — Missing footage.</h1><p>This page does not exist.</p><a style="color:#ff4148" href="/">Return home</a></body></html>','text/html; charset=utf-8','no-store',404);
  }
};
