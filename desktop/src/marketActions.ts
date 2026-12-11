import { unwrapMarketTraceError } from './backendErrorModel.ts';

const REJECTED_MARKET_HTTP_STATUSES = new Set([400, 401, 403, 404, 405, 409, 410, 413, 415, 422, 429]);

const DEFINITE_LOCAL_PRE_SEND_CODES = new Set([
 'WM_RATE_LIMIT_COOLDOWN',
 'MARKET_SESSION_CHANGED_PREVIEW',
 'MARKET_LOGIN_REQUIRED',
 'MARKET_PLATFORM_MISMATCH',
 'MARKET_ACCOUNT_NOT_VERIFIED',
 'MARKET_VERIFICATION_UNKNOWN',
 'MARKET_SLUG_INVALID',
 'MARKET_ORDER_OBJECT_REQUIRED',
 'MARKET_ORDER_ID_INVALID',
 'MARKET_ORDER_PRICE_INVALID',
 'MARKET_ORDER_QTY_INVALID',
 'MARKET_CLOSE_QUANTITY_REQUIRED',
 'MARKET_GROUP_UNSUPPORTED',
 'MARKET_ACTION_UNSUPPORTED',
 'MARKET_BULK_GUARD_INVALID',
 'MARKET_ORDERS_CHANGED_PREVIEW',
 'MARKET_INVENTORY_BUSY',
 'MARKET_INVENTORY_UNAVAILABLE',
 'MARKET_INVENTORY_MISSING',
 'MARKET_INVENTORY_INCOMPLETE',
 'MARKET_INVENTORY_CHANGED_PREVIEW',
 'MARKET_PRECHECK_FAILED',
 'MARKET_PRECHECK_REJECTED',
 'MARKET_LOCAL_PRE_SEND_ABORT',
]);

/** Synchronous latch: React's busy state may not have rendered before the next click. */
export function marketWriteDefinitelyRejected(error:unknown):boolean{
 const { parsed, detail } = unwrapMarketTraceError(error);
 if (parsed) {
  if (parsed.code === 'MARKET_BUSINESS_REJECTED' || DEFINITE_LOCAL_PRE_SEND_CODES.has(parsed.code)) {
   return true;
  }
  if (parsed.code.startsWith('MARKET_HTTP_')) {
   const rawStatus = parsed.params?.status;
   const status =
    typeof rawStatus === 'number'
     ? rawStatus
     : typeof rawStatus === 'string' && rawStatus.trim()
      ? Number(rawStatus)
      : NaN;
   if (Number.isFinite(status)) return REJECTED_MARKET_HTTP_STATUSES.has(status);
   return parsed.code !== 'MARKET_HTTP_FAILED';
  }
  return false;
 }
 const raw = detail ?? (error instanceof Error ? error.message : String(error ?? ''));
 const message = raw.trim().replace(/^(?:Error:\s*)+/i, '');
 return /^(?:市场|Market) HTTP (400|401|403|404|405|409|410|413|415|422|429)(?:[：:(\s]|$)/i.test(message)
  || message.startsWith('市场业务拒绝：')
  || /^Market rejected the operation:/i.test(message);
}
export class MarketActionGate {
 private pending=false;
 async run(action:()=>Promise<void>){
  if(this.pending)return;
  this.pending=true;
  try{await action();}finally{this.pending=false;}
 }
}

export async function publishMarketOrder(create:()=>Promise<{data:unknown}>,refresh:()=>Promise<void>):Promise<string>{
 const response=await create();
 const data=response.data;
 const id=data&&typeof data==='object'&&'id' in data?data.id:undefined;
 if(typeof id!=='string'||!id.trim())throw Error('未收到有效订单 ID，请先刷新我的订单核对，勿重复提交');
 const success='上架成功 · '+id;
 try{await refresh();return success;}
 catch{return success+'；订单列表刷新失败，请手动刷新';}
}

export async function publishRivenAuction(
 send:()=>Promise<{data:unknown}>,
 receipt:(id:string)=>void,
 refresh:()=>Promise<void>,
):Promise<string>{
 const {data}=await send();
 const id=data&&typeof data==='object'&&'id' in data?data.id:undefined;
 if(typeof id!=='string'||!id.trim())throw Error('未收到有效挂售 ID，请先刷新我的挂售核对，勿重复提交');
 receipt(id);
 const success=`市场已返回成功回执：${id}`;
 try{await refresh();return success;}
 catch{return success+'；挂售列表刷新失败，请手动刷新';}
}
