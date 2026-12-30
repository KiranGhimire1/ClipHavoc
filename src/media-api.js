// Admin-owned replacement slots. Empty fields never destroy published media.
const mediaSlotIds = ['hero-1','hero-2','hero-3','work-1','work-2','work-3','work-4'];
const mediaTypes = {
  'image/jpeg':{ext:'jpg',kind:'image',limit:8*1024*1024},
  'image/png':{ext:'png',kind:'image',limit:8*1024*1024},
  'image/webp':{ext:'webp',kind:'image',limit:8*1024*1024},
  'video/mp4':{ext:'mp4',kind:'video',limit:32*1024*1024},
  'video/webm':{ext:'webm',kind:'video',limit:32*1024*1024}
};
class MediaError extends Error{constructor(status,message){super(message);this.status=status}}
function mediaCheck(condition,status,message){if(!condition)throw new MediaError(status,message)}
function mediaJson(body,status=200){return Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})}
function mediaAdmin(_request,env){return env.IDENTITY?.admin===true&&typeof env.IDENTITY.id==='string'&&!!env.IDENTITY.id}
function mediaOrigin(request){const origin=request.headers.get('origin');const site=request.headers.get('sec-fetch-site');mediaCheck(!origin||origin===new URL(request.url).origin,403,'Invalid request origin.');mediaCheck(!site||site==='same-origin'||site==='none',403,'Use the ClipHavoc website.')}
function mediaText(value,max,label){if(value==null)return '';mediaCheck(typeof value==='string',400,label+' must be text.');const s=value.trim();mediaCheck(s.length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s),400,'Invalid '+label+'.');return s}
async function mediaLink(db,value,kind,env){const s=mediaText(value,2048,kind+' URL');if(!s)return '';if(/^\/slot-media\/[a-z0-9-]{36}\.(jpg|png|webp|mp4|webm)$/.test(s)){const row=await db.prepare('SELECT mime FROM media_files WHERE id=?').bind(s.split('/').at(-1)).first();mediaCheck(row&&row.mime.startsWith(kind+'/'),400,'Choose an uploaded '+kind+' file.');return s;}let parsed;try{parsed=new URL(s)}catch{}mediaCheck(parsed?.protocol==='https:'&&!parsed.username&&!parsed.password&&!/[\s\\]/.test(s),400,'Use a complete HTTPS '+kind+' URL.');if(env.PRODUCTION)mediaCheck([env.APP_ORIGIN,...productionMediaOrigins(env)].includes(parsed.origin),400,'External media host is not approved. Upload the media or contact the administrator.');return parsed.href}
function mediaPixelLimit(w,h){return Number.isSafeInteger(w)&&Number.isSafeInteger(h)&&w>0&&h>0&&w<=8192&&h<=8192&&w*h<=32000000}
function mediaSignature(a,mime){
 const str=(i,n)=>String.fromCharCode(...a.subarray(i,i+n));
 if(mime==='image/png'){
   if(a.length<33||a[0]!==137||str(1,3)!=='PNG'||a[4]!==13||a[5]!==10||a[6]!==26||a[7]!==10||str(12,4)!=='IHDR')return false;
   const d=new DataView(a.buffer,a.byteOffset,a.byteLength);return d.getUint32(8)===13&&mediaPixelLimit(d.getUint32(16),d.getUint32(20));
 }
 if(mime==='image/jpeg'){
   if(a.length<16||a[0]!==0xff||a[1]!==0xd8)return false;
   let i=2;
   while(i+4<a.length){
      if(a[i++]!==0xff)return false;while(i<a.length&&a[i]===0xff)i++;
      const mark=a[i++];if(mark===0xda||mark===0xd9)return false;
      if(i+2>a.length)return false;
      const len=(a[i]<<8)|a[i+1];if(len<2||i+len>a.length)return false;
      if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(mark)){
         if(len<8)return false;return mediaPixelLimit((a[i+5]<<8)|a[i+6],(a[i+3]<<8)|a[i+4]);
      }
      i+=len;
   }
   return false;
 }
 if(mime==='image/webp'){
   if(a.length<25||str(0,4)!=='RIFF'||str(8,4)!=='WEBP')return false;
   const d=new DataView(a.buffer,a.byteOffset,a.byteLength);if(d.getUint32(4,true)+8!==a.length)return false;
   let i=12;
   while(i+8<=a.length){
      const kind=str(i,4),size=d.getUint32(i+4,true),start=i+8;if(start+size>a.length)return false;
      if(kind==='VP8X'&&size>=10){const p=start+4;return mediaPixelLimit(1+a[p]+(a[p+1]<<8)+(a[p+2]<<16),1+a[p+3]+(a[p+4]<<8)+(a[p+5]<<16));}
      if(kind==='VP8L'&&size>=5&&a[start]===0x2f){const bits=d.getUint32(start+1,true);return mediaPixelLimit(1+(bits&0x3fff),1+((bits>>>14)&0x3fff));}
      if(kind==='VP8 '&&size>=10&&a[start+3]===0x9d&&a[start+4]===1&&a[start+5]===0x2a)return mediaPixelLimit(d.getUint16(start+6,true)&0x3fff,d.getUint16(start+8,true)&0x3fff);
      i=start+size+(size%2);
   }
   return false;
 }
 if(mime==='video/mp4')return a.length>=16&&str(4,4)==='ftyp'&&new DataView(a.buffer,a.byteOffset,a.byteLength).getUint32(0)>=16&&new DataView(a.buffer,a.byteOffset,a.byteLength).getUint32(0)<=a.length;
 if(mime==='video/webm')return a.length>=16&&a[0]===0x1a&&a[1]===0x45&&a[2]===0xdf&&a[3]===0xa3;
 return false;
}
function mediaSessionGuard(env){
 if(!env.PRODUCTION)return ['1'];
 if(!env.IDENTITY?.sessionHash)return ['0'];
 return ['EXISTS (SELECT 1 FROM auth_sessions WHERE token_hash=? AND user_id=? AND expires_at>?)',env.IDENTITY.sessionHash,env.IDENTITY.id,Math.floor(Date.now()/1000)];
}
async function mediaRead(request,limit){const declared=request.headers.get('content-length');mediaCheck(!declared||Number(declared)<=limit,413,'File exceeds the size limit.');const reader=request.body?.getReader();mediaCheck(reader,400,'Choose a file.');let length=0;const chunks=[];for(;;){const {value,done}=await reader.read();if(done)break;length+=value.byteLength;if(length>limit){await reader.cancel();throw new MediaError(413,'File exceeds the size limit.')}chunks.push(value)}mediaCheck(length>0,400,'Choose a non-empty file.');const all=new Uint8Array(length);let offset=0;for(const chunk of chunks){all.set(chunk,offset);offset+=chunk.byteLength}return all}
async function mediaList(db){const rows=(await db.prepare('SELECT id,title,category,description,image_url AS imageUrl,video_url AS videoUrl,updated_at AS updatedAt FROM media_slots').all()).results;return mediaSlotIds.map(id=>rows.find(row=>row.id===id)||{id,title:'',category:'',description:'',imageUrl:'',videoUrl:'',updatedAt:''})}
export async function handleMedia(request,env){
  const path=new URL(request.url).pathname;const match=/^\/api\/mediaslots(?:\/(hero-[1-3]|work-[1-4]))?$/.exec(path);const uploaded=/^\/slot-media\/([a-z0-9-]{36}\.(?:jpg|png|webp|mp4|webm))$/.exec(path);
  if(!match&&!uploaded&&path!=='/api/mediaupload')return null;
  try{
    const db=env.DB,method=request.method;
    if(match&&method==='GET'&&!match[1])return mediaJson({slots:await mediaList(db)});
    if(uploaded){
      mediaCheck(method==='GET'||method==='HEAD',405,'Method not allowed.');const row=await db.prepare('SELECT id,object_key,mime,byte_size FROM media_files WHERE id=?').bind(uploaded[1]).first();mediaCheck(row,404,'Media not found.');
      const active=await db.prepare('SELECT id FROM media_slots WHERE image_url=? OR video_url=? LIMIT 1').bind(path,path).first();mediaCheck(active||mediaAdmin(request,env),404,'Media not found.');
      const size=Number(row.byte_size);let start=0,end=size-1,status=200;const r=request.headers.get('range');
      if(r){const m=/^bytes=(\d*)-(\d*)$/.exec(r);if(!m||(!m[1]&&!m[2]))return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+size}});if(!m[1]){start=Math.max(0,size-Number(m[2]));}else{start=Number(m[1]);if(m[2])end=Math.min(end,Number(m[2]))}if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>end||start>=size)return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+size}});status=206}
      const headers={'Content-Type':row.mime,'Content-Length':String(end-start+1),'Accept-Ranges':'bytes','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};if(status===206)headers['Content-Range']='bytes '+start+'-'+end+'/'+size;
      if(method==='HEAD')return new Response(null,{status,headers});
      mediaCheck(env.BUCKET,503,'Media storage is unavailable.');const obj=await env.BUCKET.get(row.object_key,status===206?{range:{offset:start,length:end-start+1}}:undefined);mediaCheck(obj,404,'Media file not found.');return new Response(obj.body,{status,headers});
    }
    mediaCheck(mediaAdmin(request,env),403,'Only the owner administrator can change website media.');mediaOrigin(request);
    if(path==='/api/mediaupload'&&method==='POST'){
      mediaCheck(env.BUCKET,503,'Media storage is not configured.');const mime=(request.headers.get('content-type')||'').split(';')[0].trim().toLowerCase(),spec=mediaTypes[mime];mediaCheck(spec,415,'Use a JPG, PNG, WebP, MP4 or WebM file.');
      const bytes=await mediaRead(request,spec.limit);mediaCheck(mediaSignature(bytes,mime),400,'The selected file does not match its media format.');const id=crypto.randomUUID()+'.'+spec.ext,key='slot-media/'+id;
      await env.BUCKET.put(key,bytes,{httpMetadata:{contentType:mime}});try{
        const [guard,...guardArgs]=mediaSessionGuard(env);
        const saved=await db.prepare(`INSERT INTO media_files(id,object_key,mime,byte_size,created_at) SELECT ?,?,?,?,? WHERE ${guard}`).bind(id,key,mime,bytes.byteLength,new Date().toISOString(),...guardArgs).run();
        mediaCheck(saved.meta.changes===1,401,'Your session is no longer valid.');
      }catch(e){try{await env.BUCKET.delete(key)}catch{}throw e}
      return mediaJson({url:'/slot-media/'+id,kind:spec.kind,bytes:bytes.byteLength},201);
    }
    if(match?.[1]&&method==='PATCH'){
      mediaCheck((request.headers.get('content-type')||'').split(';')[0].trim().toLowerCase()==='application/json',415,'Use JSON.');const bytes=await mediaRead(request,16*1024);let data;try{data=JSON.parse(new TextDecoder().decode(bytes))}catch{}mediaCheck(data&&typeof data==='object'&&!Array.isArray(data),400,'Invalid media settings.');
      const id=match[1],title=mediaText(data.title,160,'title'),category=mediaText(data.category,80,'category'),description=mediaText(data.description,2000,'description'),image=await mediaLink(db,data.imageUrl,'image',env),video=await mediaLink(db,data.videoUrl,'video',env);
      if(title||category||description||image||video){
        const now=new Date().toISOString(),event=crypto.randomUUID();
        const [guard,...guardArgs]=mediaSessionGuard(env);
        const replace=db.prepare(`INSERT INTO media_slots(id,title,category,description,image_url,video_url,updated_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM studio_audit WHERE id=?)
          ON CONFLICT(id) DO UPDATE SET title=COALESCE(NULLIF(excluded.title,''),media_slots.title),category=COALESCE(NULLIF(excluded.category,''),media_slots.category),
          description=COALESCE(NULLIF(excluded.description,''),media_slots.description),image_url=COALESCE(NULLIF(excluded.image_url,''),media_slots.image_url),
          video_url=COALESCE(NULLIF(excluded.video_url,''),media_slots.video_url),updated_at=excluded.updated_at`).bind(id,title,category,description,image,video,now,event);
        const audit=db.prepare(`INSERT INTO studio_audit(id,actor_id,actor_name,action,subject_id,campaign_id,created_at) SELECT ?,?,?,?,?,NULL,? WHERE ${guard}`).bind(event,env.IDENTITY.id,env.IDENTITY.name||'Administrator','Updated website media: '+id,id,now,...guardArgs);
        const [result]=await db.batch([audit,replace]);mediaCheck(result.meta.changes===1,401,'Your session is no longer valid.');
      }
      return mediaJson({ok:true,slot:(await mediaList(db)).find(s=>s.id===id)});
    }
    return mediaJson({error:'Endpoint not found.'},404);
  }catch(e){if(e instanceof MediaError)return mediaJson({error:e.message},e.status);console.error('security:media_request_failed');return mediaJson({error:'Media could not be saved or retrieved. Please try again.'},503)}
}
