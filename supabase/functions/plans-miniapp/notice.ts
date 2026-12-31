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
