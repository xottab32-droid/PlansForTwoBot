import { db } from '../plans-for-two/db.ts';

// Only authenticated calls. Store no request payload, action name, error text,
// Telegram token, IP or other identifying details in the aggregate metrics.
export async function recordMiniAppTelemetry(id:number,status:number,elapsedMs:number,usage:boolean){
  const elapsed=Math.max(0,Math.min(600000,Math.round(elapsedMs)));
  const clientError=status>=400&&status<500?1:0,serverError=status>=500?1:0;
  try{
    await db()`with t as (select (now() at time zone 'UTC')::date as day),
      metrics as (
        insert into p4t.miniapp_metrics as m(day,requests,client_errors,server_errors,elapsed_ms)
        select day,1,${clientError},${serverError},${elapsed} from t
        on conflict(day) do update set requests=m.requests+1,client_errors=m.client_errors+excluded.client_errors,
          server_errors=m.server_errors+excluded.server_errors,elapsed_ms=m.elapsed_ms+excluded.elapsed_ms
        returning day
      )
      insert into p4t.miniapp_activity as a(tg_id,day,hits)
      select u.tg_id,metrics.day,1 from metrics cross join p4t.users u
      where u.tg_id=${id} and ${usage && status===200}
      on conflict(tg_id,day) do update set hits=a.hits+1`;
  }catch{
    // Telemetry must not turn a successful business write into a failed response.
    console.error('miniapp_telemetry_unavailable');
  }
}
