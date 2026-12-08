export type OverlayKind='relic-rewards'|'relic-recommendations'|'trade-finished'|'trade-whisper'|'riven-chat'|'riven-reroll'|'game-notification';
export type OverlayPreferences={enabled:boolean;relicRewards:boolean;relicRecommendations:boolean;tradeFinished:boolean;tradeWhisper:boolean;rivenChat:boolean;rivenReroll:boolean;gameNotifications:boolean;showBalances:boolean;copyRewards:boolean;clickThrough:boolean;scale:number;relicTimeoutSeconds:number};
export const overlayDefaults:OverlayPreferences={enabled:true,relicRewards:true,relicRecommendations:true,tradeFinished:true,tradeWhisper:true,rivenChat:true,rivenReroll:true,gameNotifications:true,showBalances:true,copyRewards:false,clickThrough:false,scale:100,relicTimeoutSeconds:15};
export function parseOverlayPreferences(value:unknown):OverlayPreferences{if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid overlay settings');const v=value as Record<string,unknown>,next={...overlayDefaults};for(const key of Object.keys(next) as (keyof OverlayPreferences)[]){if(v[key]===undefined)continue;if(key==='relicTimeoutSeconds'){const n=v[key];if(typeof n!=='number'||!Number.isInteger(n)||n<1||n>60)throw Error('Invalid overlay timeout');next.relicTimeoutSeconds=n;}else if(key==='scale'){if(typeof v.scale!=='number'||!Number.isInteger(v.scale)||v.scale<70||v.scale>150)throw Error('Invalid overlay scale');next.scale=v.scale;}else{if(typeof v[key]!=='boolean')throw Error('Invalid overlay switch');(next as unknown as Record<string,unknown>)[key]=v[key];}}return next;}
export function overlayKind(value:unknown):OverlayKind|null{return typeof value==='string'&&['relic-rewards','relic-recommendations','trade-finished','trade-whisper','riven-chat','riven-reroll','game-notification'].includes(value)?value as OverlayKind:null;}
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
export function buildOverlayRewardVaultedMap(relics:readonly {vaulted?:boolean|null;rewards:readonly {id:string}[]}[]):Record<string,boolean>{
 const stats=new Map<string,{vaulted:number;unvaulted:number}>();
 for(const relic of relics){
  if(relic.vaulted!==true&&relic.vaulted!==false)continue;
  for(const reward of relic.rewards){
   const entry=stats.get(reward.id)??{vaulted:0,unvaulted:0};
   if(relic.vaulted)entry.vaulted+=1;else entry.unvaulted+=1;
   stats.set(reward.id,entry);
  }
 }
 const result:Record<string,boolean>={};
 for(const [id,s] of stats){
  if(s.unvaulted>0)result[id]=false;
  else if(s.vaulted>0)result[id]=true;
 }
 return result;
}
export function isOverlayRewardVaulted(item?:{id?:string;vaulted?:boolean|null}|null,parent?:{vaulted?:boolean|null}|null,vaultedByRewardId?:Readonly<Record<string,boolean>>|null,itemId?:string|null):boolean{
 const id=itemId??item?.id;
 if(id&&vaultedByRewardId&&Object.prototype.hasOwnProperty.call(vaultedByRewardId,id))return vaultedByRewardId[id];
 return item?.vaulted===true||parent?.vaulted===true;
}
export function isOverlayItemFavorited(favorites:readonly string[]|null|undefined,itemId:string|null|undefined,parentId?:string|null):boolean{
 if(!favorites?.length)return false;
 return Boolean((itemId&&favorites.includes(itemId))||(parentId&&favorites.includes(parentId)));
}
export function isOverlayComponentSufficient(owned:number|null|undefined,quantity:number):boolean{
 return typeof owned==='number'&&Number.isSafeInteger(owned)&&Number.isSafeInteger(quantity)&&quantity>0&&owned>=quantity;
}
export function resolveOverlaySetPrice(
 setSlug:string|null|undefined,
 referencePrices:Readonly<Record<string,number|null>>,
 livePrices:Readonly<Record<string,number|null>>,
 previewPrices?:Readonly<Record<string,number|null>>|null,
 preview=false
):number|null{
 if(!setSlug)return null;
 const raw=preview?previewPrices?.[setSlug]:(referencePrices[setSlug]??livePrices[setSlug]);
 return typeof raw==='number'&&Number.isFinite(raw)&&raw>0?raw:null;
}
