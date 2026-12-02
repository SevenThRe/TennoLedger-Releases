/** Apply snapshot and readiness independently as each settles; a slow or failed readiness query must not delay or discard a successful account snapshot. */
export async function refreshCollectionState<S,R>(
 load:()=>Promise<S>,
 readiness:()=>Promise<R>,
 current:()=>boolean,
 applySnapshot:(value:S)=>void,
 applyReadiness:(value:R)=>void,
){
 let loadError:string|null=null;
 let readinessError:string|null=null;
 const loadTask=Promise.resolve()
  .then(load)
  .then(
   value=>{if(current())applySnapshot(value);},
   reason=>{loadError=String(reason);},
  );
 const readinessTask=Promise.resolve()
  .then(readiness)
  .then(
   value=>{if(current())applyReadiness(value);},
   reason=>{readinessError=String(reason);},
  );
 await Promise.all([loadTask,readinessTask]);
 if(!current())return null;
 const errors:string[]=[];
 if(loadError!==null)errors.push(loadError);
 if(readinessError!==null)errors.push(readinessError);
 return errors;
}
