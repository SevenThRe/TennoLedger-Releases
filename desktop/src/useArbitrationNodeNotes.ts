import {useCallback,useEffect,useRef,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import {native} from './api';
import {useAccounts} from './AccountProvider';

export function useArbitrationNodeNotes(){
 const {scope,ready,switching}=useAccounts();
 const [data,setData]=useState<{scope:string;notes:Record<string,string>}>({scope:'',notes:{}});
 const [loading,setLoading]=useState(false);
 const [saving,setSaving]=useState(false);
 const [error,setError]=useState('');
 const [revision,setRevision]=useState(0);
 const generation=useRef(0);
 const scopeRef=useRef(scope);
 scopeRef.current=scope;

 const refresh=useCallback(()=>setRevision(n=>n+1),[]);

 useEffect(()=>{
  const request=++generation.current;
  let alive=true;
  setData({scope:'',notes:{}});
  setError('');
  setLoading(false);
  if(!native||!ready||switching)return;
  const current=()=>alive&&request===generation.current;
  const read=async()=>{
   setLoading(true);
   try{
    const map=await invoke<Record<string,string>>('arbitration_node_notes',{expectedScope:scope});
    if(current()){
     const cleaned:Record<string,string>={};
     for(const [k,v] of Object.entries(map??{})){
      if(typeof v==='string'&&v.trim().length>0)cleaned[k]=v;
     }
     setData({scope,notes:cleaned});
     setError('');
    }
   }catch(e){
    if(current())setError(String(e));
   }finally{
    if(current())setLoading(false);
   }
  };
  void read();
  const off=listen('arbitration-updated',()=>void read());
  return()=>{
   alive=false;
   generation.current++;
   void off.then(stop=>stop());
  };
 },[scope,ready,switching,revision]);

 const saveNote=useCallback(async(nodeId:string,note:string)=>{
  if(!native||!ready||switching||!nodeId)return;
  const expectedScope=scopeRef.current;
  setSaving(true);
  setError('');
  try{
   await invoke('arbitration_save_node_note',{expectedScope,node:nodeId,note});
   if(scopeRef.current===expectedScope){
    setData(prev=>{
     if(prev.scope!==expectedScope)return prev;
     const next={...prev.notes};
     if(note.trim().length>0)next[nodeId]=note;
     else delete next[nodeId];
     return {scope:expectedScope,notes:next};
    });
   }
  }catch(e){
   if(scopeRef.current===expectedScope)setError(String(e));
   throw e;
  }finally{
   setSaving(false);
  }
 },[ready,switching]);

 return {
  notes:data.scope===scope&&ready&&!switching?data.notes:{},
  canEdit:native&&ready&&!switching,
  loading,
  saving,
  error,
  saveNote,
  refresh,
 };
}
