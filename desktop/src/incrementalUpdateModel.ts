import type {PackageUpdate} from './updateFlow.ts';
export type IncrementalOffer={version:string;files:number;bytes:number;mirror?:'github'|'gitlab';transport?:'proxy'|'direct'};
export type UpdateCheckOptions={portable?:boolean};
export function incrementalPackage(offer:IncrementalOffer,rpc:(command:string)=>Promise<void>,subscribe:(receive:(downloaded:number)=>void)=>Promise<()=>void>):PackageUpdate{
 return {version:offer.version,async download(report){let previous=0;report({event:'Started',data:{contentLength:offer.bytes}});
  const unlisten=await subscribe(downloaded=>{const next=Math.max(previous,Math.min(offer.bytes,downloaded));report({event:'Progress',data:{chunkLength:next-previous}});previous=next;});
  try{await rpc('incremental_download');report({event:'Finished'});}finally{unlisten();}
 },install:()=>rpc('incremental_install'),close:async()=>{}};
}
export async function resolveApplicationUpdate(deps:{
 checkIncremental:()=>Promise<IncrementalOffer|null>;
 createIncremental:(offer:IncrementalOffer)=>PackageUpdate;
 checkLegacyInstaller:()=>Promise<PackageUpdate|null>;
},options?:UpdateCheckOptions):Promise<PackageUpdate|null>{
 const offer=await deps.checkIncremental();
 if(offer)return deps.createIncremental(offer);
 // Portable builds update in-place via signed incremental files only and never
 // fall back to the NSIS installer, which would install a separate copy into AppData.
 if(options?.portable)return null;
 return await deps.checkLegacyInstaller();
}
