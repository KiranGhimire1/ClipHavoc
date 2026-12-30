import {readFile,writeFile,readdir,mkdir,rm,cp} from 'node:fs/promises';
import path from 'node:path';
const root=path.resolve(import.meta.dirname,'..');
const src=path.join(root,'src'), dist=path.join(root,'dist');
const assets={};
for(const file of ['public.html','public.css','public.js','portal.html','portal.css','portal.js']){
 const type=file.endsWith('.html')?'text/html; charset=utf-8':file.endsWith('.css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8';
 assets['/'+file]={type,body:await readFile(path.join(src,file),'utf8')};
}
for(const f of await readdir(path.join(src,'assets'))){
 const ext=f.split('.').pop().toLowerCase(),mime={webp:'image/webp',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',svg:'image/svg+xml',woff:'font/woff',woff2:'font/woff2',ttf:'font/ttf'}[ext];if(!mime)continue;
 assets['/media/'+f]={type:mime,binary:true,body:(await readFile(path.join(src,'assets',f))).toString('base64')};
}
const auth=await readFile(path.join(src,'auth-production.js'),'utf8'),api=await readFile(path.join(src,'api.js'),'utf8'),media=await readFile(path.join(src,'media-api.js'),'utf8'),worker=await readFile(path.join(root,'worker/index.js'),'utf8');
await rm(dist,{recursive:true,force:true});await mkdir(path.join(dist,'server'),{recursive:true});await mkdir(path.join(dist,'.openai'));
await writeFile(path.join(dist,'server/index.js'),auth+'\n'+api+'\n'+media+'\nconst ASSETS='+JSON.stringify(assets)+';\n'+worker);
await cp(path.join(root,'.openai','hosting.json'),path.join(dist,'.openai','hosting.json'));
await cp(path.join(root,'drizzle'),path.join(dist,'drizzle'),{recursive:true});
console.log('Built ClipHavoc Worker: '+Object.keys(assets).length+' assets');
