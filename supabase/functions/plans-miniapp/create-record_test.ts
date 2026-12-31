import { parseCreate, fingerprint } from './create-record.ts';
const req='12345678-1234-4123-8123-123456789abc';
function ok(value:unknown){if(!value)throw Error('assertion failed')}
function eq(a:unknown,b:unknown){if(JSON.stringify(a)!==JSON.stringify(b))throw Error('not equal')}
const event={kind:'birthday',who:'me',title:' День рождения ',date:'2028-02-29'};
const goal={title:'Машина',target:'2500000.25',deadline:'2027-04-01',emoji:'🚗'};
const wish={title:'Кафе',category:'cafe',note:'В центре'};
const gift={title:'Наушники',price:'15000',priority:'1',category:'tech',occasion:'any',url:'https://example.com/item'};
Deno.test('accept four record types',()=>{for(const [action,v] of [['create_event',event],['create_goal',goal],['create_wish',wish],['create_gift',gift]] as const)ok(parseCreate(action,v,req))});
Deno.test('invalid request ID, action and body',()=>{eq(parseCreate('create_event',event,'x'),null);eq(parseCreate('other',event,req),null);eq(parseCreate('create_goal',null,req),null)});
Deno.test('event dates and kinds',()=>{for(const patch of [{date:'2027-02-29'},{date:'2201-01-01'},{kind:'other'},{who:'stranger'},{kind:'date',time:'25:00'}])eq(parseCreate('create_event',{...event,...patch},req),null)});
Deno.test('amounts and deadline',()=>{for(const patch of [{target:'0'},{target:'-1'},{target:'1e4'},{target:'1.123'},{target:1},{deadline:'2027-04-31'}])eq(parseCreate('create_goal',{...goal,...patch},req),null)});
Deno.test('gift input and URLs',()=>{for(const patch of [{priority:'4'},{url:'javascript:alert(1)'},{url:'https://u:p@example.com'},{url:'https://example.com/a b'},{category:'food'}])eq(parseCreate('create_gift',{...gift,...patch},req),null)});
Deno.test('scope is ignored and fingerprint is stable',async()=>{const a=parseCreate('create_gift',gift,req),b=parseCreate('create_gift',{...gift,owner_id:'999',couple_id:'foreign'},req);eq(a,b);eq(await fingerprint(a),await fingerprint(b));ok(await fingerprint(a)!==await fingerprint(parseCreate('create_gift',{...gift,title:'Другое'},req)))});
