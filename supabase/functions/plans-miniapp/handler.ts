// Telegram Mini App: authenticated snapshots and scoped mutations. No webhook changes.
import { db } from '../plans-for-two/db.ts';
import { collectStats } from '../plans-for-two/admin_stats.ts';
import { adminOverview, adminBroadcast, adminMediaPreview } from './admin-ops.ts';
import { recordMiniAppTelemetry } from './telemetry.ts';
import { verifyInitData } from './auth.ts';
import { parseEventEdit } from './event-edit.ts';
import { parseGoalChange } from './goal-change.ts';
import { parseCreate, fingerprint } from './create-record.ts';
import { parseRecordChange } from './record-change.ts';
import { parseSettings } from './settings.ts';
import { notificationText } from './notice.ts';
import { leavePair } from './leave-pair.ts';

const json = (body: unknown, status: number, origin: string | null) => {
  const headers = new Headers({'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Vary':'Origin','X-Content-Type-Options':'nosniff'});
  if (origin) headers.set('Access-Control-Allow-Origin',origin);
  return new Response(JSON.stringify(body),{status,headers});
};

const MAX_BODY_BYTES=32768;
async function readBody(req:Request):Promise<string|null>{
  const length=req.headers.get('content-length');
  if(length!==null&&Number(length)>MAX_BODY_BYTES)return null;
  if(!req.body)return '';
  const reader=req.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
  let size=0,text='';
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>MAX_BODY_BYTES){await reader.cancel();return null}
      text+=decoder.decode(value,{stream:true});
    }
    return text+decoder.decode();
  }finally{reader.releaseLock()}
}

