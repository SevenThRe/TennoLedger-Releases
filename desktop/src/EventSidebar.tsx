import {WorldRailSidebar} from './WorldRail';
/** Existing call sites keep their navigation contract; all rail content is shared. */
export default function EventSidebar({page,onNavigate}:{page?:string;onNavigate:(page:string)=>void}){return <WorldRailSidebar page={page} onNavigate={onNavigate}/>;}
