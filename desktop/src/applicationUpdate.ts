import {safeUpdateError,type MirrorId,type NetworkCheckReport} from './updateDiagnostics.ts';
import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import {check} from '@tauri-apps/plugin-updater';
import {incrementalPackage,resolveApplicationUpdate,type IncrementalOffer,type UpdateCheckOptions} from './incrementalUpdateModel';
import type {PackageUpdate} from './updateFlow';
export type UpdateConfiguration={configured:boolean;version?:string;portable?:boolean;mirrors?:{id:MirrorId;releaseUrl:string}[]};
export function checkUpdateNetwork():Promise<NetworkCheckReport>{
 return invoke<NetworkCheckReport>('update_network_check');
}
/** Invalid signatures fail closed; installed builds fall back to NSIS checks while portable builds stay incremental-only. */
export async function checkApplicationUpdate(options?:UpdateCheckOptions):Promise<PackageUpdate|null>{
 try{
  return await resolveApplicationUpdate({
   checkIncremental:()=>invoke<IncrementalOffer|null>('incremental_check'),
   createIncremental:offer=>incrementalPackage(offer,command=>invoke(command),receive=>listen<{downloaded:number;total:number}>('incremental-progress',({payload})=>receive(payload.downloaded))),
   checkLegacyInstaller:()=>check({timeout:15000}),
  },options);
 }catch(error){throw Error(safeUpdateError(error));}
}
