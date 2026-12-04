export type ValuationRow={quantity:number|null;price:number|null|undefined;illiquid?:boolean};
export type ValuationResult={total:number|null;unknown:number;illiquidCount:number};

function formatValuationResult(total:number|null,unknown:number,illiquidCount:number):ValuationResult{
 if(illiquidCount>0)return {total,unknown,illiquidCount};
 const out={total,unknown} as ValuationResult;
 Object.defineProperty(out,'illiquidCount',{value:0,enumerable:false,configurable:true});
 return out;
}

export function saleValuation(rows:readonly ValuationRow[],allowZero=false):ValuationResult{
 let total=0n,unknown=0,illiquidCount=0;
 for(const row of rows){
  if(row.quantity===0)continue;
  if(row.quantity===null||!Number.isSafeInteger(row.quantity)||row.quantity<0){unknown++;continue;}
  if(row.illiquid){illiquidCount++;continue;}
  if(row.price==null||!Number.isFinite(row.price)||row.price>Number.MAX_SAFE_INTEGER||row.price<0||(!allowZero&&row.price===0)){unknown++;continue;}
  const cents=Number.isInteger(row.price)?BigInt(row.price)*100n:BigInt(Math.round(row.price*100));
  total+=BigInt(row.quantity)*cents;
 }
 const computed=unknown||total>BigInt(Number.MAX_SAFE_INTEGER)*100n?null:Number(total)/100;
 return formatValuationResult(computed,unknown,illiquidCount);
}

// Partial estimates are explicit; strict totals used by sale planning stay unchanged.
export function inventoryEstimate(rows:readonly ValuationRow[]):ValuationResult{
 const strict=saleValuation(rows);
 const known=rows.filter(row=>!row.illiquid&&row.quantity!==null&&Number.isSafeInteger(row.quantity)&&row.quantity>=0&&row.price!=null&&Number.isFinite(row.price)&&row.price>0);
 const total=strict.unknown?(known.some(row=>row.quantity!>0)?saleValuation(known).total:null):strict.total;
 return formatValuationResult(total,strict.unknown,strict.illiquidCount);
}
