// Normalize creation inputs before hashing; never trust owner/couple supplied by client.
export function parseCreate(action:unknown, raw:unknown, request:unknown) {
  if(typeof request!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(request)||!raw||typeof raw!=='object')return null;
  const v=raw as Record<string,unknown>;
  function str(key:string,max:number,optional=false):string|null {
    const x=v[key];
    if(optional&&(x===null||x===undefined))return null;
    if(typeof x!=='string')throw Error('invalid');
    const s=x.trim();
    if(s.includes('\0')||[...s].length>max||(!optional&&!s))throw Error('invalid');
    return s||null;
  }
  function choice(key:string,values:string[]):string {
    const s=str(key,32)!;if(!values.includes(s))throw Error('invalid');return s;
  }
  function date(key:string,optional=false):string|null {
    const s=str(key,10,optional);if(!s)return null;
    const d=new Date(s+'T00:00:00Z'),y=Number(s.slice(0,4));
    if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||y<1900||y>2200||!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==s)throw Error('invalid');
    return s;
  }
  function money(key:string,optional=false):string|null {
    const s=str(key,14,optional);if(!s)return null;
    if(!/^(?:0|[1-9]\d{0,10})(?:\.\d{1,2})?$/.test(s)||Number(s)<=0)throw Error('invalid');
    return s;
  }
  try {
    if(action==='create_event'){
      const kind=choice('kind',['date','birthday','anniversary','relationship','important','trip']);
      const yearly=['birthday','anniversary','relationship'].includes(kind),time=['date','important','trip'].includes(kind)?str('time',5,true):null;
      if(time&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))return null;
      const who=kind==='birthday'?choice('who',['me','partner','other']):'other';
      const goalId=v.goalId;
      if(goalId!==undefined&&(typeof goalId!=='string'||!/^[1-9]\d{0,18}$/.test(goalId)||BigInt(goalId)>9223372036854775807n||yearly))return null;
      return {action,request,kind,yearly,who,title:str('title',100)!,date:date('date')!,time,place:['date','trip'].includes(kind)?str('place',150,true):null,note:str('note',500,true),...(typeof goalId==='string'?{goalId}:{})} as const;
    }
    if(action==='create_goal')return {action,request,title:str('title',80)!,target:money('target')!,deadline:date('deadline',true),emoji:choice('emoji',['🎯','🚗','✈️','🏠','💍','🎁','💻','🛋'])} as const;
    if(action==='create_wish')return {action,request,title:str('title',100)!,category:choice('category',['food','cafe','show','walk','fun','trip','other']),note:str('note',500,true)} as const;
    if(action==='create_gift'){
      const url=str('url',500,true);
      if(url){const parsed=new URL(url);if(!/^https?:\/\/\S+$/.test(url)||!['http:','https:'].includes(parsed.protocol)||parsed.username||parsed.password)return null;}
      return {action,request,title:str('title',100)!,price:money('price',true),priority:Number(choice('priority',['1','2','3'])),url,note:str('note',500,true),category:choice('category',['tech','clothes','beauty','home','experience','other']),occasion:choice('occasion',['any','birthday','anniversary','newyear'])} as const;
    }
  }catch{return null}
  return null;
}
export async function fingerprint(value:unknown):Promise<string>{
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
}
