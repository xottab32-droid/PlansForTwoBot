// Real API + isolated PostgreSQL, fake Telegram transport. Never use production.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { createHmac } from 'node:crypto';
import { db, closeDb, inCouple } from '../supabase/functions/plans-for-two/db.ts';
import { deliverPending } from '../supabase/functions/plans-for-two/cron.ts';
import { handleMiniApp } from '../supabase/functions/plans-miniapp/handler.ts';

const origin='https://miniapp.test';
const token='123456:miniapp-integration-test';
const localUrl='postgresql://postgres:postgres@127.0.0.1:5432/postgres';
function signed(id:number){
  const values={auth_date:String(Math.floor(Date.now()/1000)),query_id:'test',user:JSON.stringify({id,first_name:'Test'})};
  const check=Object.entries(values).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>k+'='+v).join('\n');
  const secret=createHmac('sha256','WebAppData').update(token).digest();
  return new URLSearchParams({...values,hash:createHmac('sha256',secret).update(check).digest('hex')}).toString();
}
Deno.test({name:'Mini App API: real database, authorization, retries and silent gifts',sanitizeOps:false,sanitizeResources:false,fn:async()=>{
  if(Deno.env.get('MINIAPP_TEST_LOCAL')!=='1'||Deno.env.get('SUPABASE_DB_URL')!==localUrl||Deno.env.get('PLANS_BOT_TOKEN')!==token||Deno.env.get('MINIAPP_ORIGIN')!==origin)throw Error('Local test environment required');
  const sql=db(),calls:any[]=[];
  const oldFetch=globalThis.fetch;
  let failNextNotice=false;
  globalThis.fetch=(async(input,init)=>{
    assertEquals(String(input),'https://api.telegram.org/bot'+token+'/sendMessage');
    calls.push(JSON.parse(String(init?.body)));
    if(failNextNotice){failNextNotice=false;return new Response(JSON.stringify({ok:false,error_code:502}),{status:502})}
    return new Response(JSON.stringify({ok:true,result:{message_id:1}}),{status:200});
  }) as typeof fetch;
  try{
    const [a]=await sql`insert into p4t.couples(created_by) values (710001) returning id`;
    const [b]=await sql`insert into p4t.couples(created_by) values (710003) returning id`;
    await sql`insert into p4t.users(tg_id,first_name,couple_id,quiet) values (710001,'A',${a.id},false),(710002,'B',${a.id},true),(710003,'C',${b.id},false),(710004,'D',${b.id},false),(710005,'Single',null,false)`;
    async function call(id:number,action='snapshot',fields:Record<string,unknown>={},status=200,from=origin){
      const response=await handleMiniApp(new Request(origin+'/api',{method:'POST',headers:{origin:from,'Content-Type':'application/json'},body:JSON.stringify({initData:signed(id),action,expectedCouple:id<710003?a.id:b.id,...fields})}));
      const value=await response.json();
      if(status!==0)assertEquals(response.status,status,action+': '+JSON.stringify(value));
      return status===0?{status:response.status,value}:value;
    }
    const create=(action:string,record:Record<string,unknown>,requestId=crypto.randomUUID())=>({record,requestId});
    const unsupported=await handleMiniApp(new Request(origin+'/api',{method:'POST',headers:{origin,'Content-Type':'text/plain'},body:'{}'}));
    assertEquals(unsupported.status,415);
    const huge=await handleMiniApp(new Request(origin+'/api',{method:'POST',headers:{origin,'Content-Type':'application/json'},body:JSON.stringify({padding:'я'.repeat(20000)})}));
    assertEquals(huge.status,413);
    const invalid=await handleMiniApp(new Request(origin+'/api',{method:'POST',headers:{origin,'Content-Type':'application/json'},body:'{' }));
    assertEquals(invalid.status,400);
    const releaseOrigin='https://app9173280998.tgcloud.ai';
    Deno.env.delete('MINIAPP_ORIGIN');
    try{
      const cors=await handleMiniApp(new Request(releaseOrigin+'/api',{method:'OPTIONS',headers:{origin:releaseOrigin}}));
      assertEquals(cors.status,204);assertEquals(cors.headers.get('access-control-allow-origin'),releaseOrigin);
      const rejected=await handleMiniApp(new Request(releaseOrigin+'/api',{method:'OPTIONS',headers:{origin:'https://foreign.test'}}));
      assertEquals(rejected.status,403);
    }finally{Deno.env.set('MINIAPP_ORIGIN',origin)}
    await call(710001,'snapshot',{},403,'https://foreign.test');
    await call(710001,'snapshot',{initData:'bad'},401);
    assertEquals((await call(710005)).state,'no_pair');
    let snap=await call(710001);
    const date=snap.pair.today;
    const event=create('create_event',{kind:'date',title:'Dinner',date,time:'19:30',place:'Cafe'});
    const before=calls.length;
    const [s1,s2]=await Promise.all([call(710001,'create_event',event),call(710001,'create_event',event)]);
    assertEquals(s1.events.length,1);assertEquals(s2.events.length,1);assertEquals(calls.length,before);
    assertEquals([s1.notification,s2.notification].filter(x=>x==='queued').length,1);
    assertEquals((await sql`select count(*)::int as n from p4t.reminder_deliveries where couple_id=${a.id}`)[0].n,1);
    assertEquals(await deliverPending(),1);
    assertEquals(calls.length,before+1);
    assertEquals(calls.at(-1).chat_id,710002);assertEquals(calls.at(-1).disable_notification,true);
    await call(710001,'create_event',{...event,record:{...event.record,title:'Changed'}},409);
    await call(710001,'create_event',{...event,expectedCouple:b.id},409);
    assertEquals((await call(710003)).events.length,0);
    const ownReceipts=await inCouple(a.id,tx=>tx`select request_id from p4t.miniapp_requests`,710001) as any[];
    const partnerReceipts=await inCouple(a.id,tx=>tx`select request_id from p4t.miniapp_requests`,710002) as any[];
    const foreignReceipts=await inCouple(b.id,tx=>tx`select request_id from p4t.miniapp_requests`,710003) as any[];
    assertEquals(ownReceipts.length,1);assertEquals(partnerReceipts.length,0);assertEquals(foreignReceipts.length,0);
    for(const role of ['anon','authenticated','service_role']){
      const [grant]=await sql`select has_table_privilege(${role},'p4t.miniapp_requests','SELECT') as allowed`;
      assertEquals(grant.allowed,false);
    }
    const e=s1.events[0];
    const edit={id:e.id,version:e.version,title:'New dinner',date,time:'20:00',place:'Cafe',note:'test'};
    await call(710003,'edit_event',{event:edit},409);
    snap=await call(710002,'edit_event',{event:edit});
    await call(710001,'edit_event',{event:edit},409);
    assertEquals(snap.events[0].title,'New dinner');
    snap=await call(710001,'create_goal',create('create_goal',{title:'Trip',target:'100.25',emoji:'🎯'}));
    let g=snap.goals[0];
    const deposit={id:g.id,version:g.version,amount:'100.25',comment:'test'};
    const balances=await Promise.all([call(710001,'contribution',{goal:deposit},0),call(710002,'contribution',{goal:deposit},0)]);
    assertEquals(balances.map(x=>x.status).sort(),[200,409]);
    snap=balances.find(x=>x.status===200).value;assertEquals(Number(snap.goals[0].saved),100.25);
    await call(710001,'contribution',{goal:deposit},409);
    g=snap.goals[0];
    await call(710002,'contribution',{goal:{id:g.id,version:g.version,amount:'-100.26'}},400);
    assert((await sql`select achieved_at from p4t.goals where id=${g.id}`)[0].achieved_at);
    snap=await call(710002,'contribution',{goal:{id:g.id,version:g.version,amount:'-0.01'}});
    g=snap.goals[0];assertEquals(Number(g.saved),100.24);assertEquals(g.history.length,2);
    assertEquals((await sql`select achieved_at from p4t.goals where id=${g.id}`)[0].achieved_at,null);
    await call(710001,'delete_goal',{record:{id:g.id,version:g.version,confirm:true}},409);
    snap=await call(710001,'goal_archive',{record:{id:g.id,version:g.version,archived:true}});
    g=snap.goals[0];assertEquals(g.archived,true);assertEquals(g.history.length,2);
    await call(710003,'delete_goal',{record:{id:g.id,version:g.version,confirm:true}},409);
    snap=await call(710001,'delete_goal',{record:{id:g.id,version:g.version,confirm:true}});
    assertEquals(snap.goals.length,0);
    assertEquals((await sql`select count(*)::int as n from p4t.contributions where goal_id=${g.id}`)[0].n,0);
    await deliverPending(100);
    failNextNotice=true;
    const park=create('create_wish',{title:'Park',category:'walk'});
    snap=await call(710001,'create_wish',park);
    assertEquals(snap.notification,'queued');
    assertEquals(await deliverPending(),0);
    const [pending]=await sql`select id,status,attempts from p4t.reminder_deliveries where couple_id=${a.id} and status='pending'`;
    assert(pending);assertEquals(Number(pending.attempts),1);
    const afterFailure=calls.length;
    snap=await call(710001,'create_wish',park);
    assertEquals(snap.notification,undefined);assertEquals(calls.length,afterFailure);assertEquals(snap.wishes.length,1);
    await sql`update p4t.reminder_deliveries set next_attempt_at=now()-interval '1 minute' where id=${pending.id}`;
    assertEquals(await deliverPending(),1);
    assertEquals(calls.length,afterFailure+1);
    assertEquals((await sql`select status from p4t.reminder_deliveries where id=${pending.id}`)[0].status,'sent');
    let w=snap.wishes[0];
    snap=await call(710002,'wish_status',{record:{id:w.id,version:w.version,done:true}});
    w=snap.wishes[0];assert(w.done_at);
    await call(710001,'delete_wish',{record:{id:w.id,version:w.version,confirm:false}},400);
    snap=await call(710001,'delete_wish',{record:{id:w.id,version:w.version,confirm:true}});assertEquals(snap.wishes.length,0);
    snap=await call(710001,'create_gift',create('create_gift',{title:'Book',price:'12.50',priority:'2',category:'other',occasion:'any',url:'https://example.com/book'}));
    assertEquals(snap.gifts[0].url,'https://example.com/book');
    await deliverPending(100);
    let gift=snap.gifts[0];const mark=calls.length;
    const queuedBefore=(await sql`select count(*)::int as n from p4t.reminder_deliveries where couple_id=${a.id}`)[0].n;
    await call(710001,'gift_status',{record:{id:gift.id,version:gift.version,status:'picked',planVersion:null}},409);
    await call(710003,'gift_status',{record:{id:gift.id,version:gift.version,status:'picked',planVersion:null}},409);
    await call(710002,'delete_gift',{record:{id:gift.id,version:gift.version,confirm:true}},409);
    snap=await call(710002,'gift_status',{record:{id:gift.id,version:gift.version,status:'picked',planVersion:null}});
    gift=snap.gifts[0];assertEquals(gift.my_plan,'picked');
    const owner=await call(710001);assertEquals(owner.gifts[0].my_plan,null);assertEquals(owner.gifts[0].plan_version,null);
    snap=await call(710002,'gift_status',{record:{id:gift.id,version:gift.version,status:'bought',planVersion:gift.plan_version}});
    gift=snap.gifts[0];assertEquals(gift.my_plan,'bought');
    snap=await call(710002,'gift_status',{record:{id:gift.id,version:gift.version,status:'given',planVersion:gift.plan_version}});
    assert(snap.gifts[0].received_at);assert((await call(710001)).gifts[0].received_at);assertEquals(await deliverPending(100),0);
    assertEquals(calls.length,mark,'all gift status changes silent');
    assertEquals((await sql`select count(*)::int as n from p4t.reminder_deliveries where couple_id=${a.id}`)[0].n,queuedBefore);
    snap=await call(710001);
    const settings={scope:'personal',version:snap.me.version,name:'New name',quiet:true,news:false,widgets:false};
    snap=await call(710001,'settings',{settings});assertEquals(snap.me.name,'New name');
    await call(710001,'settings',{settings},409);
    snap=await call(710001,'settings',{settings:{scope:'pair',version:snap.pair.version,tz:'UTC',currency:'€',hour:12,days:[7,1,0]}});
    assertEquals(snap.pair.currency,'€');assertEquals((await call(710002)).pair.remind_hour,12);
    const finalEvent=snap.events[0];
    await call(710003,'delete_event',{record:{id:finalEvent.id,version:finalEvent.delete_version,confirm:true}},409);
    snap=await call(710001,'delete_event',{record:{id:finalEvent.id,version:finalEvent.delete_version,confirm:true}});
    assertEquals(snap.events.length,0);
  }finally{globalThis.fetch=oldFetch;await closeDb()}
}});
