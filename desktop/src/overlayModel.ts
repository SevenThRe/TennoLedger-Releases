export type OverlayKind='relic-rewards'|'relic-recommendations'|'trade-finished'|'riven-chat'|'riven-reroll'|'game-notification';
export type OverlayPreferences={enabled:boolean;relicRewards:boolean;relicRecommendations:boolean;tradeFinished:boolean;rivenChat:boolean;rivenReroll:boolean;gameNotifications:boolean;showBalances:boolean;copyRewards:boolean;clickThrough:boolean;scale:number;relicTimeoutSeconds:number};
export const overlayDefaults:OverlayPreferences={enabled:true,relicRewards:true,relicRecommendations:true,tradeFinished:true,rivenChat:true,rivenReroll:true,gameNotifications:true,showBalances:true,copyRewards:false,clickThrough:false,scale:100,relicTimeoutSeconds:15};
export function parseOverlayPreferences(value:unknown):OverlayPreferences{if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid overlay settings');const v=value as Record<string,unknown>,next={...overlayDefaults};for(const key of Object.keys(next) as (keyof OverlayPreferences)[]){if(v[key]===undefined)continue;if(key==='relicTimeoutSeconds'){const n=v[key];if(typeof n!=='number'||!Number.isInteger(n)||n<1||n>60)throw Error('Invalid overlay timeout');next.relicTimeoutSeconds=n;}else if(key==='scale'){if(typeof v.scale!=='number'||!Number.isInteger(v.scale)||v.scale<70||v.scale>150)throw Error('Invalid overlay scale');next.scale=v.scale;}else{if(typeof v[key]!=='boolean')throw Error('Invalid overlay switch');(next as unknown as Record<string,unknown>)[key]=v[key];}}return next;}
export function overlayKind(value:unknown):OverlayKind|null{return typeof value==='string'&&['relic-rewards','relic-recommendations','trade-finished','riven-chat','riven-reroll','game-notification'].includes(value)?value as OverlayKind:null;}
export type RewardCopyCard={itemId:string|null;text:string;name?:string|null;quantity?:number|null;price?:number|null};
export type RewardAutoCopyState={session:string;text:string;settled:boolean};
export function formatRewardCopyText(cards:readonly RewardCopyCard[]):string{
 return cards.flatMap(card=>{
  const label=(card.name||card.text||'').trim();
  if(!label)return [];
  const qty=typeof card.quantity==='number'&&Number.isInteger(card.quantity)&&card.quantity>1?`${card.quantity}× `:'';
  const price=typeof card.price==='number'&&Number.isFinite(card.price)?` ${card.price}p`:'';
  return [`${qty}[${label}]${price}`];
 }).join(' · ');
}
export function nextRewardAutoCopy(previous:RewardAutoCopyState|null,sessionKey:string,text:string,pricesReady:boolean):{copy:boolean;next:RewardAutoCopyState|null}{
 if(!sessionKey||!text)return {copy:false,next:previous};
 if(!previous||previous.session!==sessionKey)return {copy:true,next:{session:sessionKey,text,settled:pricesReady}};
 if(!previous.settled&&pricesReady)return {copy:text!==previous.text,next:{session:sessionKey,text,settled:true}};
 return {copy:false,next:previous};
}
