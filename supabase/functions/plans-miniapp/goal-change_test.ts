import { parseGoalChange } from './goal-change.ts';
const base={id:'42',version:'123',title:' Машина ',target:'1500000.25',deadline:'2028-02-29'};
function eq(a:unknown,b:unknown){if(JSON.stringify(a)!==JSON.stringify(b))throw Error('unexpected result')}
Deno.test('valid goal edit',()=>eq(parseGoalChange('edit_goal',base),{type:'edit_goal',id:'42',version:'123',title:'Машина',target:'1500000.25',deadline:'2028-02-29'}));
Deno.test('deposit and withdrawal preserve decimal strings',()=>{for(const amount of ['0.01','-0.01','170000','-123.45'])eq(parseGoalChange('contribution',{...base,amount,comment:' ' }),{type:'contribution',id:'42',version:'123',amount,comment:null})});
Deno.test('reject invalid amounts',()=>{for(const amount of ['0','-0.00','1e3','1.001','NaN','Infinity','100000000000','01','+4','1,5',1])eq(parseGoalChange('contribution',{...base,amount}),null);eq(parseGoalChange('edit_goal',{...base,target:'-5'}),null)});
Deno.test('validate deadlines',()=>{for(const deadline of ['2027-02-29','2026-04-31','2201-01-01','1900-02-29'])eq(parseGoalChange('edit_goal',{...base,deadline}),null);eq(parseGoalChange('edit_goal',{...base,deadline:''})?.type,'edit_goal')});
Deno.test('reject invalid IDs and versions',()=>{for(const patch of [{id:'0'},{id:'9223372036854775808'},{version:''},{version:'4294967296'},{version:'x'}])eq(parseGoalChange('edit_goal',{...base,...patch}),null)});
Deno.test('reject invalid text; ignore foreign scope',()=>{eq(parseGoalChange('edit_goal',{...base,title:'а'.repeat(81)}),null);eq(parseGoalChange('contribution',{...base,amount:'1',comment:'а'.repeat(201)}),null);eq(parseGoalChange('edit_goal',{...base,user_id:9,couple_id:'other'}),parseGoalChange('edit_goal',base))});