export async function handleMiniApp(req: Request): Promise<Response> {
  const started=performance.now(),tracking:{id:number|null;usage:boolean}={id:null,usage:false};
  const response=await handleRequest(req,tracking);
  if(tracking.id!==null)await recordMiniAppTelemetry(tracking.id,response.status,performance.now()-started,tracking.usage);
  return response;
}
async function handleRequest(req:Request,tracking:{id:number|null;usage:boolean}):Promise<Response>{
  const origin = req.headers.get('origin');
  // Two explicit production origins during the hosting migration. A custom
  // test/staging override stays isolated; the old production override remains compatible.
  const legacyOrigin='https://app9173280998.tgcloud.ai';
  const pagesOrigin='https://xottab32-droid.github.io';
  const override=Deno.env.get('MINIAPP_ORIGIN');
  const allowed=override===undefined||override===legacyOrigin?[legacyOrigin,pagesOrigin]:[override];
  if (!origin || !allowed.includes(origin)) return json({error:'origin_not_allowed'},403,null);
  if (req.method === 'OPTIONS') return new Response(null,{status:204,headers:{
    'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS',
    'Access-Control-Allow-Headers':'Content-Type, X-MiniApp-Init-Data','Vary':'Origin','Cache-Control':'no-store'
  }});
  if (req.method !== 'POST') return json({error:'method_not_allowed'},405,origin);
  try {
    const type=req.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if(type==='multipart/form-data'){
      const token=Deno.env.get('PLANS_BOT_TOKEN');
      if(!token)return json({error:'not_configured'},503,origin);
      const id=await verifyInitData(req.headers.get('x-miniapp-init-data'),token);
      if(!id)return json({error:'unauthorized'},401,origin);
      tracking.id=id;
      const result=await adminMediaPreview(id,req,token);
      return json(result.body,result.status,origin);
    }
    if(type!=='application/json')return json({error:'unsupported_media_type'},415,origin);
    let raw:string|null;
    try{raw=await readBody(req)}catch{return json({error:'invalid_request'},400,origin)}
    if (raw===null || raw.length > 20000) return json({error:'request_too_large'},413,origin);
    let input;
    try { input = JSON.parse(raw); } catch { return json({error:'invalid_request'},400,origin); }
    const token = Deno.env.get('PLANS_BOT_TOKEN');
    if (!token) return json({error:'not_configured'},503,origin);
    const id = await verifyInitData(input?.initData,token);
    if (!id) return json({error:'unauthorized'},401,origin);
    tracking.id=id;

    const action = input?.action ?? 'snapshot';
    // Never trust a client-supplied user ID or admin flag. Check the existing allowlist
    // against the HMAC-verified Telegram identity, before any scoped role switch.
    const [config] = await db()`select value from p4t.config where key='admin_ids'`;
    const isAdmin = String(config?.value ?? '').split(',').some((value) => Number(value.trim()) === id);
    if(action==='leave_pair'){
      tracking.usage=true;
      const result=await leavePair(id,input);
      return json({...result.body,...(result.status===200?{isAdmin}:{})},result.status,origin);
    }
    if (action === 'admin_stats') {
      if (!isAdmin) return json({error:'forbidden'},403,origin);
      const started=performance.now();
      const stats=await collectStats();
      const overview=await adminOverview();
      return json({state:'admin_stats',stats,overview,elapsedMs:Math.round(performance.now()-started)},200,origin);
    }
    if (['admin_broadcast_preview','admin_broadcast_send','admin_broadcast_cancel'].includes(action)) {
      if(!isAdmin)return json({error:'forbidden'},403,origin);
      const result=await adminBroadcast(id,action,input,token);
      return json(result.body,result.status,origin);
    }
    if (!['snapshot','edit_event','edit_goal','contribution','create_event','create_goal','create_wish','create_gift','edit_wish','wish_status','edit_gift','gift_status','gift_received','gift_reminder','goal_archive','settings','delete_event','delete_goal','delete_wish','delete_gift'].includes(action)) return json({error:'invalid_action'},400,origin);
    tracking.usage=true;
    const edit = action === 'edit_event' ? parseEventEdit(input.event) : null;
    if (action === 'edit_event' && !edit) return json({error:'invalid_event'},400,origin);

    const goalChange = action === 'edit_goal' || action === 'contribution' ? parseGoalChange(action,input.goal) : null;
    if ((action === 'edit_goal' || action === 'contribution') && !goalChange) return json({error:'invalid_goal'},400,origin);

    const creating = ['create_event','create_goal','create_wish','create_gift'].includes(action);
    const creation = creating ? parseCreate(action,input.record,input.requestId) : null;
    if (creating && !creation) return json({error:'invalid_record'},400,origin);
    const changing = ['edit_wish','wish_status','edit_gift','gift_status','gift_received','gift_reminder','goal_archive','delete_event','delete_goal','delete_wish','delete_gift'].includes(action);
    const change = changing ? parseRecordChange(action,input.record) : null;
    if (changing && !change) return json({error:'invalid_record'},400,origin);
    const settings = action === 'settings' ? parseSettings(input.settings) : null;
    if (action === 'settings' && !settings) return json({error:'invalid_settings'},400,origin);
    const expectedCouple = input?.expectedCouple;
    if (action !== 'snapshot' && (typeof expectedCouple !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(expectedCouple))) return json({error:'invalid_record'},400,origin);
    const digest = creation ? await fingerprint(creation) : '';

    // Keep membership lookup and scoped reads in one transaction. Lock the
    // membership row so a concurrent leave cannot invalidate the scope mid-read.
    let created = false;
    const snapshot = await db().begin(async (tx: any) => {
      let [me] = settings?.scope === 'personal' ? await tx`select tg_id::text as id,coalesce(display_name,first_name) as name,couple_id,display_name,quiet,news,widgets,xmin::text as version from p4t.users where tg_id=${id} for update` : await tx`select tg_id::text as id,coalesce(display_name,first_name) as name,couple_id,display_name,quiet,news,widgets,xmin::text as version from p4t.users where tg_id=${id} for share`;
      if (!me || !me.couple_id) return {state:'no_pair'};
      let [pair] = await tx`select id::text,currency,tz,remind_hour,remind_days,xmin::text as version,(now() at time zone tz)::date::text as today from p4t.couples where id = ${me.couple_id}`;
      if (!pair) return {state:'no_pair'};
      if (action !== 'snapshot' && pair.id !== expectedCouple) return {state:'request_conflict'};
      // Profile and pair settings use the same explicitly scoped tables as bot
      // settings, before entering the restricted role for business records.
      if(settings?.scope==='personal'){
        const rows=await tx`update p4t.users set display_name=${settings.name},quiet=${settings.quiet},news=${settings.news},widgets=${settings.widgets},updated_at=now() where tg_id=${id} and couple_id=${me.couple_id} and xmin::text=${settings.version}
          returning tg_id::text as id,coalesce(display_name,first_name) as name,couple_id,display_name,quiet,news,widgets,xmin::text as version`;
        if(!rows.length)return {state:'record_conflict'};
        me=rows[0];
      }else if(settings?.scope==='pair'){
        const rows=await tx`update p4t.couples set tz=${settings.tz},currency=${settings.currency},remind_hour=${settings.hour},remind_days=${'{'+settings.days.join(',')+'}'}::smallint[] where id=${me.couple_id} and xmin::text=${settings.version}
          returning id::text,currency,tz,remind_hour,remind_days,xmin::text as version,(now() at time zone tz)::date::text as today`;
        if(!rows.length)return {state:'record_conflict'};
        pair=rows[0];
      }
      const members = await tx`select tg_id::text as id,coalesce(display_name,first_name) as name from p4t.users where couple_id = ${me.couple_id} order by created_at,tg_id`;
      // A giver cannot SELECT FOR UPDATE the owner's gift under the UPDATE
      // policy. Lock only the verified partner's row before switching role.
      // No gift data is returned by this privileged lookup; all subsequent
      // reads and writes run as p4t_app (gift_given is the existing guarded RPC).
      if (change?.action === 'gift_status'||change?.action === 'gift_reminder') {
        const locked = await tx`select id from p4t.gifts where id=${change.id} and couple_id=${me.couple_id} and owner_id<>${id} for update`;
        if (!locked.length) return {state:'record_conflict'};
      }
      await tx`select set_config('p4t.couple',${me.couple_id},true),set_config('p4t.user',${String(id)},true)`;
      await tx`set local role p4t_app`;
      if (creation) {
        if (pair.id !== expectedCouple) return {state:'request_conflict'};
        const [receipt] = await tx`select fingerprint from p4t.miniapp_requests where couple_id=${me.couple_id} and user_id=${id} and request_id=${creation.request}`;
        if (receipt && receipt.fingerprint !== digest) return {state:'request_conflict'};
        if (!receipt) {
          const person = creation.action === 'create_event' && creation.who !== 'other'
            ? (creation.who === 'me' ? me.id : members.find((m:any)=>m.id !== me.id)?.id) : null;
          if (creation.action === 'create_event' &&
              ((!creation.yearly && creation.date < pair.today) || (creation.who !== 'other' && !person))) return {state:'invalid_record'};
          if (creation.action === 'create_goal' && creation.deadline && creation.deadline <= pair.today) return {state:'invalid_record'};
          if(creation.action==='create_event'&&creation.goalId){
            // Lock with the same ordering as contributions; a foreign/archived or no-longer-reached goal cannot be linked.
            const [goal]=await tx`select id,archived,target from p4t.goals where id=${creation.goalId} for update`;
            if(!goal||goal.archived)return {state:'record_conflict'};
            const [balance]=await tx`select coalesce(sum(amount),0)>=${goal.target}::numeric as reached from p4t.contributions where goal_id=${goal.id}`;
            if(!balance.reached)return {state:'record_conflict'};
          }
          const claimed = await tx`insert into p4t.miniapp_requests(couple_id,user_id,request_id,fingerprint)
            values (${me.couple_id},${id},${creation.request},${digest})
            on conflict (couple_id,user_id,request_id) do nothing returning request_id`;
          if (!claimed.length) {
            // A concurrent request committed while we waited on the unique index.
            const [existing] = await tx`select fingerprint from p4t.miniapp_requests where couple_id=${me.couple_id} and user_id=${id} and request_id=${creation.request}`;
            if (!existing || existing.fingerprint !== digest) return {state:'request_conflict'};
          } else if (creation.action === 'create_event') {
            created=true;
            await tx`insert into p4t.events(couple_id,kind,title,event_date,event_time,place,note,yearly,created_by,person_id,goal_id)
              values (${me.couple_id},${creation.kind},${creation.title},${creation.date},${creation.time},${creation.place},${creation.note},${creation.yearly},${id},${person},${creation.goalId??null})`;
          } else if (creation.action === 'create_goal') {
            created=true;
            await tx`insert into p4t.goals(couple_id,title,emoji,target,deadline,created_by)
              values (${me.couple_id},${creation.title},${creation.emoji},${creation.target}::numeric,${creation.deadline},${id})`;
          } else if (creation.action === 'create_wish') {
            created=true;
            await tx`insert into p4t.wishes(couple_id,title,category,note,created_by)
              values (${me.couple_id},${creation.title},${creation.category},${creation.note},${id})`;
          } else if (creation.action === 'create_gift') {
            created=true;
            await tx`insert into p4t.gifts(couple_id,owner_id,title,price,priority,url,note,category,occasion)
              values (${me.couple_id},${id},${creation.title},${creation.price}::numeric,${creation.priority},${creation.url},${creation.note},${creation.category},${creation.occasion})`;
          }
        }
      }
      if (edit) {
        const [current] = await tx`select kind,event_date::text as event_date from p4t.events where id = ${edit.id} for update`;
        if (!current) return {state:'event_conflict'};
        const timed = ['date','important','trip'].includes(current.kind);
        const located = ['date','trip'].includes(current.kind);
        if (!['birthday','anniversary','relationship'].includes(current.kind) && edit.date < pair.today && edit.date !== current.event_date) return {state:'invalid_event'};
        const updated = await tx`update p4t.events set title = ${edit.title},event_date = ${edit.date},
          event_time = ${timed ? edit.time : null},place = ${located ? edit.place : null},note = ${edit.note},updated_at = clock_timestamp()
          where id = ${edit.id} and updated_at::text = ${edit.version} returning id`;
        if (!updated.length) return {state:'event_conflict'};
      }
      if (goalChange) {
        // Same lock order as addContribution in the bot. Each successful write
        // changes xmin, making a repeated submission with the old version a 409.
        const [g] = await tx`select id,archived,deadline::text,xmin::text as version from p4t.goals where id = ${goalChange.id} for update`;
        if (!g || g.version !== goalChange.version) return {state:'goal_conflict'};
        if (goalChange.type === 'contribution') {
          if (g.archived) return {state:'goal_conflict'};
          const [balance] = await tx`select coalesce(sum(amount),0) + ${goalChange.amount}::numeric >= 0 as ok from p4t.contributions where goal_id = ${g.id}`;
          if (!balance.ok) return {state:'insufficient_balance'};
          await tx`insert into p4t.contributions(couple_id,goal_id,user_id,amount,comment) values (${me.couple_id},${g.id},${id},${goalChange.amount}::numeric,${goalChange.comment})`;
        } else {
          if (goalChange.deadline && goalChange.deadline <= pair.today && goalChange.deadline !== g.deadline) return {state:'invalid_goal'};
          await tx`update p4t.goals set title = ${goalChange.title},target = ${goalChange.target}::numeric,deadline = ${goalChange.deadline} where id = ${g.id}`;
        }
        // Keep the bot's achieved_at invariant, including withdrawals.
        await tx`update p4t.goals g set achieved_at = case
          when coalesce((select sum(amount) from p4t.contributions where goal_id=g.id),0) >= g.target then coalesce(g.achieved_at,now())
          else null end where g.id = ${g.id}`;
      }
      if (change?.action === 'delete_event') {
        const rows=await tx`delete from p4t.events where id=${change.id} and xmin::text=${change.version} returning id`;
        if(!rows.length)return {state:'record_conflict'};
      } else if (change?.action === 'delete_goal') {
        // Require archiving first to avoid accidental loss of savings history.
        const rows=await tx`delete from p4t.goals where id=${change.id} and archived and xmin::text=${change.version} returning id`;
        if(!rows.length)return {state:'record_conflict'};
      } else if (change?.action === 'delete_wish') {
        const rows=await tx`delete from p4t.wishes where id=${change.id} and xmin::text=${change.version} returning id`;
        if(!rows.length)return {state:'record_conflict'};
      } else if (change?.action === 'delete_gift') {
        const rows=await tx`delete from p4t.gifts where id=${change.id} and owner_id=${id} and xmin::text=${change.version} returning id`;
        if(!rows.length)return {state:'record_conflict'};
      } else if (change?.action === 'edit_wish') {
        const rows=await tx`update p4t.wishes set title=${change.title},category=${change.category},note=${change.note} where id=${change.id} and xmin::text=${change.version} returning id`;
        if(!rows.length)return {state:'record_conflict'};
      } else if (change?.action === 'wish_status') {
        const rows=await tx`update p4t.wishes set done_at=case when ${change.done} then coalesce(done_at,now()) else null end where id=${change.id} and xmin::text=${change.version} returning id`;
        if(!rows.length)return {state:'record_conflict'};
      } else if (change?.action === 'goal_archive') {
        const rows=await tx`update p4t.goals set archived=${change.archived} where id=${change.id} and xmin::text=${change.version} returning id`;
        if(!rows.length)return {state:'record_conflict'};
      } else if (change?.action === 'edit_gift') {
        const rows=await tx`update p4t.gifts set title=${change.title},price=${change.price}::numeric,priority=${change.priority},url=${change.url},note=${change.note},category=${change.category},occasion=${change.occasion},updated_at=clock_timestamp()
          where id=${change.id} and owner_id=${id} and received_at is null and xmin::text=${change.version} returning id`;
        if(!rows.length)return {state:'record_conflict'};
      } else if(change?.action==='gift_received'){
        // Update the owner's own row under RLS before any privileged cleanup.
        const rows=await tx`update p4t.gifts set received_at=case when ${change.received} then now() else null end,given_by=null,updated_at=clock_timestamp()
          where id=${change.id} and owner_id=${id} and xmin::text=${change.version} and (received_at is null)=${change.received} returning id,title`;
        if(!rows.length)return {state:'record_conflict'};
        if(change.received){
          // The owner cannot read the giver's plan under RLS. Server-only,
          // narrowly scoped cleanup and notification are atomic with the owner's update.
          await tx`reset role`;
          const [plan]=await tx`delete from p4t.gift_plans where gift_id=${rows[0].id} and couple_id=${me.couple_id} and giver_id<>${id} returning giver_id`;
          if(plan&&members.some((m:any)=>m.id===String(plan.giver_id)&&m.id!==me.id)){
            const title=String(rows[0].title).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
            const key='grem:received:'+crypto.randomUUID();
            await tx`insert into p4t.reminder_deliveries(couple_id,reminder_key,tg_id,body) values(${me.couple_id},${key},${plan.giver_id},${'ℹ️ Партнёр отметил желание «'+title+'» полученным. Твоя тайная отметка снята.'})`;
          }
          await tx`set local role p4t_app`;
        }
      } else if(change?.action==='gift_reminder'){
        if(change.date&&change.date<pair.today)return {state:'invalid_record'};
        const [gift]=await tx`select id,xmin::text as version from p4t.gifts where id=${change.id} and owner_id<>${id} and received_at is null`;
        if(!gift||gift.version!==change.version)return {state:'record_conflict'};
        const rows=await tx`update p4t.gift_plans set remind_on=${change.date}::date,updated_at=clock_timestamp()
          where gift_id=${change.id} and giver_id=${id} and xmin::text=${change.planVersion} returning gift_id`;
        if(!rows.length)return {state:'record_conflict'};
      } else if (change?.action === 'gift_status') {
        const [gift]=await tx`select id,xmin::text as version from p4t.gifts where id=${change.id} and owner_id<>${id} and received_at is null`;
        if(!gift||gift.version!==change.version)return {state:'record_conflict'};
        const [plan]=await tx`select status,xmin::text as version from p4t.gift_plans where gift_id=${change.id} and giver_id=${id} for update`;
        if((plan?.version??null)!==change.planVersion)return {state:'record_conflict'};
        if(change.status==='given'){
          const [result]=await tx`select p4t.gift_given(${change.id}::bigint) as ok`;
          if(!result?.ok)return {state:'record_conflict'};
        }else if(change.status==='clear'){
          if(plan)await tx`delete from p4t.gift_plans where gift_id=${change.id} and giver_id=${id}`;
        }else if(plan){
          await tx`update p4t.gift_plans set status=${change.status},updated_at=now(),remind_on=case when ${change.status}='bought' then null else remind_on end where gift_id=${change.id} and giver_id=${id}`;
        }else{
          const inserted=await tx`insert into p4t.gift_plans(gift_id,couple_id,giver_id,status) values(${change.id},${me.couple_id},${id},${change.status}) on conflict(gift_id) do nothing returning gift_id`;
          if(!inserted.length)return {state:'record_conflict'};
        }
      }
      // Persist an approved notice with the business mutation. The existing
      // reminder worker sends it after commit and retries transient failures.
      const notice=notificationText(action,created);
      const recipient=members.find((m:any)=>m.id!==me.id);
      let notification: 'queued'|'no_partner'|undefined;
      if(notice){
        if(recipient){
          const key='miniapp:'+crypto.randomUUID();
          await tx`insert into p4t.reminder_deliveries(couple_id,reminder_key,tg_id,body)
            values(${me.couple_id},${key},${recipient.id},${notice+'\nОткрой «Планы на двоих», чтобы посмотреть изменения.'})`;
          notification='queued';
        }else notification='no_partner';
      }
      const events = await tx`select id::text,kind,title,event_date::text,event_time::text,place,note,yearly,goal_id::text,updated_at::text as version,xmin::text as delete_version from p4t.events order by event_date,id`;
      // One grouped scan of contribution amounts for balances, counts and the
      // monthly chart; indexed history queries still return only 20 rows per goal.
      const [goalData] = await tx`with bounds as (
        select date_trunc('month',${pair.today}::date)::date as current_month,
          (date_trunc('month',${pair.today}::date)-interval '11 months')::date as first_month
      ), goal_scope as materialized (
        select id,couple_id,title,emoji,target,deadline,archived,created_at,xmin::text as version
        from p4t.goals where couple_id=${me.couple_id}
      ), by_month as materialized (
        select c.goal_id,greatest(date_trunc('month',c.created_at at time zone ${pair.tz})::date,b.first_month-1) as month,
          sum(c.amount) as amount,count(*)::int as n
        from goal_scope g join p4t.contributions c on c.goal_id=g.id and c.couple_id=g.couple_id cross join bounds b group by 1,2
      ), totals as (
        select goal_id,sum(amount) as saved,sum(n)::int as operation_count from by_month group by goal_id
      ), months as (
        select generate_series(first_month,current_month,interval '1 month')::date as month from bounds
      ), goal_opening as (
        select bm.goal_id,sum(bm.amount) as balance from by_month bm cross join bounds b where bm.month<b.first_month group by bm.goal_id
      ), goal_month_rows as (
        select g.id as goal_id,to_char(m.month,'YYYY-MM') as month,
          (coalesce(o.balance,0)+sum(coalesce(bm.amount,0)) over(partition by g.id order by m.month))::text as balance,
          coalesce(bm.amount,0)::text as net
        from goal_scope g cross join months m left join goal_opening o on o.goal_id=g.id
        left join by_month bm on bm.goal_id=g.id and bm.month=m.month
      ), goal_month_json as (
        select goal_id,jsonb_agg(to_jsonb(r)-'goal_id' order by r.month) as rows from goal_month_rows r group by goal_id
      ), goal_rows as (
        select g.id::text,g.title,g.emoji,g.target::text,g.deadline::text,g.archived,g.version,
          g.created_at as sort_created_at,coalesce(t.saved,0)::text as saved,coalesce(t.operation_count,0) as operation_count,
          coalesce(mj.rows,'[]'::jsonb) as "savingsMonthly",
          coalesce((select jsonb_agg(to_jsonb(h) order by h.sort_id desc) from (
            select c.id as sort_id,c.user_id::text,c.amount::text,c.comment,to_char(c.created_at at time zone ${pair.tz},'DD.MM.YYYY HH24:MI') as local_time
            from p4t.contributions c where c.goal_id=g.id and c.couple_id=g.couple_id order by c.created_at desc,c.id desc limit 20
          ) h),'[]'::jsonb) as history
        from goal_scope g left join totals t on t.goal_id=g.id left join goal_month_json mj on mj.goal_id=g.id
      ), sums as (
        select bm.month,sum(bm.amount) as amount from by_month bm join goal_scope g on g.id=bm.goal_id where not g.archived group by bm.month
      ), opening as (
        select coalesce(sum(amount),0) as balance from sums where month<(select first_month from bounds)
      ), savings_rows as (
        select to_char(m.month,'YYYY-MM') as month,
          (opening.balance+sum(coalesce(s.amount,0)) over(order by m.month))::text as balance,
          coalesce(s.amount,0)::text as net from months m cross join opening left join sums s on s.month=m.month
      )
      select coalesce((select jsonb_agg(to_jsonb(g)-'sort_created_at' order by g.archived,g.sort_created_at desc,g.id) from goal_rows g),'[]'::jsonb) as goals,
        coalesce((select jsonb_agg(to_jsonb(s) order by s.month) from savings_rows s),'[]'::jsonb) as "savingsMonthly"`;
      const {goals,savingsMonthly}=goalData;
      const wishes = await tx`select id::text,title,category,note,done_at::text,xmin::text as version from p4t.wishes order by done_at nulls first,created_at desc`;
      const gifts = await tx`select g.id::text,g.owner_id::text,g.title,g.price::text,g.priority,g.note,g.url,g.category,g.occasion,g.received_at::text,g.xmin::text as version,p.status as my_plan,p.xmin::text as plan_version,p.remind_on::text as my_remind_on from p4t.gifts g left join p4t.gift_plans p on p.gift_id=g.id and p.couple_id=g.couple_id and p.giver_id=${id} order by g.priority,g.created_at desc`;
      return {state:'ready',me:{id:me.id,name:me.name,display_name:me.display_name,quiet:me.quiet,news:me.news,widgets:me.widgets,version:me.version},pair,members,events,goals,wishes,gifts,savingsMonthly,notification};
    });
    if (snapshot.state === 'event_conflict') return json({error:'event_conflict'},409,origin);
    if (snapshot.state === 'invalid_event') return json({error:'invalid_event'},400,origin);
    if (snapshot.state === 'goal_conflict') return json({error:'goal_conflict'},409,origin);
    if (snapshot.state === 'insufficient_balance') return json({error:'insufficient_balance'},400,origin);
    if (snapshot.state === 'invalid_goal') return json({error:'invalid_goal'},400,origin);
    if (snapshot.state === 'request_conflict') return json({error:'request_conflict'},409,origin);
    if (snapshot.state === 'invalid_record') return json({error:'invalid_record'},400,origin);
    if (snapshot.state === 'record_conflict') return json({error:'record_conflict'},409,origin);
    if ((edit || goalChange || creation || change || settings) && snapshot.state === 'no_pair') return json({error:'no_pair'},403,origin);
    return json({...snapshot,isAdmin},200,origin);
  } catch {
    // Do not log initData, user content, or connection details.
    console.error('miniapp_snapshot_failed');
    return json({error:'server_error'},500,origin);
  }
}

