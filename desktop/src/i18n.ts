import {invoke,isTauri} from '@tauri-apps/api/core';
import {emit,listen} from '@tauri-apps/api/event';
import {registerUiLangResolver} from './api.ts';
import {localizeBackendError,type BackendErrorLang} from './backendErrorModel.ts';
import {registerTauriCoreLangResolver} from './tauriCoreLocalized.ts';
import {languagePreference,launcherUiLanguage,followWarframeLanguage} from './languageModel';
import {readLanguagePacks,builtinLanguages,packsKey,languageKey} from './settingsModel';
import i18n from 'i18next';
import {initReactI18next} from 'react-i18next';
export const zh={world:'计时与警报',routine:'日常与周常',market:'市场交易',rivens:'紫卡市场',foundry:'铸造厂',mastery:'精通助手',inventory:'库存',overview:'资产总览',analytics:'交易分析',relic:'遗物规划',settings:'设置',import:'导入 JSON',export:'导出数据',empty:'导入统计或交易记录开始使用',revenue:'出售收入',expenses:'购买支出',net:'白金净流入',records:'记录数',platinum:'白金',credits:'现金',endo:'内融核心',completion:'收集完成度',date:'日期',name:'物品',bought:'买入数量',sold:'卖出数量',pending:'尚未接入',local:'本地数据',desktop:'桌面模式 · SQLite',preview:'浏览器预览 · 不保存数据',replace:'导入将替换当前统计和交易记录，建议先导出备份。',error:'操作失败',offline:'独立运行 / 离线优先',noData:'暂无记录',trades:'交易记录',language:'界面语言',addLanguage:'导入语言包',ocrNote:'本地原生 Rust PP-OCRv4 识别子进程与 DXGI/GDI 局部 ROI 窗口采集已接入，纯离线运行。',cashNote:'净流入 = 出售收入 − 购买支出，不是按成本核算的已实现利润。',dbNote:'桌面数据保存在应用数据目录的 myframe.sqlite3。导出文件不包含原产品用户哈希。',itemNote:'支持 TennoLedger 与 AlecaFrame 交易记录，包含多物品买卖和交换。',sample:'下载交易格式示例',resources:'当前图片为本机参考资源，开源发行前须替换或核实授权。'};
export const en:Record<keyof typeof zh,string>={world:'Timers & Alerts',routine:'Daily & Weekly',market:'Market',rivens:'Riven market',foundry:'Foundry',mastery:'Mastery helper',inventory:'Inventory',overview:'Asset overview',analytics:'Trading analytics',relic:'Relic planner',settings:'Settings',import:'Import JSON',export:'Export data',empty:'Import statistics or trades to begin',revenue:'Sales revenue',expenses:'Purchases',net:'Net platinum flow',records:'Records',platinum:'Platinum',credits:'Credits',endo:'Endo',completion:'Completion',date:'Date',name:'Item',bought:'Bought',sold:'Sold',pending:'Not connected',local:'Local data',desktop:'Desktop · SQLite',preview:'Browser preview · No persistence',replace:'Import replaces all current statistics and trades. Export a backup first.',error:'Operation failed',offline:'Independent / Local first',noData:'No records',trades:'Trades',language:'Interface language',addLanguage:'Import language pack',ocrNote:'Native Rust PP-OCRv4 OCR worker and DXGI/GDI ROI window capture are active and run fully offline.',cashNote:'Net flow = sales revenue − purchases. This is not realized cost-basis profit.',dbNote:'Desktop data is stored in the app data directory as myframe.sqlite3. Exports exclude the original user hash.',itemNote:'Accepts TennoLedger and AlecaFrame trades, including multi-item sales, purchases and exchanges.',sample:'Download trade schema example',resources:'Images are local reference assets. Verify permission or replace before open-source distribution.'};
let packs:ReturnType<typeof readLanguagePacks>=[];
function refreshLanguagePacks(){
 try{packs=readLanguagePacks(localStorage.getItem(packsKey));}catch{}
 return packs;
}
refreshLanguagePacks();
export function currentLanguagePreference(){
 try{
  const latest=refreshLanguagePacks();
  return languagePreference(localStorage.getItem(languageKey),[...builtinLanguages,...latest]);
 }catch{return followWarframeLanguage;}
}
async function launcherLanguage(){
 try{return isTauri()?launcherUiLanguage(await invoke('warframe_launcher_language')):'en';}catch{return 'en';}
}
function registerLanguagePacks(list:ReturnType<typeof readLanguagePacks>){
 for(const pack of list){
  i18n.addResourceBundle(pack.id,'translation',pack.messages,true,true);
 }
}
async function applyLanguagePreference(preference:string,persist:boolean,broadcast:boolean){
 try{packs=readLanguagePacks(localStorage.getItem(packsKey));}catch{}
 registerLanguagePacks(packs);
 const valid=languagePreference(preference,[...builtinLanguages,...packs]);
 const language=valid===followWarframeLanguage?await launcherLanguage():valid;
 if(persist){
  try{localStorage.setItem(languageKey,valid);}catch{}
 }
 if(i18n.language!==language||!i18n.hasResourceBundle(language,'translation')){
  await i18n.changeLanguage(language);
 }
 if(typeof document!=='undefined'&&document.documentElement){
  document.documentElement.lang=language;
 }
 if(broadcast&&isTauri()){
  void emit('language-updated',{language:valid}).catch(()=>{});
 }
}
export async function changeUiLanguage(preference:string){
 await applyLanguagePreference(preference,true,true);
}
export const i18nReady=(async()=>{
 const preference=currentLanguagePreference();
 const language=preference===followWarframeLanguage?await launcherLanguage():preference;
 await i18n.use(initReactI18next).init({lng:language,fallbackLng:'en',resources:{'zh-CN':{translation:zh},en:{translation:en},...Object.fromEntries(packs.map(p=>[p.id,{translation:p.messages}]))},interpolation:{escapeValue:false}});
 if(typeof document!=='undefined'&&document.documentElement){
  document.documentElement.lang=language;
 }
 if(typeof window!=='undefined'&&typeof window.addEventListener==='function'){
  window.addEventListener('storage',(e:StorageEvent)=>{
   if(e.key===languageKey||e.key===packsKey||e.key===null){
    let rawPreference=followWarframeLanguage;
    try{rawPreference=localStorage.getItem(languageKey)??followWarframeLanguage;}catch{}
    void applyLanguagePreference(rawPreference,false,false);
   }
  });
 }
 if(isTauri()){
  void listen<{language?:string}>('language-updated',event=>{
   const next=typeof event.payload?.language==='string'?event.payload.language.trim():'';
   if(next)void applyLanguagePreference(next,false,false);
  }).catch(()=>{});
 }
})();
export function currentUiLang():BackendErrorLang{
 const lang=String(i18n.resolvedLanguage||i18n.language||'').toLowerCase();
 if(lang.startsWith('zh'))return 'zh';
 if(lang)return 'en';
 try{
  const docLang=typeof document!=='undefined'?String(document.documentElement.lang||'').toLowerCase():'';
  if(docLang.startsWith('zh'))return 'zh';
 }catch{}
 return 'en';
}
export function formatBackendError(err:unknown,lang?:BackendErrorLang):string{
 return localizeBackendError(err,lang??currentUiLang());
}
registerUiLangResolver(currentUiLang);
registerTauriCoreLangResolver(currentUiLang);
export default i18n;
