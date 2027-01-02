import { parseCreate } from './create-record.ts';

const validationId='00000000-0000-4000-8000-000000000000';
const validVersion=(v:unknown):v is string=>typeof v==='string' && /^\d{1,10}$/.test(v) && BigInt(v)<=4294967295n;
export function parseRecordChange(action:unknown, raw:unknown) {
  if(!raw||typeof raw!=='object')return null;
  const v=raw as Record<string,unknown>,id=v.id,version=v.version;
  if(typeof id!=='string'||!/^[1-9]\d{0,18}$/.test(id)||BigInt(id)>9223372036854775807n||!validVersion(version))return null;
  if(action==='delete_event'||action==='delete_goal'||action==='delete_wish'||action==='delete_gift'){
    if(v.confirm!==true)return null;
    return {action,id,version} as const;
  }
  if(action==='edit_wish'){
    const record=parseCreate('create_wish',v,validationId);
    if(!record||record.action!=='create_wish')return null;
    return {action,id,version,title:record.title,category:record.category,note:record.note} as const;
  }
  if(action==='edit_gift'){
    const record=parseCreate('create_gift',v,validationId);
    if(!record||record.action!=='create_gift')return null;
    return {action,id,version,title:record.title,price:record.price,priority:record.priority,url:record.url,note:record.note,category:record.category,occasion:record.occasion} as const;
  }
  if(action==='wish_status' && typeof v.done==='boolean')return {action,id,version,done:v.done} as const;
  if(action==='goal_archive' && typeof v.archived==='boolean')return {action,id,version,archived:v.archived} as const;
  if(action==='gift_received'&&typeof v.received==='boolean'&&v.confirm===true)return {action,id,version,received:v.received} as const;
  if(action==='gift_reminder'){
    const planVersion=v.planVersion,date=v.date;
    if(!validVersion(planVersion))return null;
    if(date!==null){
      if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))return null;
      const d=new Date(date+'T00:00:00Z');
      if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==date||date<'1900-01-01'||date>'2200-12-31')return null;
    }
    return {action,id,version,planVersion,date:date as string|null} as const;
  }
  if(action==='gift_status'){
    const status=v.status,planVersion=v.planVersion;
    if(status!=='picked'&&status!=='bought'&&status!=='given'&&status!=='clear')return null;
    if(planVersion!==null&&!validVersion(planVersion))return null;
    return {action,id,version,status,planVersion} as const;
  }
  return null;
}
