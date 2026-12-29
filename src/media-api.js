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
function mediaAdmin(request,env){const id=request.headers.get('oai-authenticated-user-id')?.trim(),email=request.headers.get('oai-authenticated-user-email')?.trim().toLowerCase();return !!(id&&email&&env.ADMIN_EMAIL&&email===env.ADMIN_EMAIL.trim().toLowerCase())}
function mediaOrigin(request){const origin=request.headers.get('origin');const site=request.headers.get('sec-fetch-site');mediaCheck(!origin||origin===new URL(request.url).origin,403,'Invalid request origin.');mediaCheck(!site||site==='same-origin'||site==='none',403,'Use the ClipHavoc website.')}
function mediaText(value,max,label){if(value==null)return '';mediaCheck(typeof value==='string',400,label+' must be text.');const s=value.trim();mediaCheck(s.length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s),400,'Invalid '+label+'.');return s}
async function mediaLink(db,value,kind){const s=mediaText(value,2048,kind+' URL');if(!s)return '';if(/^\/slot-media\/[a-z0-9-]{36}\.(jpg|png|webp|mp4|webm)$/.test(s)){const row=await db.prepare('SELECT mime FROM media_files WHERE id=?').bind(s.split('/').at(-1)).first();mediaCheck(row&&row.mime.startsWith(kind+'/'),400,'Choose an uploaded '+kind+' file.');return s;}let parsed;try{parsed=new URL(s)}catch{}mediaCheck(parsed?.protocol==='https:'&&!parsed.username&&!parsed.password&&!/[\s\\]/.test(s),400,'Use a complete HTTPS '+kind+' URL.');return parsed.href}
function mediaSignature(bytes,mime){const a=bytes;const str=(i,n)=>String.fromCharCode(...a.subarray(i,i+n));if(mime==='image/jpeg')return a[0]===255&&a[1]===216&&a[2]===255;if(mime==='image/png')return a[0]===137&&str(1,3)==='PNG'&&a[4]===13&&a[5]===10&&a[6]===26&&a[7]===10;if(mime==='image/webp')return str(0,4)==='RIFF'&&str(8,4)==='WEBP';if(mime==='video/mp4')return str(4,4)==='ftyp';if(mime==='video/webm')return a[0]===0x1a&&a[1]===0x45&&a[2]===0xdf&&a[3]===0xa3;return false}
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
      await env.BUCKET.put(key,bytes,{httpMetadata:{contentType:mime}});try{await db.prepare('INSERT INTO media_files(id,object_key,mime,byte_size,created_at) VALUES(?,?,?,?,?)').bind(id,key,mime,bytes.byteLength,new Date().toISOString()).run()}catch(e){try{await env.BUCKET.delete(key)}catch{}throw e}
      return mediaJson({url:'/slot-media/'+id,kind:spec.kind,bytes:bytes.byteLength},201);
    }
    if(match?.[1]&&method==='PATCH'){
      mediaCheck((request.headers.get('content-type')||'').startsWith('application/json'),415,'Use JSON.');const bytes=await mediaRead(request,16*1024);let data;try{data=JSON.parse(new TextDecoder().decode(bytes))}catch{}mediaCheck(data&&typeof data==='object'&&!Array.isArray(data),400,'Invalid media settings.');
      const id=match[1],title=mediaText(data.title,160,'title'),category=mediaText(data.category,80,'category'),description=mediaText(data.description,2000,'description'),image=await mediaLink(db,data.imageUrl,'image'),video=await mediaLink(db,data.videoUrl,'video');
      if(title||category||description||image||video){
        const now=new Date().toISOString();
        const replace=db.prepare(`INSERT INTO media_slots(id,title,category,description,image_url,video_url,updated_at) VALUES(?,?,?,?,?,?,?)
          ON CONFLICT(id) DO UPDATE SET title=COALESCE(NULLIF(excluded.title,''),media_slots.title),category=COALESCE(NULLIF(excluded.category,''),media_slots.category),
          description=COALESCE(NULLIF(excluded.description,''),media_slots.description),image_url=COALESCE(NULLIF(excluded.image_url,''),media_slots.image_url),
          video_url=COALESCE(NULLIF(excluded.video_url,''),media_slots.video_url),updated_at=excluded.updated_at`).bind(id,title,category,description,image,video,now);
        const audit=db.prepare('INSERT INTO studio_audit(id,actor_id,actor_name,action,subject_id,campaign_id,created_at) VALUES(?,?,?,?,?,NULL,?)').bind(crypto.randomUUID(),request.headers.get('oai-authenticated-user-id'),request.headers.get('oai-authenticated-user-full-name')||'Administrator','Updated website media: '+id,id,now);
        await db.batch([replace,audit]);
      }
      return mediaJson({ok:true,slot:(await mediaList(db)).find(s=>s.id===id)});
    }
    return mediaJson({error:'Endpoint not found.'},404);
  }catch(e){if(e instanceof MediaError)return mediaJson({error:e.message},e.status);console.error('Media API error',e?.message);return mediaJson({error:'Media could not be saved or retrieved. Please try again.'},503)}
}
