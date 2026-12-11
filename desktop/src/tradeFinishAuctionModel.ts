import type {Auction,Riven} from './rivenModel.ts';
import type {FinishCandidate} from './tradeFinishModel.ts';
export function finishAuctionFingerprint(auction:Auction){
 const i=auction.item;
 if(!auction.id||typeof auction.closed!=='boolean'||typeof auction.visible!=='boolean'||!Number.isSafeInteger(auction.starting_price)||auction.starting_price<1||!i||i.type!=='riven'||!i.weapon_url_name||!i.name||!Number.isSafeInteger(i.mod_rank)||i.mod_rank<0||i.mod_rank>8||!Number.isSafeInteger(i.mastery_level)||i.mastery_level<8||i.mastery_level>18||!Number.isSafeInteger(i.re_rolls)||i.re_rolls<0||!Array.isArray(i.attributes)||i.attributes.length<2||i.attributes.length>4||i.attributes.some(a=>!a.url_name||!Number.isFinite(a.value)||typeof a.positive!=='boolean'))return null;
 return JSON.stringify([auction.id,auction.closed,auction.visible,auction.private??null,auction.starting_price,auction.buyout_price,auction.note??'',auction.minimal_reputation??0,i.weapon_url_name,i.name,i.mod_rank,i.mastery_level,i.re_rolls,i.polarity,[...i.attributes].sort((a,b)=>a.url_name.localeCompare(b.url_name)).map(a=>[a.url_name,a.value,a.positive])]);
}
export function parseFinishAuctions(value:unknown){
 if(!Array.isArray(value))throw Error('挂售响应格式变化');
 let unverified=0;const rows:Auction[]=[];
 for(const item of value){if(!item||typeof item!=='object'||item.item?.type!=='riven')continue;if(finishAuctionFingerprint(item))rows.push(item);else unverified++;}
 return {rows,unverified};
}
export function revalidateFinishAuction(planned:Auction,latest:readonly Auction[]):string|null{
 const rows=latest.filter(a=>a.id===planned.id);
 if(rows.length!==1||rows[0].closed)return '紫卡挂售已结束、消失或返回不明确，请刷新核对';
 const expected=finishAuctionFingerprint(planned);return expected&&expected===finishAuctionFingerprint(rows[0])?null:'紫卡挂售的物品或条款已变化，请重新核对';
}

export type RankedFinishAuction={
 auction:Auction;
 missingFromInventory:boolean;
 priceMatched:boolean;
 nameMatched:boolean;
 score:number;
};

function normToken(raw:string|undefined|null):string{
 return (raw??'').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g,'');
}

function auctionMatchesOwnedRiven(auction:Auction,owned:Riven):boolean{
 const item=auction.item;
 if(owned.weaponSlug&&owned.weaponSlug!==item.weapon_url_name)return false;
 if(owned.rank!==item.mod_rank||owned.rerolls!==item.re_rolls||owned.masteryLevel!==item.mastery_level)return false;
 if(owned.name&&item.name&&normToken(owned.name)!==normToken(item.name))return false;
 return true;
}

export function rankMatchingFinishAuctions(
 auctions:readonly Auction[],
 candidate:Pick<FinishCandidate,'platinum'|'items'>,
 ownedRivens?:readonly Riven[]|null,
):{ranked:RankedFinishAuction[];autoSelected:Auction|null}{
 const hasInventory=Array.isArray(ownedRivens);
 const candidateTokens=candidate.items
  .map(i=>normToken(i.itemId.startsWith('unresolved:')?i.itemId.slice('unresolved:'.length):i.itemId))
  .filter(Boolean);
 const ranked:RankedFinishAuction[]=auctions.map(auction=>{
  const missingFromInventory=hasInventory&&!ownedRivens!.some(r=>auctionMatchesOwnedRiven(auction,r));
  const ask=auction.buyout_price??auction.starting_price;
  const priceMatched=candidate.platinum!=null&&candidate.platinum>0&&(candidate.platinum===ask||candidate.platinum===auction.starting_price);
  const wNorm=normToken(auction.item.weapon_url_name);
  const nNorm=normToken(auction.item.name);
  const nameMatched=candidateTokens.some(tok=>(wNorm&&tok.includes(wNorm))||(nNorm&&tok.includes(nNorm)));
  const score=(missingFromInventory?4:0)+(nameMatched?3:0)+(priceMatched?2:0);
  return {auction,missingFromInventory,priceMatched,nameMatched,score};
 });
 ranked.sort((a,b)=>b.score-a.score);
 const top=ranked[0];
 const second=ranked[1];
 const autoSelected=top&&top.score>=2&&(!second||top.score>second.score)?top.auction:null;
 return {ranked,autoSelected};
}
