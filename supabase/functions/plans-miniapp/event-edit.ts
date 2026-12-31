// Validate the editable subset of an event. Never accept couple/user IDs from a client.
export type EventEdit = {
  id: string; version: string; title: string; date: string;
  time: string | null; place: string | null; note: string | null;
};
function field(value: unknown, max: number, optional = false): string | null {
  if (typeof value !== 'string') {
    if (optional && (value === null || value === undefined)) return null;
    throw new Error('invalid_field');
  }
  const s = value.trim();
  if ([...s].length > max || (!optional && !s) || s.includes('\0')) throw new Error('invalid_field');
  return s || null;
}
export function parseEventEdit(value: unknown): EventEdit | null {
  if (!value || typeof value !== 'object') return null;
  try {
    const v = value as Record<string, unknown>;
    const id = field(v.id, 19)!;
    if (!/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n) return null;
    const version = field(v.version, 64)!;
    const date = field(v.date, 10)!;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
    const y = Number(date.slice(0, 4));
    const stamp = new Date(date + 'T00:00:00Z');
    if (y < 1900 || y > 2200 || !Number.isFinite(stamp.getTime()) || stamp.toISOString().slice(0, 10) !== date) return null;
    const time = field(v.time, 5, true);
    if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
    return {id, version, date, title: field(v.title,100)!, time, place: field(v.place,150,true), note: field(v.note,500,true)};
  } catch { return null; }
}
