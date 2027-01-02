// Browser UI smoke tests using only synthetic data and mocked Telegram/API.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.MINIAPP_PLAYWRIGHT_PATH || 'playwright');
const html=await readFile(new URL('../miniapp/index.html',import.meta.url),'utf8');
const fixture={state:'ready',me:{id:'1',name:'A'},pair:{id:'test',today:'2027-01-01',currency:'₽',tz:'UTC'},members:[{id:'1',name:'Аня'},{id:'2',name:'Саша'}],events:[
 {id:'1',kind:'relationship',title:'Начало отношений',event_date:'2026-03-01',yearly:true,version:'v',delete_version:'1'},
 {id:'2',kind:'date',title:'Свидание',event_date:'2027-01-02',event_time:'19:30',version:'v',delete_version:'2'},
 {id:'3',kind:'important',title:'Важная встреча',event_date:'2027-01-03',version:'v',delete_version:'3'},
 {id:'4',kind:'trip',title:'Поездка',event_date:'2027-01-04',version:'v',delete_version:'4'}
],goals:[
 {id:'1',title:'Автомобиль',target:'500000.25',saved:'120000.10',savingsMonthly:[{month:'2026-08',balance:'0.00',net:'0.00'},{month:'2026-09',balance:'5000',net:'5000'},{month:'2026-10',balance:'0',net:'-5000'},{month:'2026-11',balance:'100000',net:'100000'},{month:'2026-12',balance:'100000',net:'0.00'},{month:'2027-01',balance:'120000.10',net:'20000.10'}],emoji:'🚗',version:'1',archived:false},
 {id:'2',title:'Отпуск',target:'100000',saved:'110000',savingsMonthly:[{month:'2027-01',balance:'110000',net:'110000'}],version:'2',archived:false},
 {id:'3',title:'Третья цель',target:'50',saved:'0',savingsMonthly:[{month:'2027-01',balance:'0',net:'0'}],version:'3',archived:false},
 {id:'4',title:'Архивная цель',target:'100',saved:'5.00',version:'4',archived:true}
],savingsMonthly:[{month:'2026-08',balance:'0.00',net:'0.00'},{month:'2026-09',balance:'5000',net:'5000'},{month:'2026-10',balance:'0',net:'-5000'},{month:'2026-11',balance:'100000',net:'100000'},{month:'2026-12',balance:'100000',net:'0.00'},{month:'2027-01',balance:'230000.10',net:'130000.10'}],wishes:[],gifts:[{id:'1',owner_id:'1',title:'Книга',price:'100',url:'https://example.com/book',version:'1',priority:2},{id:'2',owner_id:'2',title:'Подарок партнёра',price:'300',version:'2',priority:2,my_plan:'picked',plan_version:'12',my_remind_on:'2027-01-03'}]};
const browser=await chromium.launch({headless:true});
try{
 for(const width of [320,390,680]){
  const page=await browser.newPage({viewport:{width,height:800},deviceScaleFactor:1});
  const errors=[];page.on('pageerror',e=>errors.push(String(e)));
  let snapshot=structuredClone(fixture),snapshotRequests=0,snapshotUnavailable=false,mutations=[],confirmAnswers=[],confirmTexts=[],mediaRequests=0;
  page.on('dialog',d=>{confirmTexts.push(d.message());return confirmAnswers.shift()===false?d.dismiss():d.accept()});
  await page.route('**/*',async route=>{
   const url=route.request().url();
   if(url==='https://miniapp.test/')return route.fulfill({contentType:'text/html; charset=utf-8',body:html});
   if(url==='https://telegram.org/js/telegram-web-app.js')return route.fulfill({contentType:'application/javascript',body:"window.Telegram={WebApp:{initData:'test-only',colorScheme:'dark',ready(){},expand(){},onEvent(name,fn){if(name==='themeChanged')window.themeCallback=fn;if(name==='activated')window.activateCallback=fn}}};"});
   if(url==='https://ccqbxfspjmlzizzznsuz.supabase.co/functions/v1/plans-miniapp'){if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type, X-MiniApp-Init-Data'}});if((route.request().headers()['content-type']||'').startsWith('multipart/form-data')){assert.equal(route.request().headers()['x-miniapp-init-data'],'test-only');mediaRequests++;return route.fulfill({contentType:'application/json',headers:{'Access-Control-Allow-Origin':'*'},body:JSON.stringify({state:'preview',count:3,payload:'signed-media',signature:'test'})})}const payload=route.request().postDataJSON(),action=payload.action;if(action==='leave_pair'){mutations.push(payload);snapshot={state:'no_pair'};}if(['create_event','gift_received','gift_reminder'].includes(action)){mutations.push(payload);if(action==='gift_received')snapshot.gifts[0].received_at=payload.record.received?'2027-01-01':null;if(action==='gift_reminder')snapshot.gifts[1].my_remind_on=payload.record.date;}if(!action){snapshotRequests++;if(snapshotUnavailable)return route.fulfill({status:503,contentType:'application/json',headers:{'Access-Control-Allow-Origin':'*'},body:'{}'})}return route.fulfill({contentType:'application/json',headers:{'Access-Control-Allow-Origin':'*'},body:JSON.stringify(action==='admin_stats'?{state:'admin_stats',stats:{users:5,at:'01.01 00:00',daily:[]},overview:{health:{},webhook:{configured:true,pending:0},activity:{dau:2},apiMetrics:{requests_today:10},segments:[{id:'all',label:'Все пользователи'}],broadcasts:[]},elapsedMs:5}:action==='admin_broadcast_preview'?{state:'preview',count:3,payload:'signed',signature:'test'}:action==='admin_broadcast_send'?{state:'queued',id:'1',count:3}:snapshot)});}
   return route.abort();
  });
  await page.goto('https://miniapp.test/');
  await page.locator('.home-event').first().waitFor();
  assert.equal(await page.locator('.home-event').count(),3);
  assert.equal(await page.locator('#content button').filter({hasText:/^(Изменить|Удалить)$/}).count(),0);
  assert.match(await page.locator('.home-event').first().innerText(),/Свидание/);
  assert.match(await page.locator('.home-event').first().innerText(),/Завтра/);
  assert.equal(await page.locator('.home-goal').count(),2);
  assert.match(await page.locator('.home-goal').first().innerText(),/380[\s\u00a0]000,15/);
  assert.match(await page.locator('.home-goal').nth(1).innerText(),/Цель достигнута/);
  assert.equal(await page.locator('.home-goal .bar').nth(1).getAttribute('aria-valuenow'),'100');
  assert.equal(await page.locator('.home-goal').filter({hasText:'Архивная цель'}).count(),0);
  assert.match(await page.locator('.home-heading').last().innerText(),/Все цели \(3\)/);
  assert.equal(await page.locator('html').getAttribute('data-scheme'),'dark');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
  assert.equal(await page.locator('.hero').evaluate(n=>getComputedStyle(n).backgroundImage.includes('104, 52, 112')),true);
  await page.evaluate(()=>{window.Telegram.WebApp.colorScheme='light';window.themeCallback()});
  assert.equal(await page.locator('html').getAttribute('data-scheme'),'light');
  const initial=snapshotRequests;
  await page.evaluate(()=>window.activateCallback());
  assert.equal(snapshotRequests,initial);
  snapshot.members[0].name='Обновлено';
  await page.evaluate(()=>{const now=Date.now;Date.now=()=>now()+31000;window.activateCallback()});
  await page.getByText('Обновлено и Саша',{exact:true}).waitFor();
  assert.equal(snapshotRequests,initial+1);
  snapshotUnavailable=true;
  await page.evaluate(()=>{const now=Date.now;Date.now=()=>now()+31000;window.activateCallback()});
  await page.getByText('Не удалось обновить данные. Показана предыдущая версия.',{exact:true}).waitFor();
  assert.equal(await page.getByText('Обновлено и Саша',{exact:true}).count(),1);
  snapshotUnavailable=false;
  await page.locator('.home-event').first().click();
  assert.equal(await page.locator('.day.chosen').getAttribute('aria-label'),'02.01.2027, событий: 1');
  assert.ok(await page.getByRole('button',{name:'Изменить',exact:true}).count()>0);
  assert.ok(await page.getByRole('button',{name:'Удалить',exact:true}).count()>0);
  const eventActions=page.locator('.compact-actions').first();
  assert.equal(await eventActions.getByRole('button').count(),2);
  assert.equal(await eventActions.evaluate(n=>n.children[0].getBoundingClientRect().top===n.children[1].getBoundingClientRect().top),true);
  await page.locator('nav button').first().click();
  await page.locator('.home-heading').last().getByRole('button').click();
  assert.match(await page.locator('#content').innerText(),/Третья цель/);
  assert.ok(await page.getByRole('button',{name:'+ Пополнить',exact:true}).count()>0);
  assert.match(await page.locator('.total-saved').innerText(),/230[\s\u00a0]000,1/);
  assert.equal(await page.getByRole('heading',{name:'Накопления по месяцам',exact:true}).count(),1);
  const monthly=page.locator('details.goal-monthly');
  assert.equal(await monthly.count(),3);
  assert.equal(await page.locator('details.goal-monthly[open]').count(),0);
  await monthly.first().locator('summary').click();
  assert.equal(await monthly.first().getAttribute('open'),'');
  assert.match(await monthly.first().innerText(),/120[\s\u00a0]000,1/);
  assert.equal(await monthly.nth(1).getAttribute('open'),null);
  const individual=monthly.first().locator('.savings-chart'),total=page.locator('.card.admin-chart.savings-chart');
  const labels=['09.2026','10.2026','11.2026','12.2026','01.2027'];
  assert.deepEqual(await individual.locator('.month-label').allTextContents(),labels);
  assert.deepEqual(await total.locator('.month-label').allTextContents(),labels);
  assert.match(await individual.locator('.row').nth(3).locator('.month-values').innerText(),/100[\s\u00a0]000 ₽\s+0 ₽/);
  assert.match(await individual.locator('.row').nth(1).locator('.month-values').innerText(),/0 ₽\s+-5[\s\u00a0]000 ₽/);
  for(const chart of [individual,total]){
    assert.equal(await chart.locator('.month-label').first().evaluate(n=>getComputedStyle(n).fontSize),'12px');
    assert.equal(await chart.locator('.month-values strong').first().evaluate(n=>getComputedStyle(n).fontSize),'12px');
    assert.equal(await chart.locator('.month-label').first().evaluate(n=>getComputedStyle(n).whiteSpace),'nowrap');
    assert.equal(await chart.locator('.row').evaluateAll(rows=>rows.every(r=>r.scrollWidth<=r.clientWidth+1)),true);
  }
  await monthly.nth(2).locator('summary').click();
  assert.equal(await monthly.nth(2).locator('.month-label').count(),0);
  assert.match(await monthly.nth(2).innerText(),/Пока нет накоплений/);
  await monthly.nth(2).locator('summary').click();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
  await monthly.first().locator('summary').click();
  assert.equal(await page.getByRole('button',{name:'📅 Запланировать',exact:true}).count(),1);
  await page.getByRole('button',{name:'📅 Запланировать',exact:true}).click();
  assert.equal(await page.getByLabel('Название',{exact:true}).inputValue(),'Отпуск');
  await page.getByRole('button',{name:'Создать',exact:true}).click();
  await page.locator('dialog').waitFor({state:'detached'});
  assert.equal(mutations.at(-1).record.goalId,'2');
  await page.getByRole('button',{name:'+ Новая цель',exact:true}).click();
  const beforeDialog=snapshotRequests;
  await page.evaluate(()=>{const now=Date.now;Date.now=()=>now()+31000;window.activateCallback()});
  assert.equal(snapshotRequests,beforeDialog);
  await page.getByRole('button',{name:'Отмена',exact:true}).click();
  await page.getByRole('button',{name:'Подарки',exact:false}).last().click();
  const gift=page.locator('.card').filter({hasText:'Книга'});
  assert.equal(await gift.locator('.compact-actions button').count(),2);
  assert.equal(await gift.locator('.compact-actions').evaluate(n=>n.children[0].getBoundingClientRect().top===n.children[1].getBoundingClientRect().top),true);
  assert.equal(await gift.getByRole('button',{name:'Удалить',exact:true}).count(),1);
  await gift.getByRole('button',{name:'Отметить полученным',exact:true}).click();
  await gift.getByRole('button',{name:'Вернуть в желания',exact:true}).waitFor();
  assert.equal(mutations.at(-1).record.received,true);
  await gift.getByRole('button',{name:'Вернуть в желания',exact:true}).click();
  await gift.getByRole('button',{name:'Отметить полученным',exact:true}).waitFor();
  await page.getByRole('button',{name:'Партнёра',exact:true}).click();
  await page.getByRole('button',{name:'Изменить напоминание',exact:true}).click();
  await page.getByLabel('Дата напоминания',{exact:true}).fill('2027-01-05');
  await page.getByRole('button',{name:'Сохранить',exact:true}).click();
  await page.getByText('⏰ Личное напоминание: 05.01.2027',{exact:true}).waitFor();
  assert.equal(mutations.at(-1).record.planVersion,'12');
  await page.getByRole('button',{name:'Отменить напоминание',exact:true}).click();
  await page.getByRole('button',{name:'Напомнить о подарке',exact:true}).waitFor();
  assert.equal(mutations.at(-1).record.date,null);
  await page.locator('#settings').click();
  assert.equal(await page.getByRole('button',{name:'Админ-панель',exact:true}).count(),0);
  snapshot.isAdmin=true;
  await page.locator('#refresh').click();
  await page.getByRole('button',{name:'Админ-панель',exact:true}).click();
  await page.getByRole('heading',{name:'Пользователи',exact:true}).waitFor();
  assert.match(await page.locator('.admin-metrics').first().innerText(),/Всего\s+5/);
  assert.equal(await page.getByText('Активность · Mini App',{exact:true}).count(),1);
  assert.equal(await page.getByRole('heading',{name:'Функции',exact:true}).count(),0);
  await page.getByRole('button',{name:'Новая текстовая рассылка',exact:true}).click();
  await page.getByRole('textbox',{name:'Текст рассылки'}).fill('Тестовое сообщение');
  await page.getByRole('button',{name:'Предпросмотр',exact:true}).click();
  await page.getByRole('button',{name:'Отправить 3',exact:true}).click();
  await page.getByRole('heading',{name:'Пользователи',exact:true}).waitFor();
  await page.getByRole('button',{name:'Новая медиарассылка',exact:true}).click();
  await page.getByLabel('Тип файла',{exact:true}).selectOption('document');
  await page.getByLabel('Файл',{exact:true}).setInputFiles({name:'sample.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-test')});
  await page.getByLabel('Подпись',{exact:true}).fill('Тест документа');
  await page.getByRole('button',{name:'Предпросмотр',exact:true}).click();
  await page.getByRole('button',{name:'Отправить 3',exact:true}).waitFor();
  assert.equal(mediaRequests,1);
  await page.getByRole('button',{name:'Отправить 3',exact:true}).click();
  await page.getByRole('heading',{name:'Пользователи',exact:true}).waitFor();
  await page.getByRole('button',{name:'Назад',exact:true}).click();
  await page.locator('nav button').first().click();
  snapshot={...structuredClone(fixture),goals:[],events:[]};
  await page.locator('#refresh').click();
  await page.getByText('Пока нет активных целей',{exact:true}).waitFor();
  assert.equal(await page.locator('.home-event').count(),0);
  assert.equal(await page.locator('.home-goal').count(),0);
  assert.equal(await page.getByText('Пока нет ближайших событий',{exact:true}).count(),1);
  await page.locator('nav button').nth(1).click();
  assert.equal(await page.getByText('Часть действий доступна в боте.',{exact:true}).count(),0);
  await page.locator('#settings').click();
  const beforeLeave=mutations.length;
  confirmAnswers.push(false);
  await page.getByRole('button',{name:'Выйти из пары',exact:true}).click();
  assert.equal(mutations.length,beforeLeave);
  await page.getByRole('button',{name:'Выйти из пары',exact:true}).click();
  await page.getByRole('heading',{name:'Создайте пару',exact:true}).waitFor();
  assert.deepEqual(mutations.at(-1).expectedMembers,['1','2']);assert.equal(mutations.at(-1).deleteAll,false);
  snapshot={...structuredClone(fixture),members:[fixture.members[0]]};
  await page.locator('#refresh').click();
  await page.locator('#settings').click();
  await page.getByRole('button',{name:'Выйти из пары',exact:true}).waitFor();
  confirmAnswers.push(true,false);
  await page.getByRole('button',{name:'Выйти из пары',exact:true}).click();
  assert.equal(mutations.length,beforeLeave+1);
  assert.match(confirmTexts.at(-1),/безвозвратное удаление/);
  await page.getByRole('button',{name:'Выйти из пары',exact:true}).click();
  await page.getByRole('heading',{name:'Создайте пару',exact:true}).waitFor();
  assert.equal(mutations.at(-1).deleteAll,true);
  assert.deepEqual(errors,[]);
  console.log('PASS: '+width+'px, compact events, exact savings, navigation, empty state, both themes');
  await page.close();
 }
}finally{await browser.close()}
