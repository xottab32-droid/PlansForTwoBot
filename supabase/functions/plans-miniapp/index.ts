// Telegram Mini App: authenticated snapshots and scoped event edits. No webhook changes.
import { db } from '../plans-for-two/db.ts';
import { verifyInitData } from './auth.ts';
import { parseEventEdit } from './event-edit.ts';

const json = (body: unknown, status: number, origin: string | null) => {
  const headers = new Headers({'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Vary':'Origin','X-Content-Type-Options':'nosniff'});
  if (origin) headers.set('Access-Control-Allow-Origin',origin);
  return new Response(JSON.stringify(body),{status,headers});
};

Deno.serve(async (req) => {
  const origin = req.headers.get('origin');
  const allowed = Deno.env.get('MINIAPP_ORIGIN');
  if (!allowed || !origin || origin !== allowed) return json({error:'origin_not_allowed'},403,null);
  if (req.method === 'OPTIONS') return new Response(null,{status:204,headers:{
    'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS',
    'Access-Control-Allow-Headers':'Content-Type','Vary':'Origin','Cache-Control':'no-store'
  }});
  if (req.method !== 'POST') return json({error:'method_not_allowed'},405,origin);
  try {
    const raw = await req.text();
    if (raw.length > 20000) return json({error:'request_too_large'},413,origin);
    let input;
    try { input = JSON.parse(raw); } catch { return json({error:'invalid_request'},400,origin); }
    const token = Deno.env.get('PLANS_BOT_TOKEN');
    if (!token) return json({error:'not_configured'},503,origin);
    const id = await verifyInitData(input?.initData,token);
    if (!id) return json({error:'unauthorized'},401,origin);

    const action = input?.action ?? 'snapshot';
    if (action !== 'snapshot' && action !== 'edit_event') return json({error:'invalid_action'},400,origin);
    const edit = action === 'edit_event' ? parseEventEdit(input.event) : null;
    if (action === 'edit_event' && !edit) return json({error:'invalid_event'},400,origin);

    // Keep membership lookup and scoped reads in one transaction. Lock the
    // membership row so a concurrent leave cannot invalidate the scope mid-read.
    const snapshot = await db().begin(async (tx: any) => {
      const [me] = await tx`select tg_id::text as id, coalesce(display_name,first_name) as name, couple_id from p4t.users where tg_id = ${id} for share`;
      if (!me || !me.couple_id) return {state:'no_pair'};
      const [pair] = await tx`select currency,tz,(now() at time zone tz)::date::text as today from p4t.couples where id = ${me.couple_id}`;
      if (!pair) return {state:'no_pair'};
      const members = await tx`select tg_id::text as id,coalesce(display_name,first_name) as name from p4t.users where couple_id = ${me.couple_id} order by created_at,tg_id`;
      await tx`select set_config('p4t.couple',${me.couple_id},true),set_config('p4t.user',${String(id)},true)`;
      await tx`set local role p4t_app`;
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
      const events = await tx`select id::text,kind,title,event_date::text,event_time::text,place,note,yearly,updated_at::text as version from p4t.events order by event_date,id`;
      const goals = await tx`select g.id::text,g.title,g.emoji,g.target::text,g.deadline::text,g.archived,coalesce(sum(c.amount),0)::text as saved from p4t.goals g left join p4t.contributions c on c.goal_id=g.id and c.couple_id=g.couple_id group by g.id order by g.archived,g.created_at desc`;
      const wishes = await tx`select id::text,title,category,note,done_at::text from p4t.wishes order by done_at nulls first,created_at desc`;
      const gifts = await tx`select g.id::text,g.owner_id::text,g.title,g.price::text,g.priority,g.note,g.received_at::text,p.status as my_plan from p4t.gifts g left join p4t.gift_plans p on p.gift_id=g.id and p.couple_id=g.couple_id and p.giver_id=${id} order by g.priority,g.created_at desc`;
      return {state:'ready',me:{id:me.id,name:me.name},pair,members,events,goals,wishes,gifts};
    });
    if (snapshot.state === 'event_conflict') return json({error:'event_conflict'},409,origin);
    if (snapshot.state === 'invalid_event') return json({error:'invalid_event'},400,origin);
    if (edit && snapshot.state === 'no_pair') return json({error:'no_pair'},403,origin);
    return json(snapshot,200,origin);
  } catch {
    // Do not log initData, user content, or connection details.
    console.error('miniapp_snapshot_failed');
    return json({error:'server_error'},500,origin);
  }
});
