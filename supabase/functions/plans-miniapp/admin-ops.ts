import { db, Q } from '../plans-for-two/db.ts';
import { SEGMENTS, recipientsFrom } from '../plans-for-two/broadcast_segments.ts';
import { api } from '../plans-for-two/tg.ts';

const isSegment=(value:unknown):value is string=>typeof value==='string'&&Object.hasOwn(SEGMENTS,value);
const validId=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0;
const encoder=new TextEncoder();
const hex=(bytes:Uint8Array)=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
async function signature(token:string,payload:string){
  const key=await crypto.subtle.importKey('raw',encoder.encode(token),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return hex(new Uint8Array(await crypto.subtle.sign('HMAC',key,encoder.encode('p4t-broadcast-v1:'+payload))));
}
async function currentAdmins(sql:Q):Promise<number[]>{
  const [row]=await sql`select value from p4t.config where key='admin_ids'`;
  return String(row?.value??'').split(',').map(x=>Number(x.trim())).filter(validId);
}
async function audience(sql:Q,seg:string,admins:number[]){
  const [row]=await sql`select count(*)::int as n,encode(sha256(convert_to(coalesce(string_agg(u.tg_id::text,',' order by u.tg_id),''),'UTF8')),'hex') as digest ${recipientsFrom(sql,seg,admins)}`;
  return {count:Number(row.n),digest:String(row.digest)};
}
export async function adminOverview(){
  const sql=db();
  const [health]=await sql`select
    (select count(*)::int from p4t.updates where status='failed' and created_at>now()-interval '24 hours') as webhook_failed24,
    (select count(*)::int from p4t.updates where status='retry') as webhook_retry,
    (select count(*)::int from p4t.reminder_deliveries where status='pending') as reminders_pending,
    (select count(*)::int from p4t.reminder_deliveries where status='sending' and claimed_at<now()-interval '3 minutes') as reminders_stuck,
    (select count(*)::int from p4t.reminder_deliveries where status='failed') as reminders_failed,
    (select count(*)::int from p4t.broadcasts where status in ('queued','sending')) as broadcasts_running`;
  let webhook:{configured:boolean;pending:number;lastError:number|null}|null=null;
  try{
    const info=await api<{url:string;pending_update_count:number;last_error_date?:number}>('getWebhookInfo',{});
    webhook={configured:!!info.url,pending:Number(info.pending_update_count),lastError:info.last_error_date??null};
  }catch{/* never expose token, URL, or Telegram error text */}
  const broadcasts=await sql`select b.id::text,b.segment,b.status,b.total,to_char(b.created_at at time zone 'UTC','DD.MM.YYYY HH24:MI') as at,
    count(r.tg_id) filter(where r.status='sent')::int as sent,
    count(r.tg_id) filter(where r.status='failed')::int as failed,
    count(r.tg_id) filter(where r.status='blocked')::int as blocked,
    count(r.tg_id) filter(where r.status in ('pending','sending'))::int as remaining
    from (select * from p4t.broadcasts order by id desc limit 10) b left join p4t.broadcast_recipients r on r.broadcast_id=b.id group by b.id,b.segment,b.status,b.total,b.created_at order by b.id desc`;
  const [activity]=await sql`with t as (select (now() at time zone 'UTC')::date as day) select
    count(distinct tg_id) filter(where a.day=t.day)::int as dau,
    count(distinct tg_id) filter(where a.day>t.day-7)::int as wau,
    count(distinct tg_id)::int as mau,
    coalesce(sum(hits) filter(where a.day=t.day),0)::text as hits_today,
    coalesce(sum(hits) filter(where a.day>t.day-7),0)::text as hits7
    from p4t.miniapp_activity a cross join t where a.day>t.day-30`;
  const [apiMetrics]=await sql`with t as (select (now() at time zone 'UTC')::date as day) select
    coalesce(sum(requests) filter(where m.day=t.day),0)::text as requests_today,
    coalesce(sum(server_errors) filter(where m.day=t.day),0)::text as server_errors_today,
    coalesce(sum(client_errors) filter(where m.day=t.day),0)::text as client_errors_today,
    coalesce(sum(server_errors),0)::text as server_errors7,
    coalesce(round(sum(elapsed_ms)::numeric/nullif(sum(requests),0)),0)::text as avg_ms7
    from p4t.miniapp_metrics m cross join t where m.day>t.day-7`;
  return {health,webhook,broadcasts,activity,apiMetrics,segments:Object.entries(SEGMENTS).map(([id,s])=>({id,label:s.n}))};
}
// Limit uploads independently of the 32 KiB JSON API. Authenticate before
// reading any file bytes. Only Telegram receives the uploaded media.
const MAX_MEDIA_BYTES=8*1024*1024;
async function boundedMultipart(req:Request):Promise<FormData|null>{
  const limit=MAX_MEDIA_BYTES+65536;
  const length=req.headers.get('content-length');
  if(length!==null&&Number(length)>limit)return null;
  if(!req.body)return null;
  const reader=req.body.getReader(),chunks:Uint8Array<ArrayBuffer>[]=[];
  let size=0;
  try{
    while(true){
      const {done,value}=await reader.read();if(done)break;
      size+=value.byteLength;if(size>limit){await reader.cancel();return null}
      chunks.push(new Uint8Array(value));
    }
  }finally{reader.releaseLock()}
  return await new Response(new Blob(chunks),{headers:{'Content-Type':req.headers.get('content-type')!}}).formData();
}
export async function adminMediaPreview(id:number,req:Request,token:string){
  const sql=db(),admins=await currentAdmins(sql);
  if(!admins.includes(id))return {status:403,body:{error:'forbidden'}};
  let form:FormData|null;try{form=await boundedMultipart(req)}catch{return {status:400,body:{error:'invalid_media'}}}
  if(!form)return {status:413,body:{error:'media_too_large'}};
  const segment=form.get('segment'),caption=form.get('caption'),kind=form.get('kind'),file=form.get('file');
  if(!isSegment(segment)||typeof caption!=='string'||[...caption].length>1024||
    (kind!=='photo'&&kind!=='video'&&kind!=='document')||!(file instanceof File)||file.size<1||file.size>MAX_MEDIA_BYTES||
    file.name.length>180||/[\x00-\x1f\x7f]/.test(file.name)||
    [...form.keys()].some(k=>!['segment','caption','kind','file'].includes(k))||
    ['segment','caption','kind','file'].some(k=>form!.getAll(k).length!==1))return {status:400,body:{error:'invalid_media'}};
  if((kind==='photo'&&!['image/jpeg','image/png'].includes(file.type))||(kind==='video'&&file.type!=='video/mp4'))return {status:400,body:{error:'invalid_media_type'}};
  const {count:n,digest}=await audience(sql,segment,admins);
  // No arbitrary URL fetching or user-controlled chat IDs. The preview is sent
  // to the authenticated admin only, never queued until signed confirmation.
  const method=kind==='photo'?'sendPhoto':kind==='video'?'sendVideo':'sendDocument';
  const outgoing=new FormData();outgoing.set('chat_id',String(id));outgoing.set('caption',caption);outgoing.set(kind,file,file.name);
  const response=await fetch('https://api.telegram.org/bot'+token+'/'+method,{method:'POST',body:outgoing,signal:AbortSignal.timeout(60000)});
  const result=await response.json().catch(()=>({}));
  if(!response.ok||!result.ok||!validId(result.result?.message_id))throw Error('media_preview_failed');
  const payload=JSON.stringify([id,segment,result.result.message_id,n,Date.now()+10*60*1000,digest]);
  return {status:200,body:{state:'preview',count:n,payload,signature:await signature(token,payload)}};
}
export async function adminBroadcast(id:number,action:string,input:Record<string,unknown>,token:string){
  const sql=db(),admins=await currentAdmins(sql);
  if(!admins.includes(id))return {status:403,body:{error:'forbidden'}};
  if(action==='admin_broadcast_preview'){
    if(!isSegment(input.segment)||typeof input.text!=='string'||!input.text.trim()||input.text.length>4000)return {status:400,body:{error:'invalid_broadcast'}};
    const {count:n,digest}=await audience(sql,input.segment,admins);
    // Send only to the administrator's own chat. The existing worker copies this
    // exact message after a separate signed confirmation.
    const msg=await api<{message_id:number}>('sendMessage',{chat_id:id,text:input.text,link_preview_options:{is_disabled:true}});
    if(!validId(msg.message_id))throw Error('preview_failed');
    const payload=JSON.stringify([id,input.segment,msg.message_id,n,Date.now()+10*60*1000,digest]);
    return {status:200,body:{state:'preview',count:n,payload,signature:await signature(token,payload)}};
  }
  if(action==='admin_broadcast_send'){
    if(typeof input.payload!=='string'||input.payload.length>512||typeof input.signature!=='string'||!(/^[a-f0-9]{64}$/).test(input.signature))return {status:400,body:{error:'invalid_preview'}};
    const expected=await signature(token,input.payload);let mismatch=0;for(let i=0;i<64;i++)mismatch|=expected.charCodeAt(i)^input.signature.charCodeAt(i);
    if(mismatch)return {status:403,body:{error:'invalid_preview'}};
    let fields;try{fields=JSON.parse(input.payload)}catch{return {status:400,body:{error:'invalid_preview'}}}
    if(!Array.isArray(fields)||fields.length!==6)return {status:400,body:{error:'invalid_preview'}};
    const [owner,segment,src,total,expiry,digest]=fields;
    if(owner!==id||!isSegment(segment)||!validId(src)||!Number.isSafeInteger(total)||total<0||!validId(expiry)||typeof digest!=='string'||!(/^[a-f0-9]{64}$/).test(digest))return {status:403,body:{error:'invalid_preview'}};
    return await sql.begin(async(tx:Q)=>{
      // Serializes repeated confirmations for the same source, including across instances.
      await tx`select pg_advisory_xact_lock(hashtextextended(${'p4t:miniapp:broadcast:'+id+':'+src},0))`;
      const admins=await currentAdmins(tx);
      if(!admins.includes(id))return {status:403,body:{error:'forbidden'}};
      const [existing]=await tx`select id::text,total from p4t.broadcasts where created_by=${id} and src_chat=${id} and src_msg=${src}`;
      if(existing)return {status:200,body:{state:'queued',id:existing.id,count:existing.total}};
      if(expiry<Date.now())return {status:409,body:{error:'preview_expired'}};
      // Freeze the eligible set in a single statement, then verify the exact confirmed audience.
      const [b]=await tx`insert into p4t.broadcasts(created_by,segment,src_chat,src_msg) values(${id},${segment},${id},${src}) returning id::text`;
      const [actual]=await tx`with recipients as (insert into p4t.broadcast_recipients(broadcast_id,tg_id) select ${b.id},u.tg_id ${recipientsFrom(tx,segment,admins)} returning tg_id) select count(*)::int as n,encode(sha256(convert_to(coalesce(string_agg(tg_id::text,',' order by tg_id),''),'UTF8')),'hex') as digest from recipients`;
      if(Number(actual.n)!==total||actual.digest!==digest){await tx`delete from p4t.broadcasts where id=${b.id}`;return {status:409,body:{error:'recipient_count_changed'}}}
      await tx`update p4t.broadcasts set total=${total},status=${total?'queued':'done'},finished_at=case when ${total}=0 then now() else null end where id=${b.id}`;
      return {status:200,body:{state:'queued',id:b.id,count:total}};
    });
  }
  if(action==='admin_broadcast_cancel'){
    if(input.confirm!==true||typeof input.id!=='string'||!/^\d{1,18}$/.test(input.id))return {status:400,body:{error:'invalid_broadcast'}};
    return await sql.begin(async(tx:Q)=>{
      if(!(await currentAdmins(tx)).includes(id))return {status:403,body:{error:'forbidden'}};
      const rows=await tx`update p4t.broadcasts set status='canceled',finished_at=now() where id=${input.id} and status in ('queued','sending') returning id`;
      if(rows.length)await tx`update p4t.broadcast_recipients set status='skipped' where broadcast_id=${input.id} and status='pending'`;
      return {status:200,body:{state:'canceled'}};
    });
  }
  return {status:400,body:{error:'invalid_action'}};
}
