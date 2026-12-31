import { parseEventEdit } from './event-edit.ts';
const base = {id:'123',version:'2026-12-31 18:00:00+00',title:' Ужин ',date:'2028-02-29',time:'19:30',place:'',note:null};
function equal(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error('unexpected result');
}
Deno.test('valid event, trim and normalize empty fields',()=>equal(parseEventEdit(base),{id:'123',version:base.version,date:base.date,title:'Ужин',time:'19:30',place:null,note:null}));
Deno.test('invalid calendar days and years',()=>{for(const date of ['2027-02-29','2026-04-31','2026-13-01','1899-12-31','2201-01-01','2026-1-01'])equal(parseEventEdit({...base,date}),null)});
Deno.test('invalid time',()=>{for(const time of ['24:00','12:60','7:30','19:30:00'])equal(parseEventEdit({...base,time}),null)});
Deno.test('invalid IDs and missing version',()=>{for(const id of ['0','-1','1 OR 1=1','9223372036854775808',123])equal(parseEventEdit({...base,id}),null);equal(parseEventEdit({...base,version:''}),null)});
Deno.test('length limits and required title',()=>{for(const patch of [{title:''},{title:'а'.repeat(101)},{place:'а'.repeat(151)},{note:'а'.repeat(501)},{title:'a\0b'}])equal(parseEventEdit({...base,...patch}),null)});
Deno.test('scope and kind cannot be supplied by client',()=>equal(parseEventEdit({...base,couple_id:'other',user_id:999,kind:'birthday'}),parseEventEdit(base)));
