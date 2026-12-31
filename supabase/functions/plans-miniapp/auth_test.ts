import { verifyInitData } from './auth.ts';
import { createHmac } from 'node:crypto';
const token='123456:synthetic-test-token', now=1798740000;
function signed(id=123, time=now) {
  const values = {auth_date:String(time),query_id:'test',user:JSON.stringify({id,first_name:'Test'})};
  const check=Object.entries(values).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>k+'='+v).join('\n');
  const secret=createHmac('sha256','WebAppData').update(token).digest();
  return new URLSearchParams({...values,hash:createHmac('sha256',secret).update(check).digest('hex')}).toString();
}
function eq(actual:unknown,expected:unknown){if(actual!==expected)throw new Error('unexpected auth result');}
Deno.test('valid signed user',async()=>eq(await verifyInitData(signed(),token,now),123));
Deno.test('tampered user',async()=>{const p=new URLSearchParams(signed());p.set('user','{"id":456}');eq(await verifyInitData(p.toString(),token,now),null)});
Deno.test('expired',async()=>eq(await verifyInitData(signed(123,now-3601),token,now),null));
Deno.test('future',async()=>eq(await verifyInitData(signed(123,now+31),token,now),null));
Deno.test('duplicate key',async()=>eq(await verifyInitData(signed()+'&auth_date='+now,token,now),null));
Deno.test('wrong token',async()=>eq(await verifyInitData(signed(),'different',now),null));
Deno.test('missing data',async()=>eq(await verifyInitData('',token,now),null));
Deno.test('invalid user id',async()=>eq(await verifyInitData(signed(-1),token,now),null));
