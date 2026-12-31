-- Mini App request receipts. Keep receipts until the pair is removed; do not expire replay protection.
-- One receipt and one business write in the same transaction.
begin;
create table p4t.miniapp_requests (
  couple_id uuid not null references p4t.couples(id) on delete cascade,
  user_id bigint not null,
  request_id uuid not null,
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  primary key (couple_id,user_id,request_id)
);
alter table p4t.miniapp_requests enable row level security;
revoke all on p4t.miniapp_requests from public, anon, authenticated, service_role;
grant select,insert on p4t.miniapp_requests to p4t_app;
create policy miniapp_requests_read on p4t.miniapp_requests for select to p4t_app
using (couple_id=p4t.cur() and user_id=p4t.me());
create policy miniapp_requests_insert on p4t.miniapp_requests for insert to p4t_app
with check (couple_id=p4t.cur() and user_id=p4t.me());
commit;
