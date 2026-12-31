// Only supported settings; identities and membership are never supplied by this payload.
export const zones=['Europe/Kaliningrad','Europe/Moscow','Europe/Samara','Asia/Yekaterinburg','Asia/Novosibirsk','Asia/Vladivostok','Europe/Minsk','Europe/Kyiv','Asia/Almaty','Europe/Amsterdam','Europe/London','UTC'];
export const currencies=['₽','€','$','₴','Br','₸','zł'];
export function parseSettings(raw:unknown){
  if(!raw||typeof raw!=='object')return null;
  const v=raw as Record<string,unknown>,version=v.version;
  if(typeof version!=='string'||!/^\d{1,10}$/.test(version)||BigInt(version)>4294967295n)return null;
  if(v.scope==='personal'){
    if(typeof v.name!=='string'||typeof v.quiet!=='boolean'||typeof v.news!=='boolean'||typeof v.widgets!=='boolean')return null;
    const name=v.name.replace(/[\p{Cc}\u200b\u200e\u200f\u2028-\u202e\u2060-\u2064]/gu,' ').replace(/\s+/g,' ').trim();
    if([...name].length>32)return null;
    return {scope:'personal',version,name:name||null,quiet:v.quiet,news:v.news,widgets:v.widgets} as const;
  }
  if(v.scope==='pair'){
    if(typeof v.tz!=='string'||!zones.includes(v.tz)||typeof v.currency!=='string'||!currencies.includes(v.currency))return null;
    if(typeof v.hour!=='number'||!Number.isInteger(v.hour)||v.hour<0||v.hour>23)return null;
    if(!Array.isArray(v.days)||v.days.length>31||!v.days.every(d=>Number.isInteger(d)&&d>=0&&d<=30))return null;
    return {scope:'pair',version,tz:v.tz,currency:v.currency,hour:v.hour,days:[...new Set<number>(v.days)].sort((a,b)=>b-a)} as const;
  }
  return null;
}
