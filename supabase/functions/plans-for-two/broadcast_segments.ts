import type { Q } from './db.ts';

type Seg = { n: string; hint: string; where: (sql: Q) => unknown };
export const SEGMENTS: Record<string, Seg> = {
  all: { n: 'Все пользователи', hint: 'все, кто запускал бота', where: (sql) => sql`true` },
  full: { n: 'Полные пары', hint: 'оба партнёра в паре', where: (sql) => sql`u.couple_id in (select couple_id from p4t.users where couple_id is not null group by couple_id having count(*) = 2)` },
  waiting: { n: 'Ждут партнёра', hint: 'создали пару, но партнёр не присоединился', where: (sql) => sql`u.couple_id in (select couple_id from p4t.users where couple_id is not null group by couple_id having count(*) = 1)` },
  solo: { n: 'Без пары', hint: 'запустили бота, но не создали пару и не вошли в неё', where: (sql) => sql`u.couple_id is null` },
  empty: { n: 'Пара без записей', hint: 'в паре, но ни одного события, цели или места', where: (sql) => sql`u.couple_id is not null and not exists (select 1 from p4t.events e where e.couple_id = u.couple_id) and not exists (select 1 from p4t.goals g where g.couple_id = u.couple_id) and not exists (select 1 from p4t.wishes w where w.couple_id = u.couple_id)` },
  active7: { n: 'Активные за 7 дней', hint: 'заходили за последнюю неделю', where: (sql) => sql`u.last_seen_at > now() - interval '7 days'` },
  idle14: { n: 'Не заходили 14+ дней', hint: 'последний визит больше 2 недель назад', where: (sql) => sql`u.last_seen_at < now() - interval '14 days'` },
  idle30: { n: 'Не заходили 30+ дней', hint: 'последний визит больше месяца назад', where: (sql) => sql`u.last_seen_at < now() - interval '30 days'` },
  forgot: { n: '«Запустили и забыли»', hint: 'пользовались только в первый день, прошло 3+ дня', where: (sql) => sql`u.created_at < now() - interval '3 days' and (select count(*) from p4t.activity a where a.tg_id = u.tg_id) <= 1` },
};

/** Базовый фильтр получателей: не заблокировали бота, не отписались от новостей, не админы.
 *  Функция синхронная: возвращает фрагмент запроса, а не выполняет его. */
export function recipientsFrom(sql: Q, seg: string, admins: number[]) {
  return sql`from p4t.users u where u.blocked_at is null and u.news and not (u.tg_id = any(${admins}::bigint[])) and ${SEGMENTS[seg].where(sql)}`;
}
