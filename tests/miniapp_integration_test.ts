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
    if(String(input)==='https://api.telegram.org/bot'+token+'/getWebhookInfo')return new Response(JSON.stringify({ok:true,result:{url:'https://example.test/secret',pending_update_count:0}}));
    const method=String(input).split('/').at(-1);
    if(['sendPhoto','sendVideo','sendDocument'].includes(method??'')){
      assert(init?.body instanceof FormData);assertEquals(init.body.get('chat_id'),'710005');
      calls.push({media:method,caption:init.body.get('caption')});
    }else{assertEquals(String(input),'https://api.telegram.org/bot'+token+'/sendMessage');calls.push(JSON.parse(String(init?.body)));}
    if(failNextNotice){failNextNotice=false;return new Response(JSON.stringify({ok:false,error_code:502}),{status:502})}
    return new Response(JSON.stringify({ok:true,result:{message_id:calls.length}}),{status:200});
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
    const releaseOrigin='https://app9173280998.tgcloud.ai',pagesOrigin='https://xottab32-droid.github.io';
    Deno.env.delete('MINIAPP_ORIGIN');
    try{
      for(const from of [releaseOrigin,pagesOrigin]){
        const cors=await handleMiniApp(new Request(from+'/api',{method:'OPTIONS',headers:{origin:from}}));
        assertEquals(cors.status,204);assertEquals(cors.headers.get('access-control-allow-origin'),from);
        assertEquals(cors.headers.get('vary'),'Origin');
        await call(710001,'snapshot',{initData:'bad'},401,from);
      }
      for(const from of ['https://foreign.test',pagesOrigin+'.evil.test','http://xottab32-droid.github.io',pagesOrigin+'/PlansForTwoBot','null']){
        const rejected=await handleMiniApp(new Request(pagesOrigin+'/api',{method:'OPTIONS',headers:{origin:from}}));
        assertEquals(rejected.status,403);
        assertEquals(rejected.headers.get('access-control-allow-origin'),null);
      }
      Deno.env.set('MINIAPP_ORIGIN',releaseOrigin);
      const legacyOverride=await handleMiniApp(new Request(pagesOrigin+'/api',{method:'OPTIONS',headers:{origin:pagesOrigin}}));
      assertEquals(legacyOverride.status,204);
    }finally{Deno.env.set('MINIAPP_ORIGIN',origin)}
    await call(710001,'snapshot',{},403,pagesOrigin);
    await call(710001,'snapshot',{},403,'https://foreign.test');
    await call(710001,'snapshot',{initData:'bad'},401);
    assertEquals((await call(710005)).state,'no_pair');
    await sql`update p4t.config set value='710005' where key='admin_ids'`;
    assertEquals((await call(710001)).isAdmin,false);
    await call(710001,'admin_stats',{isAdmin:true,id:710005},403);
    await call(710005,'admin_stats',{initData:'bad'},401);
    assertEquals((await call(710005)).isAdmin,true);
    const adminStats=await call(710005,'admin_stats');
    assertEquals(adminStats.state,'admin_stats');
    assertEquals(adminStats.stats.users,5);
    assertEquals(adminStats.stats.couples,2);
    assertEquals(adminStats.stats.daily.length,14);
    assertEquals(adminStats.overview.webhook.configured,true);
    assertEquals(adminStats.overview.activity.dau,2);
    assertEquals(Number(adminStats.overview.activity.hits_today),3);
    for(const role of ['anon','authenticated','service_role','p4t_app'])for(const table of ['miniapp_activity','miniapp_metrics']){
      const [grant]=await sql`select has_table_privilege(${role},${'p4t.'+table},'SELECT') as allowed`;
      assertEquals(grant.allowed,false);
    }
    assert(!JSON.stringify(adminStats).includes('example.test'));
    await call(710001,'admin_broadcast_preview',{segment:'all',text:'test'},403);
    const preview=await call(710005,'admin_broadcast_preview',{segment:'all',text:'test broadcast'});
    assertEquals(preview.count,4);
    assertEquals(calls.at(-1).chat_id,710005);
    const drift=await call(710005,'admin_broadcast_preview',{segment:'all',text:'audience changes'});
    await sql`update p4t.users set news=false where tg_id=710004`;
    await call(710005,'admin_broadcast_send',{payload:drift.payload,signature:drift.signature},409);
    await sql`update p4t.users set news=true where tg_id=710004`;
    await call(710005,'admin_broadcast_send',{payload:preview.payload,signature:'0'.repeat(64)},403);
    const sent=await call(710005,'admin_broadcast_send',{payload:preview.payload,signature:preview.signature});
    const repeated=await call(710005,'admin_broadcast_send',{payload:preview.payload,signature:preview.signature});
    assertEquals(sent.id,repeated.id);
    assertEquals((await sql`select count(*)::int as n from p4t.broadcast_recipients where broadcast_id=${sent.id}`)[0].n,4);
    await call(710005,'admin_broadcast_cancel',{id:sent.id,confirm:true});
    assertEquals((await sql`select status from p4t.broadcasts where id=${sent.id}`)[0].status,'canceled');
    failNextNotice=true;
    await call(710005,'admin_broadcast_preview',{segment:'all',text:'failed preview'},500);
    const health=(await call(710005,'admin_stats')).overview.apiMetrics;
    assertEquals(Number(health.server_errors_today),1);
    assert(Number(health.client_errors_today)>=3);
    assert(Number(health.requests_today)>0);
    assert(!JSON.stringify(adminStats).includes('710005'));
    await sql`update p4t.config set value='' where key='admin_ids'`;
    await call(710005,'admin_stats',{},403);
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
    assertEquals(snap.savingsMonthly.length,12);assertEquals(Number(snap.savingsMonthly.at(-1).balance),100.24);
    assertEquals(Number(snap.savingsMonthly.at(-1).net),100.24);
    assertEquals(g.savingsMonthly.length,12);
    assertEquals(Number(g.savingsMonthly.at(-1).balance),100.24);
    assertEquals(Number(g.savingsMonthly.at(-1).net),100.24);
    // Contributions predating the visible chart carry into its opening balance.
    await sql`update p4t.contributions set created_at=now()-interval '13 months' where goal_id=${g.id} and amount>0`;
    snap=await call(710001);g=snap.goals[0];
    assertEquals(Number(snap.savingsMonthly[0].balance),100.25);
    assertEquals(Number(snap.savingsMonthly.at(-1).balance),100.24);
    assertEquals(Number(snap.savingsMonthly.at(-1).net),-0.01);
    assertEquals(Number(g.savingsMonthly[0].balance),100.25);
    assertEquals(Number(g.savingsMonthly.at(-1).balance),100.24);
    assertEquals(Number(g.savingsMonthly.at(-1).net),-0.01);
    assertEquals((await call(710003)).goals.length,0);
    assertEquals(Number((await call(710003)).savingsMonthly.at(-1).balance),0);
    assertEquals((await sql`select achieved_at from p4t.goals where id=${g.id}`)[0].achieved_at,null);
    await call(710001,'delete_goal',{record:{id:g.id,version:g.version,confirm:true}},409);
    snap=await call(710001,'goal_archive',{record:{id:g.id,version:g.version,archived:true}});
    g=snap.goals[0];assertEquals(g.archived,true);assertEquals(g.history.length,2);
    assertEquals(Number(snap.savingsMonthly.at(-1).balance),0);
    assertEquals(Number(g.savingsMonthly.at(-1).balance),100.24);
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
    // Goal scheduling: exact balance, pair scope, receipt retry and linked event.
    snap=await call(710001,'create_goal',create('create_goal',{title:'Plan trip',target:'100',emoji:'✈️'}));
    let plannedGoal=snap.goals.find((x:any)=>x.title==='Plan trip');
    const eventRequest=create('create_event',{kind:'trip',title:'Trip planned',date:snap.pair.today,goalId:plannedGoal.id});
    await call(710001,'create_event',eventRequest,409);
    await call(710003,'create_event',eventRequest,409);
    snap=await call(710001,'contribution',{goal:{id:plannedGoal.id,version:plannedGoal.version,amount:'100'}});
    snap=await call(710001,'create_event',eventRequest);
    assertEquals(snap.events.filter((x:any)=>x.goal_id===plannedGoal.id).length,1);
    snap=await call(710001,'create_event',eventRequest);
    assertEquals(snap.events.filter((x:any)=>x.goal_id===plannedGoal.id).length,1);
    // Owner's received flag and private reminder: never expose the plan to the owner.
    snap=await call(710001,'create_gift',create('create_gift',{title:'Private test',priority:'2',category:'other',occasion:'any'}));
    let privateGift=snap.gifts.find((x:any)=>x.title==='Private test');
    snap=await call(710002,'gift_status',{record:{id:privateGift.id,version:privateGift.version,status:'picked',planVersion:null}});
    privateGift=snap.gifts.find((x:any)=>x.title==='Private test');
    const reminder={id:privateGift.id,version:privateGift.version,planVersion:privateGift.plan_version,date:snap.pair.today};
    await call(710001,'gift_reminder',{record:reminder},409);
    await call(710003,'gift_reminder',{record:reminder},409);
    snap=await call(710002,'gift_reminder',{record:reminder});
    privateGift=snap.gifts.find((x:any)=>x.title==='Private test');assertEquals(privateGift.my_remind_on,snap.pair.today);
    await call(710002,'gift_reminder',{record:reminder},409);
    let ownerGift=(await call(710001)).gifts.find((x:any)=>x.id===privateGift.id);
    assertEquals(ownerGift.my_remind_on,null);assertEquals(ownerGift.my_plan,null);
    snap=await call(710002,'gift_reminder',{record:{...reminder,planVersion:privateGift.plan_version,date:null}});
    privateGift=snap.gifts.find((x:any)=>x.title==='Private test');assertEquals(privateGift.my_remind_on,null);
    snap=await call(710002,'gift_reminder',{record:{...reminder,planVersion:privateGift.plan_version}});
    await call(710002,'gift_received',{record:{id:ownerGift.id,version:ownerGift.version,received:true,confirm:true}},409);
    await call(710003,'gift_received',{record:{id:ownerGift.id,version:ownerGift.version,received:true,confirm:true}},409);
    snap=await call(710001,'gift_received',{record:{id:ownerGift.id,version:ownerGift.version,received:true,confirm:true}});
    ownerGift=snap.gifts.find((x:any)=>x.id===ownerGift.id);assert(ownerGift.received_at);assertEquals(ownerGift.my_plan,null);assertEquals(ownerGift.my_remind_on,null);
    assertEquals((await sql`select count(*)::int as n from p4t.gift_plans where gift_id=${ownerGift.id}`)[0].n,0);
    const notices=await sql`select tg_id::text,reminder_key from p4t.reminder_deliveries where couple_id=${a.id} and reminder_key like 'grem:received:%'`;
    assertEquals(notices.length,1);assertEquals(notices[0].tg_id,'710002');
    const ownerNotices=await inCouple(a.id,async tx=>(await tx`select id from p4t.reminder_deliveries where reminder_key like 'grem:received:%'`) as {id:number}[],710001);
    assertEquals(ownerNotices.length,0);
    snap=await call(710001,'gift_received',{record:{id:ownerGift.id,version:ownerGift.version,received:false,confirm:true}});
    assertEquals(snap.gifts.find((x:any)=>x.id===ownerGift.id).received_at,null);
    // Media preview only to admin; signed existing confirmation handles queue/retries.
    async function media(actor:number,kind:string,file:File){
      const form=new FormData();form.set('segment','all');form.set('kind',kind);form.set('caption','test media');form.set('file',file);
      const res=await handleMiniApp(new Request(origin+'/api',{method:'POST',headers:{origin,'X-MiniApp-Init-Data':signed(actor)},body:form}));
      return {status:res.status,value:await res.json()};
    }
    const preflight=await handleMiniApp(new Request(origin+'/api',{method:'OPTIONS',headers:{origin,'Access-Control-Request-Headers':'x-miniapp-init-data'}}));
    assertEquals(preflight.status,204);assert(preflight.headers.get('access-control-allow-headers')?.toLowerCase().includes('x-miniapp-init-data'));
    const unauthenticated=await handleMiniApp(new Request(origin+'/api',{method:'POST',headers:{origin},body:new FormData()}));assertEquals(unauthenticated.status,401);
    // Previous admin checks deliberately revoked the allowlist. Restore only the test admin.
    await sql`update p4t.config set value='710005' where key='admin_ids'`;
    const beforeMedia=calls.length;
    const sample=new File([new Uint8Array([1,2,3])],'sample.pdf',{type:'application/pdf'});
    assertEquals((await media(710001,'document',sample)).status,403);
    assertEquals((await media(710005,'photo',sample)).status,400);
    assertEquals((await media(710005,'document',new File([new Uint8Array(8*1024*1024+65537)],'oversize.pdf',{type:'application/pdf'}))).status,413);
    assertEquals(calls.length,beforeMedia);
    for(const [kind,mime,name] of [['photo','image/png','photo.png'],['video','video/mp4','video.mp4'],['document','application/pdf','doc.pdf']]){
      const preview=await media(710005,kind,new File([new Uint8Array([1,2,3])],name,{type:mime}));
      assertEquals(preview.status,200);assertEquals(preview.value.state,'preview');
      const countBefore=(await sql`select count(*)::int as n from p4t.broadcasts`)[0].n;
      const sent=await call(710005,'admin_broadcast_send',{payload:preview.value.payload,signature:preview.value.signature});
      const repeated=await call(710005,'admin_broadcast_send',{payload:preview.value.payload,signature:preview.value.signature});
      assertEquals(sent.id,repeated.id);assertEquals((await sql`select count(*)::int as n from p4t.broadcasts`)[0].n,countBefore+1);
      await call(710005,'admin_broadcast_cancel',{id:sent.id,confirm:true});
    }
    // Leave: preserve shared data for remaining member, reject stale and foreign scope.
    const expectedMembers=['710001','710002'];
    await call(710001,'leave_pair',{expectedMembers,confirm:false,deleteAll:false},400);
    await call(710001,'leave_pair',{expectedMembers,confirm:true,deleteAll:true},400);
    await call(710001,'leave_pair',{expectedCouple:b.id,expectedMembers,confirm:true,deleteAll:false},409);
    const left=await call(710001,'leave_pair',{expectedMembers,confirm:true,deleteAll:false});
    assertEquals(left.state,'no_pair');assertEquals((await call(710001)).state,'no_pair');
    assertEquals((await call(710002)).goals.some((g:any)=>g.title==='Plan trip'),true);
    assertEquals((await sql`select count(*)::int as n from p4t.gifts where couple_id=${a.id} and owner_id=710001`)[0].n,0);
    await call(710002,'leave_pair',{expectedMembers,confirm:true,deleteAll:false},409);
    await call(710002,'leave_pair',{expectedMembers:['710002'],confirm:true,deleteAll:false},400);
    assertEquals((await call(710002,'leave_pair',{expectedMembers:['710002'],confirm:true,deleteAll:true})).state,'no_pair');
    assertEquals((await sql`select count(*)::int as n from p4t.couples where id=${a.id}`)[0].n,0);
    assertEquals((await call(710003)).state,'ready');
  }finally{globalThis.fetch=oldFetch;await closeDb()}
}});
