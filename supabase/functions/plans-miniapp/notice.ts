// Only actions explicitly approved for partner notification. Secret gift plans never leave the API.
export function notificationText(action:string, created:boolean, _status?:string):string|null {
  if(action.startsWith('create_')&&!created)return null;
  switch(action){
    case 'create_event':return '📅 Партнёр добавил событие.';
    case 'edit_event':return '📅 Партнёр изменил событие.';
    case 'create_goal':return '🎯 Партнёр создал цель.';
    case 'edit_goal':return '🎯 Партнёр изменил цель.';
    case 'contribution':return '💰 Партнёр обновил накопления по цели.';
    case 'create_wish':return '📍 Партнёр добавил место.';
    case 'edit_wish':return '📍 Партнёр изменил место.';
    case 'wish_status':return '📍 Партнёр обновил список мест.';
    case 'create_gift':return '🎁 Партнёр добавил желание.';
    case 'gift_status':return null; // All gift status changes are silent, including given.
    default:return null;
  }
}
export async function sendNotice(token:string, recipient:string, quiet:boolean, text:string, transport:typeof fetch=fetch):Promise<boolean>{
  try{
    const response=await transport('https://api.telegram.org/bot'+token+'/sendMessage',{
      method:'POST',headers:{'Content-Type':'application/json'},redirect:'error',
      body:JSON.stringify({chat_id:recipient,text:text+'\nОткрой «Планы на двоих», чтобы посмотреть изменения.',disable_notification:quiet,link_preview_options:{is_disabled:true}}),
      signal:AbortSignal.timeout(5000)
    });
    if(!response.ok)return false;
    return (await response.json())?.ok===true;
  }catch{return false}
}
