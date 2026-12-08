import {evaluate,fromAuction,type Auction,type Riven,type Wanted} from './rivenModel.ts';
export type MonitorConfig={id:string;name:string;wanted:Wanted;enabled:boolean;intervalSeconds:number;createdAt:string;notifySystem?:boolean};
export type MonitorReceipt={id:string;configId:string;configName:string;listingId:string;weaponSlug:string;price:number|null;at:string;read:boolean;link:string;similarity?:number;deliveryStatus?:'disabled'|'pending'|'accepted'|'failed';deliveryError?:string};
export type MonitorState={seen:string[];initialised:boolean;lastChecked:string|null;nextCheck:number;error:string};
export type MonitorData={configs:MonitorConfig[];receipts:MonitorReceipt[];states:Record<string,MonitorState>};
export function computeRivenSimilarity(riven:Pick<Riven,'attributes'>,wanted:Wanted):number{
 const pos=new Set(riven.attributes.filter(a=>a.positive).map(a=>a.slug));
 const neg=new Set(riven.attributes.filter(a=>!a.positive).map(a=>a.slug));
 const requiredPos=[...new Set(wanted.required.map(s=>s.trim()).filter(Boolean))];
 const requiredSet=new Set(requiredPos);
 const optionalPos=[...new Set(wanted.optional.map(s=>s.trim()).filter(s=>s&&!requiredSet.has(s)))];
 const wantedNeg=wanted.negative.trim();
 const wantAnyNeg=Boolean(wanted.negativeRequired)&&!wantedNeg;
 const requiredWeight=3;
 const optionalWeight=1.5;
 const negWeight=wantedNeg?(wanted.negativeOptional?1:2):wantAnyNeg?1:0;
 const totalWeight=requiredPos.length*requiredWeight+optionalPos.length*optionalWeight+negWeight;
 if(totalWeight<=0)return 100;
 let earned=0;
 for(const slug of requiredPos)if(pos.has(slug))earned+=requiredWeight;
 for(const slug of optionalPos)if(pos.has(slug))earned+=optionalWeight;
 if(wantedNeg){if(neg.has(wantedNeg))earned+=negWeight;}else if(wantAnyNeg&&neg.size>0){earned+=negWeight;}
 return Math.max(0,Math.min(100,Math.round((earned/totalWeight)*100)));
}
export function evaluateMonitorMatch(auction:Auction,wanted:Wanted):{match:boolean;similarity:number}{
 const riven=fromAuction(auction);
 const base=evaluate(riven,{...wanted,minSimilarity:null},auction.buyout_price);
 const similarity=computeRivenSimilarity(riven,wanted);
 const minSimilarity=wanted.minSimilarity??0;
 return {match:base.match&&similarity>=minSimilarity,similarity};
}
type Storage={getItem:(key:string)=>string|null;setItem:(key:string,value:string)=>void};
export function rivenMonitorScope(name:string|null|undefined,platform:string|undefined):string|null{
 return name?.trim()&&['pc','ps4','xbox','switch','mobile'].includes(platform??'')?JSON.stringify([platform,name.trim().toLowerCase()]):null;
}
export function validMonitorWanted(value:unknown):value is Wanted{
 if(!value||typeof value!=='object')return false;const w=value as Wanted;
 const attr=(v:unknown)=>typeof v==='string'&&v.length<=100&&/^[a-z0-9_ /.-]*$/.test(v);
 if([w.minPrice,w.minRerolls,w.minSimilarity].some(n=>n!=null&&(typeof n!=='number'||!Number.isSafeInteger(n)||n<0||n>10000000))||(w.minSimilarity??0)>100)return false;if([w.negativeRequired,w.negativeOptional].some(v=>v!==undefined&&typeof v!=='boolean'))return false;
 if((w.minPrice??0)>(w.maxPrice??10000000)||(w.minRerolls??0)>(w.maxRerolls??10000000))return false;
 return typeof w.weaponSlug==='string'&&/^[a-z0-9_()]{1,100}$/.test(w.weaponSlug)&&Array.isArray(w.required)&&w.required.length<=4&&w.required.every(attr)&&Array.isArray(w.optional)&&w.optional.length<=4&&w.optional.every(attr)&&attr(w.negative)&&[w.maxPrice,w.maxRerolls,w.maxMastery].every(n=>n===null||typeof n==='number'&&Number.isSafeInteger(n)&&n>=0&&n<=10000000);
}
const empty=():MonitorData=>({configs:[],receipts:[],states:{}});
const initial=():MonitorState=>({seen:[],initialised:false,lastChecked:null,nextCheck:0,error:''});
function validAuction(a:Auction){return a&&typeof a.id==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(a.id)&&a.item?.type==='riven'&&typeof a.closed==='boolean'&&typeof a.visible==='boolean'&&(a.buyout_price===null||typeof a.buyout_price==='number'&&Number.isFinite(a.buyout_price)&&a.buyout_price>0)&&Number.isInteger(a.item.mod_rank)&&a.item.mod_rank>=0&&a.item.mod_rank<=8&&Number.isInteger(a.item.mastery_level)&&a.item.mastery_level>=0&&Number.isInteger(a.item.re_rolls)&&a.item.re_rolls>=0&&Array.isArray(a.item.attributes)&&a.item.attributes.length>0&&a.item.attributes.every(x=>typeof x.url_name==='string'&&typeof x.positive==='boolean'&&Number.isFinite(x.value));}
function validConfig(c:MonitorConfig){return c&&typeof c.id==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(c.id)&&typeof c.name==='string'&&c.name.trim().length>0&&c.name.length<=80&&typeof c.enabled==='boolean'&&(c.notifySystem===undefined||typeof c.notifySystem==='boolean')&&Number.isInteger(c.intervalSeconds)&&c.intervalSeconds>=60&&c.intervalSeconds<=86400&&validMonitorWanted(c.wanted)&&Number.isFinite(Date.parse(c.createdAt));}
export function parseMonitorData(input:string|null):MonitorData{
 if(!input)return empty();if(input.length>2*1024*1024)throw Error('监控配置文件过大');
 const value=JSON.parse(input) as MonitorData;
 if(!value||!Array.isArray(value.configs)||value.configs.length>20||!value.configs.every(validConfig)||new Set(value.configs.map(c=>c.id)).size!==value.configs.length||!Array.isArray(value.receipts)||value.receipts.length>200||!value.states||typeof value.states!=='object')throw Error('监控配置格式无效；原始配置保留');
 const data=empty();data.configs=value.configs;
 for(const c of data.configs){const s=value.states[c.id];if(s&&Array.isArray(s.seen)&&s.seen.length<=2000&&s.seen.every(x=>typeof x==='string'&&x.length<=180)&&typeof s.initialised==='boolean'&&Number.isFinite(s.nextCheck)&&(s.lastChecked===null||Number.isFinite(Date.parse(s.lastChecked)))&&typeof s.error==='string')data.states[c.id]=s;}
 data.receipts=value.receipts.filter(r=>r&&typeof r.id==='string'&&typeof r.configId==='string'&&typeof r.configName==='string'&&typeof r.listingId==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(r.listingId)&&r.link===`https://warframe.market/auction/${r.listingId}`&&typeof r.weaponSlug==='string'&&(r.price===null||Number.isFinite(r.price)&&r.price>0)&&(r.similarity===undefined||typeof r.similarity==='number'&&Number.isFinite(r.similarity)&&r.similarity>=0&&r.similarity<=100)&&Number.isFinite(Date.parse(r.at))&&typeof r.read==='boolean');
 return data;
}
export const MAX_UNCACHED_WEAPONS_PER_TICK=3;
const RATE_LIMIT_ERROR=/\b429\b|限流|rate.?limit|频率/i;
const validApiAttr=(s:string)=>s.length>0&&s.length<=80&&!s.includes('..')&&!s.startsWith('/')&&!s.endsWith('/')&&!s.includes('//')&&/^[a-z0-9_/-]+$/.test(s);
export function rivenSearchBody(wanted?:Wanted):Record<string,unknown>{
 const body:Record<string,unknown>={sort_by:'price_asc'};
 if(!wanted)return body;
 const positive=[...new Set(wanted.required.map(s=>s.trim()).filter(validApiAttr))].slice(0,3);
 if(positive.length)body.positive_stats=positive;
 const neg=wanted.negative.trim();
 if(neg&&!wanted.negativeOptional&&validApiAttr(neg))body.negative_stats=[neg];
 if(wanted.maxPrice!=null||wanted.minPrice!=null)body.buyout_policy='with';
 if(wanted.maxMastery!=null&&Number.isInteger(wanted.maxMastery)&&wanted.maxMastery>=0&&wanted.maxMastery<=999999)body.mastery_rank_max=wanted.maxMastery;
 if(wanted.minRerolls!=null&&Number.isInteger(wanted.minRerolls)&&wanted.minRerolls>=0&&wanted.minRerolls<=999999)body.re_rolls_min=wanted.minRerolls;
 if(wanted.maxRerolls!=null&&Number.isInteger(wanted.maxRerolls)&&wanted.maxRerolls>=0&&wanted.maxRerolls<=999999)body.re_rolls_max=wanted.maxRerolls;
 return body;
}
export class RivenMonitorEngine{
 private scope:string|null=null;private data:MonitorData=empty();private generation=0;private running=false;private pendingTick=false;private pendingForce=false;private loadError='';
 private storage:Storage;private fetch:(weapon:string,platform:string,wanted?:Wanted)=>Promise<Auction[]>;private changed:()=>void;private now:()=>number;
 private delivery:((receipt:MonitorReceipt)=>Promise<{deliveryError?:string|null}>)|null=null;private deliveryGeneration=0;
 constructor(storage:Storage,fetch:(weapon:string,platform:string,wanted?:Wanted)=>Promise<Auction[]>,changed:()=>void,now=Date.now){this.storage=storage;this.fetch=fetch;this.changed=changed;this.now=now;}
 getSnapshot(){return {scope:this.scope,data:this.data,running:this.running,error:this.loadError};}
 setDelivery(delivery:((receipt:MonitorReceipt)=>Promise<{deliveryError?:string|null}>)|null){this.delivery=delivery;this.deliveryGeneration++;}
 setScope(scope:string|null){if(scope===this.scope)return;this.scope=scope;this.generation++;this.pendingTick=false;this.pendingForce=false;this.data=empty();this.loadError='';try{if(scope)this.data=parseMonitorData(this.storage.getItem('myframe.riven.monitor.v1:'+scope));}catch(e){this.loadError=String(e);}this.changed();}
 private persist(){if(!this.scope)throw Error('请先登录市场账号');if(this.loadError)throw Error(this.loadError);this.storage.setItem('myframe.riven.monitor.v1:'+this.scope,JSON.stringify(this.data));this.changed();}
 save(config:MonitorConfig){if(!validConfig(config))throw Error('名称、筛选或轮询间隔无效');if(!this.data.configs.some(c=>c.id===config.id)&&this.data.configs.length>=20)throw Error('最多保存20个查询');const old=this.data;const exists=this.data.configs.find(c=>c.id===config.id);this.data={...this.data,configs:[...this.data.configs.filter(c=>c.id!==config.id),structuredClone(config)],states:{...this.data.states}};if(exists&&JSON.stringify(exists.wanted)!==JSON.stringify(config.wanted))delete this.data.states[config.id];try{this.persist();}catch(e){this.data=old;throw e;}}
 toggle(id:string){const c=this.data.configs.find(c=>c.id===id);if(!c)return;this.save({...c,enabled:!c.enabled});}
 remove(id:string){const old=this.data;const states={...this.data.states};delete states[id];this.data={...this.data,configs:this.data.configs.filter(c=>c.id!==id),states};try{this.persist();}catch(e){this.data=old;throw e;}}
 markRead(id:string){const old=this.data;this.data={...this.data,receipts:this.data.receipts.map(r=>r.id===id?{...r,read:true}:r)};try{this.persist();}catch(e){this.data=old;throw e;}}
 async tick(force=false){
  if(this.running){if(this.scope&&!this.loadError){this.pendingTick=true;if(force)this.pendingForce=true;}return;}
  if(!this.scope||this.loadError)return;const scope=this.scope,generation=this.generation,deliveryGeneration=this.deliveryGeneration;const platform=JSON.parse(scope)[0] as string;
  this.running=true;this.changed();const books=new Map<string,Auction[]>();let uncachedWeapons=0;
  try{
   const ordered=[...this.data.configs].sort((a,b)=>(this.data.states[a.id]?.nextCheck??0)-(this.data.states[b.id]?.nextCheck??0));
   for(const config of ordered){
    if(generation!==this.generation)break;const current=this.data.configs.find(c=>c.id===config.id);const state=this.data.states[config.id]??initial();
    if(!current?.enabled||(!force&&state.nextCheck>this.now()))continue;
    try{
     const bookKey=config.wanted.weaponSlug+':'+JSON.stringify(rivenSearchBody(config.wanted));
     let rows=books.get(bookKey);
     if(!rows){
      if(uncachedWeapons>=MAX_UNCACHED_WEAPONS_PER_TICK)continue;
      uncachedWeapons++;
      rows=await this.fetch(config.wanted.weaponSlug,platform,config.wanted);
      if(!Array.isArray(rows))throw Error('挂牌来源格式变化');
      books.set(bookKey,rows);
     }
     if(rows.length&&!rows.some(validAuction))throw Error('挂牌字段不完整，未建立推测基线');
     if(generation!==this.generation)break;const latest=this.data.configs.find(c=>c.id===config.id);if(!latest?.enabled||JSON.stringify(latest.wanted)!==JSON.stringify(config.wanted))continue;
     const seen=new Set(state.seen),receipts:MonitorReceipt[]=[];
     for(const auction of rows){
      if(!validAuction(auction)||auction.closed||!auction.visible)continue;
      const key=auction.id+':'+String(auction.buyout_price);
      if(seen.has(key)){seen.delete(key);seen.add(key);continue;}
      seen.add(key);
      // The first successful sample establishes a baseline. Existing listings
      // are not retrospectively presented as newly listed alerts.
      if(!state.initialised)continue;
      const evaluation=evaluateMonitorMatch(auction,config.wanted);
      if(!evaluation.match)continue;
      receipts.push({id:config.id+':'+key,configId:config.id,configName:config.name,listingId:auction.id,weaponSlug:config.wanted.weaponSlug,price:auction.buyout_price,similarity:evaluation.similarity,at:new Date(this.now()).toISOString(),read:false,link:`https://warframe.market/auction/${auction.id}`,deliveryStatus:config.notifySystem?'pending':'disabled'});
     }
     receipts.sort((a,b)=>(b.similarity??0)-(a.similarity??0)||(a.price??Number.POSITIVE_INFINITY)-(b.price??Number.POSITIVE_INFINITY));
     const previous=this.data;
     this.data={...this.data,receipts:[...receipts,...this.data.receipts].slice(0,200),states:{...this.data.states,[config.id]:{seen:[...seen].slice(-2000),initialised:true,lastChecked:new Date(this.now()).toISOString(),nextCheck:this.now()+config.intervalSeconds*1000,error:''}}};
     try{this.persist();}catch(error){this.data=previous;throw error;}
     if(config.notifySystem)for(const receipt of receipts){
      if(generation!==this.generation)break;
      const activeConfig=this.data.configs.find(c=>c.id===config.id),allowed=activeConfig?.enabled===true&&activeConfig.notifySystem===true;
      let deliveryError:string|undefined;
      try{if(deliveryGeneration!==this.deliveryGeneration||!this.delivery||!allowed)throw Error('账号作用域已变化或通知未就绪，未投递');const outcome=await this.delivery(receipt);deliveryError=outcome.deliveryError??undefined;}catch(error){deliveryError=String(error);}
      if(generation!==this.generation)break;
      this.data={...this.data,receipts:this.data.receipts.map(row=>row.id===receipt.id?{...row,deliveryStatus:deliveryError?'failed':'accepted',deliveryError}:row)};
      // Channel failures stay visible and never trigger automatic re-delivery.
      try{this.persist();}catch{}
     }
    }catch(error){
     if(generation!==this.generation)break;
     const latest=this.data.configs.find(c=>c.id===config.id);
     if(latest&&JSON.stringify(latest.wanted)===JSON.stringify(config.wanted)){
      this.data={...this.data,states:{...this.data.states,[config.id]:{...state,error:String(error),nextCheck:this.now()+Math.max(60000,config.intervalSeconds*1000)}}};
      try{this.persist();}catch{}
     }
     if(RATE_LIMIT_ERROR.test(String(error)))break;
    }
   }
  }finally{
   this.running=false;
   const rerun=this.pendingTick&&!!this.scope&&!this.loadError;
   const rerunForce=this.pendingForce;
   this.pendingTick=false;
   this.pendingForce=false;
   this.changed();
   if(rerun)void this.tick(rerunForce);
  }
 }
}

