import {useEffect,useRef,useState} from 'react';
import {empty,loadLedger,native,type Ledger} from './api';
import {listen} from '@tauri-apps/api/event';
import {rivenInventoryRefresh} from './rivenInventoryRefresh';

const LEDGER_PAGES=new Set(['overview','analytics']);

export function useLedger(page:string,scope='legacy-unassigned'){
 const activePage=LEDGER_PAGES.has(page);
 const blank:Ledger={data:empty,stats:{revenue:0,expenses:0,netFlow:0,count:0,items:[]}};
 const [current,setCurrent]=useState<{scope:string;ledger:Ledger}>(()=>({scope,ledger:blank}));
 const [error,setError]=useState(''),[loading,setLoading]=useState(false);
 const reader=useRef<ReturnType<typeof rivenInventoryRefresh<Ledger>>|null>(null);
 const activePageRef=useRef(activePage);
 activePageRef.current=activePage;
 useEffect(()=>{
  const active=rivenInventoryRefresh(loadLedger,value=>setCurrent({scope,ledger:value}),setLoading,setError);
  reader.current=active;
  const refresh=()=>{if(activePageRef.current)void active.refresh();};
  window.addEventListener('trades-updated',refresh);
  const off=native?listen('ledger-updated',refresh):null;
  return()=>{void off?.then(unlisten=>unlisten());active.dispose();if(reader.current===active)reader.current=null;window.removeEventListener('trades-updated',refresh);};
 },[scope]);
 useEffect(()=>{if(activePage)void reader.current?.refresh();},[scope,activePage,page]);
 return {...(current.scope===scope?current.ledger:blank),error,loading,refresh:()=>reader.current?.refresh()??Promise.resolve()};
}
