// Goal changes: only validated fields, no client-provided user/couple scope.
export type GoalChange =
  | {type:'edit_goal'; id:string; version:string; title:string; target:string; deadline:string|null}
  | {type:'contribution'; id:string; version:string; amount:string; comment:string|null};
function text(value:unknown,max:number,optional=false):string|null {
  if(optional && (value===undefined||value===null||value===''))return null;
  if(typeof value!=='string')throw Error('invalid');
  const s=value.trim();
  if(s.includes('\0')||[...s].length>max||(!optional&&!s))throw Error('invalid');
  return s||null;
}
function amount(value:unknown,signed:boolean):string {
  const s=text(value,15)!;
  if(!/^-?(?:0|[1-9]\d{0,10})(?:\.\d{1,2})?$/.test(s)||(!signed&&s.startsWith('-'))||Number(s)===0)throw Error('invalid');
  return s;
}
export function parseGoalChange(type:unknown,value:unknown):GoalChange|null {
  if(!value||typeof value!=='object')return null;
  try {
    const v=value as Record<string,unknown>,id=text(v.id,19)!,version=text(v.version,10)!;
    if(!/^[1-9]\d{0,18}$/.test(id)||BigInt(id)>9223372036854775807n||!/^\d{1,10}$/.test(version)||BigInt(version)>4294967295n)return null;
    if(type==='contribution')return {type,id,version,amount:amount(v.amount,true),comment:text(v.comment,200,true)};
    if(type==='edit_goal'){
      const deadline=text(v.deadline,10,true);
      if(deadline){
        const d=new Date(deadline+'T00:00:00Z'),y=Number(deadline.slice(0,4));
        if(!/^\d{4}-\d{2}-\d{2}$/.test(deadline)||y<1900||y>2200||!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==deadline)return null;
      }
      return {type,id,version,title:text(v.title,80)!,target:amount(v.target,false),deadline};
    }
    return null;
  }catch{return null}
}
