-- Private telemetry for Mini App. Bot chat activity remains in p4t.activity.
-- No backfill: statistics start when the new API is deployed.
create table p4t.miniapp_activity (
  tg_id bigint not null references p4t.users(tg_id) on delete cascade,
  day date not null,
  hits bigint not null default 1 check (hits > 0),
  primary key (tg_id,day)
);
create index miniapp_activity_day_idx on p4t.miniapp_activity(day);
create table p4t.miniapp_metrics (
  day date primary key,
  requests bigint not null default 0 check (requests >= 0),
  client_errors bigint not null default 0 check (client_errors >= 0),
  server_errors bigint not null default 0 check (server_errors >= 0),
  elapsed_ms bigint not null default 0 check (elapsed_ms >= 0)
);
alter table p4t.miniapp_activity enable row level security;
alter table p4t.miniapp_metrics enable row level security;
revoke all on p4t.miniapp_activity,p4t.miniapp_metrics from public,anon,authenticated,service_role,p4t_app;
-- No Data API grants or policies; access only in trusted backend after initData/admin check.
select cron.schedule('p4t-miniapp-telemetry-retention','17 3 * * *',$job$
  delete from p4t.miniapp_activity where day < (now() at time zone 'UTC')::date - 400;
  delete from p4t.miniapp_metrics where day < (now() at time zone 'UTC')::date - 400;
$job$);
