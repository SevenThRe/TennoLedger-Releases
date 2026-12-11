import {useCallback,useEffect,useMemo,useState} from 'react';
import {
 hasActiveOrderPriceRule,
 orderPriceRuleStorageKey,
 parseOrderPriceRuleMap,
 resolveOrderPriceRule,
 setBatchOrderPriceLocked,
 upsertOrderPriceRule,
 type OrderPriceRule,
 type OrderPriceRuleMap,
 type OrderPriceRuleTarget,
} from './marketOrderLockModel';

export const marketOrderLocksEvent='myframe-market-order-locks-changed';

export function readStoredOrderPriceRules(accountId:string,platform:string):OrderPriceRuleMap{
 if(!accountId.trim())return {};
 try{
  return parseOrderPriceRuleMap(localStorage.getItem(orderPriceRuleStorageKey(accountId,platform)));
 }catch{
  return {};
 }
}

export function writeStoredOrderPriceRules(accountId:string,platform:string,next:OrderPriceRuleMap):void{
 if(!accountId.trim())return;
 const key=orderPriceRuleStorageKey(accountId,platform);
 try{
  if(Object.keys(next).length===0)localStorage.removeItem(key);
  else localStorage.setItem(key,JSON.stringify(next));
  window.dispatchEvent(new Event(marketOrderLocksEvent));
 }catch{}
}

export function useMarketOrderLocks(accountId:string,platform:string){
 const storageKey=useMemo(()=>accountId.trim()?orderPriceRuleStorageKey(accountId,platform):'',[accountId,platform]);
 const [rules,setRules]=useState<OrderPriceRuleMap>(()=>readStoredOrderPriceRules(accountId,platform));

 useEffect(()=>{
  setRules(readStoredOrderPriceRules(accountId,platform));
 },[accountId,platform,storageKey]);

 useEffect(()=>{
  if(!storageKey)return;
  const reload=()=>setRules(readStoredOrderPriceRules(accountId,platform));
  const onStorage=(e:StorageEvent)=>{
   if(e.key===storageKey||e.key===null)reload();
  };
  window.addEventListener(marketOrderLocksEvent,reload);
  window.addEventListener('storage',onStorage);
  return()=>{
   window.removeEventListener(marketOrderLocksEvent,reload);
   window.removeEventListener('storage',onStorage);
  };
 },[accountId,platform,storageKey]);

 const getRule=useCallback((order:OrderPriceRuleTarget):OrderPriceRule|null=>resolveOrderPriceRule(rules,order),[rules]);
 const isLocked=useCallback((order:OrderPriceRuleTarget):boolean=>resolveOrderPriceRule(rules,order)?.locked===true,[rules]);
 const isProtected=useCallback((order:OrderPriceRuleTarget):boolean=>hasActiveOrderPriceRule(resolveOrderPriceRule(rules,order)),[rules]);

 const setRule=useCallback((order:OrderPriceRuleTarget,patch:Partial<OrderPriceRule>)=>{
  if(!accountId.trim())return;
  const current=readStoredOrderPriceRules(accountId,platform);
  const next=upsertOrderPriceRule(current,order,patch);
  setRules(next);
  writeStoredOrderPriceRules(accountId,platform,next);
 },[accountId,platform]);

 const toggleLock=useCallback((order:OrderPriceRuleTarget):boolean=>{
  if(!accountId.trim())return false;
  const current=readStoredOrderPriceRules(accountId,platform);
  const nextLocked=!(resolveOrderPriceRule(current,order)?.locked===true);
  const next=upsertOrderPriceRule(current,order,{locked:nextLocked});
  setRules(next);
  writeStoredOrderPriceRules(accountId,platform,next);
  return nextLocked;
 },[accountId,platform]);

 const setBatchLocked=useCallback((orders:readonly OrderPriceRuleTarget[],locked:boolean)=>{
  if(!accountId.trim()||!orders.length)return;
  const current=readStoredOrderPriceRules(accountId,platform);
  const next=setBatchOrderPriceLocked(current,orders,locked);
  setRules(next);
  writeStoredOrderPriceRules(accountId,platform,next);
 },[accountId,platform]);

 return {
  rules,
  getRule,
  isLocked,
  isProtected,
  setRule,
  toggleLock,
  setBatchLocked,
 };
}
