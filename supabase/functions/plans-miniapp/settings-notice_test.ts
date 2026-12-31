import { parseSettings } from './settings.ts';
import { notificationText, sendNotice } from './notice.ts';
function eq(a:unknown,b:unknown){if(JSON.stringify(a)!==JSON.stringify(b))throw Error('not equal')}
const personal={scope:'personal',version:'42',name:'  Влад  ',quiet:true,news:false,widgets:true};
const pair={scope:'pair',version:'23',tz:'Europe/Moscow',currency:'₽',hour:10,days:[0,7,1,7]};
Deno.test('personal settings normalization and reset',()=>{eq(parseSettings(personal),{...personal,name:'Влад'});eq(parseSettings({...personal,name:'  '})?.scope,'personal');eq(parseSettings({...personal,name:'а'.repeat(33)}),null);eq(parseSettings({...personal,quiet:'true'}),null)});
Deno.test('pair settings normalize day offsets',()=>{eq(parseSettings(pair),{...pair,days:[7,1,0]});eq(parseSettings({...pair,days:[]}),{...pair,days:[]})});
Deno.test('reject invalid shared settings',()=>{for(const patch of [{tz:'Invalid/Zone'},{currency:'USD'},{hour:24},{hour:1.5},{days:[-1]},{days:[31]},{days:['1']},{version:'4294967296'}])eq(parseSettings({...pair,...patch}),null)});
Deno.test('ignore client identity and membership',()=>eq(parseSettings({...personal,tg_id:42,couple_id:'foreign'}),parseSettings(personal)));
Deno.test('never notify on secret gift status or duplicate creation',()=>{for(const status of ['picked','bought','clear',undefined])eq(notificationText('gift_status',false,status),null);for(const action of ['create_event','create_goal','create_wish','create_gift']){eq(notificationText(action,false),null);eq(typeof notificationText(action,true),'string')}eq(typeof notificationText('gift_status',false,'given'),'string');eq(notificationText('unknown',true),null);eq(notificationText('edit_gift',false),null)});
Deno.test('delivery honors quiet mode and uses plain text',async()=>{const transport:typeof fetch=async (_url,init)=>{const body=JSON.parse(String(init?.body));eq(body.chat_id,'42');eq(body.disable_notification,true);eq(body.parse_mode,undefined);return new Response(JSON.stringify({ok:true}),{status:200})};eq(await sendNotice('fake','42',true,'test',transport),true)});
Deno.test('delivery failure does not throw',async()=>{eq(await sendNotice('fake','42',false,'test',async()=>{throw Error('network')}),false);eq(await sendNotice('fake','42',false,'test',async()=>new Response(JSON.stringify({ok:false}),{status:429})),false)});
