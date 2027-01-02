import { db, Q } from './db.ts';

// Shared aggregate statistics; callers must verify administrator authorization first.
export async function collectStats(sql: Q = db()) {
  const [r] = await sql`
    with td as (select (now() at time zone 'UTC')::date as d),
    cm as (select couple_id, count(*)::int as n, max(last_seen_at) as last from p4t.users where couple_id is not null group by couple_id),
    c as (
      select cp.id, cp.created_at, coalesce(cm.n, 0) as n, cm.last,
        exists (select 1 from p4t.events e where e.couple_id = cp.id) as has_ev,
        exists (select 1 from p4t.goals g where g.couple_id = cp.id) as has_goal,
        exists (select 1 from p4t.contributions x where x.couple_id = cp.id) as has_contr,
        exists (select 1 from p4t.wishes w where w.couple_id = cp.id) as has_wish,
        exists (select 1 from p4t.gifts gf where gf.couple_id = cp.id) as has_gift
      from p4t.couples cp left join cm on cm.couple_id = cp.id
    ),
    ad as (select tg_id, count(*)::int as days from p4t.activity group by tg_id),
    a30 as (select tg_id, count(*)::int as days, sum(hits)::int as hits from p4t.activity, td where day > td.d - 30 group by tg_id)
    select jsonb_build_object(
      'users', (select count(*) from p4t.users),
      'u_new1', (select count(*) from p4t.users where created_at > now() - interval '1 day'),
      'u_new7', (select count(*) from p4t.users where created_at > now() - interval '7 days'),
      'u_new30', (select count(*) from p4t.users where created_at > now() - interval '30 days'),
      'u_paired', (select count(*) from p4t.users where couple_id is not null),
      'u_full', (select coalesce(sum(n), 0) from c where n = 2),
      'u_content', (select coalesce(sum(n), 0) from c where n > 0 and (has_ev or has_goal or has_wish)),
      'blocked', (select count(*) from p4t.users where blocked_at is not null),
      'news_off', (select count(*) from p4t.users where not news),
      'widgets_off', (select count(*) from p4t.users where not widgets),
      'quiet', (select count(*) from p4t.users where quiet),
      'couples', (select count(*) from c),
      'c_full', (select count(*) from c where n = 2),
      'c_wait', (select count(*) from c where n = 1),
      'c_empty', (select count(*) from c where n = 0),
      'c_new7', (select count(*) from c where created_at > now() - interval '7 days'),
      'c_new30', (select count(*) from c where created_at > now() - interval '30 days'),
      'c_act7', (select count(*) from c where n = 2 and last > now() - interval '7 days'),
      'c_cool', (select count(*) from c where n = 2 and last <= now() - interval '7 days' and last > now() - interval '30 days'),
      'c_lost', (select count(*) from c where n = 2 and last <= now() - interval '30 days'),
      'c_used', (select count(*) from c where n = 2 and (has_ev or has_goal or has_wish)),
      'f_ev', (select count(*) from c where n > 0 and has_ev),
      'f_goal', (select count(*) from c where n > 0 and has_goal),
      'f_contr', (select count(*) from c where n > 0 and has_contr),
      'f_wish', (select count(*) from c where n > 0 and has_wish),
      'f_gift', (select count(*) from c where n > 0 and has_gift),
      'c_live', (select count(*) from c where n > 0)
    ) || jsonb_build_object(
      'dau', (select count(*) from p4t.activity, td where day = td.d),
      'wau', (select count(distinct tg_id) from p4t.activity, td where day > td.d - 7),
      'mau', (select count(*) from a30),
      'hits_today', (select coalesce(sum(hits), 0) from p4t.activity, td where day = td.d),
      'hits7', (select coalesce(sum(hits), 0) from p4t.activity, td where day > td.d - 7),
      'avg_days30', (select coalesce(round(avg(days)::numeric, 1), 0) from a30),
      'avg_hits30', (select coalesce(round((sum(hits)::numeric / nullif(sum(days), 0)), 1), 0) from a30),
      'freq_daily', (select count(*) from a30 where days >= 15),
      'freq_weekly', (select count(*) from a30 where days between 4 and 14),
      'freq_rare', (select count(*) from a30 where days between 1 and 3),
      'forgot', (select count(*) from p4t.users u left join ad on ad.tg_id = u.tg_id where u.created_at < now() - interval '3 days' and coalesce(ad.days, 0) <= 1),
      'forgot_base', (select count(*) from p4t.users where created_at < now() - interval '3 days'),
      'ret_base', (select count(*) from p4t.users where created_at between now() - interval '37 days' and now() - interval '7 days'),
      'ret7', (select count(*) from p4t.users u where u.created_at between now() - interval '37 days' and now() - interval '7 days'
                and exists (select 1 from p4t.activity a where a.tg_id = u.tg_id and a.day >= (u.created_at at time zone 'UTC')::date + 7))
    ) || jsonb_build_object(
      'n_events', (select count(*) from p4t.events),
      'n_events_new7', (select count(*) from p4t.events where created_at > now() - interval '7 days'),
      'n_goals', (select count(*) from p4t.goals),
      'n_goals_done', (select count(*) from p4t.goals where achieved_at is not null),
      'n_contr', (select count(*) from p4t.contributions),
      'n_contr_new7', (select count(*) from p4t.contributions where created_at > now() - interval '7 days'),
      'n_wishes', (select count(*) from p4t.wishes),
      'n_wishes_done', (select count(*) from p4t.wishes where done_at is not null),
      -- только общее число желаний и подаренных; тайные отметки дарителей в статистику не попадают
      'n_gifts', (select count(*) from p4t.gifts),
      'n_gifts_given', (select count(*) from p4t.gifts where given_by is not null),
      'n_linked', (select count(*) from p4t.events where goal_id is not null or wish_id is not null),
      'reminders7', (select count(*) from p4t.sent where created_at > now() - interval '7 days'),
      'de', (select to_char(d, 'YYYY-MM-DD') from td),
      'at', to_char(now() at time zone 'UTC', 'DD.MM HH24:MI'),
      'daily', (select json_agg(json_build_array(to_char(g.d, 'DD.MM'), coalesce(x.users, 0), coalesce(x.hits, 0)) order by g.d)
                from td, generate_series(td.d - 13, td.d, interval '1 day') as g(d)
                left join (select day, count(*)::int as users, sum(hits)::int as hits from p4t.activity group by day) x on x.day = g.d::date)
    ) as s`;
  const s = r.s as Record<string, any>;
  for (const k of Object.keys(s)) if (!['daily', 'de', 'at'].includes(k)) s[k] = Number(s[k]);
  return s;
}
