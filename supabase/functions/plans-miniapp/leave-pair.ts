import {db,Q} from '../plans-for-two/db.ts';

// Membership and destructive cleanup use one transaction, independent of the
// normal snapshot. The user must confirm the exact membership they saw.
export async function leavePair(id:number,input:Record<string,unknown>){
  const cid=input.expectedCouple,expected=input.expectedMembers;
  if(input.confirm!==true||typeof cid!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(cid)||
    !Array.isArray(expected)||expected.length<1||expected.length>2||expected.some(x=>typeof x!=='string'||!/^[1-9]\d{0,18}$/.test(x))||
    new Set(expected).size!==expected.length||!expected.includes(String(id))||input.deleteAll!==(expected.length===1))return {status:400,body:{error:'invalid_confirmation'}};
  const result=await db().begin(async(tx:Q)=>{
    const [own]=await tx`select tg_id from p4t.users where tg_id=${id} and couple_id=${cid}`;
    if(!own)return false;
    const [pair]=await tx`select id from p4t.couples where id=${cid} for update`;
    if(!pair)return false;
    const members=await tx`select tg_id::text as id from p4t.users where couple_id=${cid} order by tg_id for update`;
    if(!pair||!members.some((m:{id:string})=>m.id===String(id))||members.length!==expected.length||members.some((m:{id:string})=>!expected.includes(m.id)))return false;
    const updated=await tx`update p4t.users set couple_id=null,state=null,cards='{}',updated_at=now() where tg_id=${id} and couple_id=${cid} returning tg_id`;
    if(!updated.length)return false;
    await tx`delete from p4t.gifts where couple_id=${cid} and owner_id=${id}`;
    await tx`delete from p4t.gift_plans where couple_id=${cid} and giver_id=${id}`;
    await tx`update p4t.events set person_id=null,updated_at=clock_timestamp() where couple_id=${cid} and person_id=${id}`;
    const partner=members.find((m:{id:string})=>m.id!==String(id));
    if(!partner){await tx`delete from p4t.couples where id=${cid}`;}
    else{
      await tx`update p4t.couples set invite_code=null,invite_expires_at=null where id=${cid}`;
      const key='miniapp:leave:'+crypto.randomUUID();
      await tx`insert into p4t.reminder_deliveries(couple_id,reminder_key,tg_id,body) values(${cid},${key},${partner.id},'🚪 Партнёр вышел из пары. Общие данные остались у тебя. Пригласить партнёра снова — /addpart.')`;
    }
    return true;
  });
  return result?{status:200,body:{state:'no_pair'}}:{status:409,body:{error:'membership_changed'}};
}
