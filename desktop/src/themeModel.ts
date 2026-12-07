import {MOTION_PRESETS,parseThemeMotion,type ThemeMotionConfig} from './motionModel.ts';
/** AlecaFrame 3.0.4 modals.js exposes these 22 independent color properties. */
export const themeSlots=['color-bg-1','color-bg-2','color-bg-3','color-card','color-card-hover','color-card-active','color-tab','color-tab-hover','color-tab-active','color-buy','color-buy-hover','color-buy-active','color-sell','color-sell-hover','color-sell-active','color-navigation','color-navigation-hover','color-navigation-active','color-text','color-text-bg','color-icons','color-icons-bg'] as const;
export type ThemeSlot=typeof themeSlots[number];
export type ThemePalette=Record<ThemeSlot,string>;
export type ThemeColors={background:string;panel:string;raised:string;border:string;text:string;muted:string;accent:string;accentText:string};
export type Theme={schemaVersion:2;id:string;name:string;author:string;colors:ThemeColors;palette:ThemePalette;applyToOverlays:boolean;iconBase64?:string;motion?:ThemeMotionConfig};
export type ThemePresetCategory='dark'|'light';
export type ThemePresetMeta={category:ThemePresetCategory;enName:string;taglineZh:string;taglineEn:string};
export const themeKey='myframe.theme.v1'; // Retain storage key for lossless v1 migration.
export const themeLibraryKey='myframe.theme.library.v2';
export const defaultPalette:ThemePalette={'color-bg-1':'#101623','color-bg-2':'#171e30','color-bg-3':'#20283e','color-card':'#20283e','color-card-hover':'#272f47','color-card-active':'#313a58','color-tab':'#432289','color-tab-hover':'#5e44af','color-tab-active':'#5923cb','color-buy':'#1c4d46','color-buy-hover':'#24675d','color-buy-active':'#11a64f','color-sell':'#512939','color-sell-hover':'#75314c','color-sell-active':'#af2d2d','color-navigation':'#8a8c95','color-navigation-hover':'#ccccce','color-navigation-active':'#ffffff','color-text':'#ffffff','color-text-bg':'#ffffff','color-icons':'#ffffff','color-icons-bg':'#ffffff'};
const defaultColors:ThemeColors={background:'#101623',panel:'#171e30',raised:'#20283e',border:'#394155',text:'#ffffff',muted:'#aebbd3',accent:'#5923cb',accentText:'#ffffff'};
const aliases:Partial<Record<ThemeSlot,keyof ThemeColors>>={'color-bg-1':'background','color-bg-2':'panel','color-card':'raised','color-tab-active':'accent','color-text':'text','color-text-bg':'accentText'};
function migrate(colors:ThemeColors):ThemePalette{return {...defaultPalette,'color-bg-1':colors.background,'color-bg-2':colors.panel,'color-bg-3':colors.raised,'color-card':colors.raised,'color-card-hover':colors.raised,'color-card-active':colors.raised,'color-tab':colors.accent,'color-tab-hover':colors.accent,'color-tab-active':colors.accent,'color-navigation':colors.muted,'color-navigation-active':colors.accentText,'color-text':colors.text,'color-text-bg':colors.accentText,'color-icons':colors.text,'color-icons-bg':colors.accentText};}
function preset(id:string,name:string,colors:ThemeColors,paletteOverrides:Partial<ThemePalette>={},motion?:ThemeMotionConfig):Theme{
 const palette:ThemePalette={...migrate(colors),...paletteOverrides};
 return {schemaVersion:2,id,name,author:'TennoLedger',applyToOverlays:true,colors,palette,...(motion?{motion}:{})}
}
export const themePresets:Theme[]=[
 preset('aleca','Aleca 原版',defaultColors,{...defaultPalette},MOTION_PRESETS.orokin),
 preset('discord-dark','Discord 炭灰',{background:'#1e1f22',panel:'#2b2d31',raised:'#313338',border:'#3f4147',text:'#f2f3f5',muted:'#b5bac1',accent:'#5865f2',accentText:'#ffffff'},{'color-card-hover':'#383a40','color-card-active':'#404249','color-tab':'#4752c4','color-tab-hover':'#5865f2','color-tab-active':'#5865f2','color-buy':'#1b5e3c','color-buy-hover':'#22754b','color-buy-active':'#23a55a','color-sell':'#6e2329','color-sell-hover':'#8c2b33','color-sell-active':'#da373c','color-navigation':'#949ba4','color-navigation-hover':'#dbdee1'},MOTION_PRESETS.snappy),
 preset('linear-graphite','线性石墨 (Linear)',{background:'#0e1015',panel:'#14171f',raised:'#1b1f2a',border:'#2a3040',text:'#f3f5f9',muted:'#a8b0c0',accent:'#4f46e5',accentText:'#ffffff'},{'color-card-hover':'#232836','color-card-active':'#2c3242','color-tab':'#3c36b5','color-tab-hover':'#4f46e5','color-tab-active':'#4f46e5','color-buy':'#164e3f','color-buy-hover':'#1d6653','color-buy-active':'#109c68','color-sell':'#5e2432','color-sell-hover':'#7a2e40','color-sell-active':'#bd334d','color-navigation':'#98a1b3','color-navigation-hover':'#d8deeb'},MOTION_PRESETS.snappy),
 preset('midnight','午夜深蓝 (GitHub)',{background:'#0d1117',panel:'#161b22',raised:'#21262d',border:'#30363d',text:'#e6edf3',muted:'#9da7b3',accent:'#1f6feb',accentText:'#ffffff'},{'color-card-hover':'#292f38','color-card-active':'#323944','color-tab':'#1958bd','color-tab-hover':'#1f6feb','color-tab-active':'#1f6feb','color-buy':'#174f38','color-buy-hover':'#1e6648','color-buy-active':'#238636','color-sell':'#5e2328','color-sell-hover':'#7a2c33','color-sell-active':'#da3633','color-navigation':'#919ba8','color-navigation-hover':'#d0d7de'},MOTION_PRESETS.orokin),
 preset('nord-slate','北欧极光 (Nord)',{background:'#242933',panel:'#2e3440',raised:'#3b4252',border:'#4c566a',text:'#eceff4',muted:'#b8c2d4',accent:'#43658f',accentText:'#ffffff'},{'color-card-hover':'#434c5e','color-card-active':'#4c566a','color-tab':'#375478','color-tab-hover':'#43658f','color-tab-active':'#43658f','color-buy':'#2a5443','color-buy-hover':'#356954','color-buy-active':'#418268','color-sell':'#662e36','color-sell-hover':'#803943','color-sell-active':'#a84652','color-navigation':'#adb8cc','color-navigation-hover':'#e5e9f0'},MOTION_PRESETS.fluid),
 preset('catppuccin-mocha','摩卡暖灰 (Catppuccin)',{background:'#181825',panel:'#1e1e2e',raised:'#292a3d',border:'#3d3f59',text:'#cdd6f4',muted:'#a6adc8',accent:'#6747c7',accentText:'#ffffff'},{'color-card-hover':'#313244','color-card-active':'#3c3e54','color-tab':'#5538ab','color-tab-hover':'#6747c7','color-tab-active':'#6747c7','color-buy':'#1e5246','color-buy-hover':'#266959','color-buy-active':'#2a8f6f','color-sell':'#66293d','color-sell-hover':'#80334d','color-sell-active':'#b83d62','color-navigation':'#9ca3bf','color-navigation-hover':'#cdd6f4'},MOTION_PRESETS.fluid),
 preset('jade','松青护眼 (Everforest)',{background:'#0f1918',panel:'#162422',raised:'#1f322f',border:'#314d48',text:'#ebf5ee',muted:'#9fc2b4',accent:'#1b755a',accentText:'#ffffff'},{'color-card-hover':'#273f3b','color-card-active':'#304d48','color-tab':'#155945','color-tab-hover':'#1b755a','color-tab-active':'#1b755a','color-navigation':'#93b8aa','color-navigation-hover':'#d2ebe1'},MOTION_PRESETS.orokin),
 preset('obsidian-hc','OLED 纯黑高对比',{background:'#050608',panel:'#0c0e14',raised:'#141822',border:'#3c465c',text:'#ffffff',muted:'#c2cce0',accent:'#4a2bd6',accentText:'#ffffff'},{'color-card-hover':'#1d2333','color-card-active':'#262e42','color-tab':'#3c22b0','color-tab-hover':'#4a2bd6','color-tab-active':'#4a2bd6','color-buy':'#0f5c43','color-buy-hover':'#147555','color-buy-active':'#119464','color-sell':'#7a1c2e','color-sell-hover':'#942238','color-sell-active':'#b82840','color-navigation':'#b8c2d6','color-navigation-hover':'#ffffff'},MOTION_PRESETS.reduced),
 preset('paper-ivory','羊皮纸浅色 (Paper)',{background:'#f6f3ec',panel:'#ede8dd',raised:'#e4ddd0',border:'#c7beae',text:'#1f1c18',muted:'#575046',accent:'#5c31b5',accentText:'#ffffff'},{'color-card':'#ffffff','color-card-hover':'#f2ede4','color-card-active':'#e6dfd3','color-bg-3':'#463e52','color-tab':'#4f2b99','color-tab-hover':'#5c31b5','color-tab-active':'#5c31b5','color-buy':'#19614a','color-buy-hover':'#144f3c','color-buy-active':'#0f4232','color-sell':'#8a2638','color-sell-hover':'#731f2e','color-sell-active':'#5e1825','color-navigation':'#4f483e','color-navigation-hover':'#29241e','color-navigation-active':'#ffffff','color-text':'#1f1c18','color-text-bg':'#ffffff','color-icons':'#2b2620','color-icons-bg':'#ffffff'},MOTION_PRESETS.orokin),
 preset('relay-daylight','晴空浅色 (GitHub Light)',{background:'#f6f8fa',panel:'#eaeff5',raised:'#dfe6ef',border:'#bcc8d6',text:'#15202b',muted:'#47596b',accent:'#1d5fa8',accentText:'#ffffff'},{'color-card':'#ffffff','color-card-hover':'#edf2f8','color-card-active':'#dfe8f2','color-bg-3':'#33475c','color-tab':'#1a5494','color-tab-hover':'#1d5fa8','color-tab-active':'#1d5fa8','color-buy':'#176148','color-buy-hover':'#124f3a','color-buy-active':'#0e402f','color-sell':'#8f2839','color-sell-hover':'#78202f','color-sell-active':'#611825','color-navigation':'#425466','color-navigation-hover':'#1c2a38','color-navigation-active':'#ffffff','color-text':'#15202b','color-text-bg':'#ffffff','color-icons':'#1f2f3f','color-icons-bg':'#ffffff'},MOTION_PRESETS.snappy),
 preset('discord-light','Discord 浅灰',{background:'#f2f3f5',panel:'#e8eaee',raised:'#dcdfe6',border:'#c4c9d4',text:'#1e1f22',muted:'#4e5058',accent:'#4752c4',accentText:'#ffffff'},{'color-card':'#ffffff','color-card-hover':'#ebedf0','color-card-active':'#e0e3e8','color-bg-3':'#383a40','color-tab':'#3c45a5','color-tab-hover':'#4752c4','color-tab-active':'#4752c4','color-buy':'#18603c','color-buy-hover':'#134f31','color-buy-active':'#0e3d26','color-sell':'#9e262b','color-sell-hover':'#851f23','color-sell-active':'#6b181c','color-navigation':'#4e5058','color-navigation-hover':'#1e1f22','color-navigation-active':'#ffffff','color-text':'#1e1f22','color-text-bg':'#ffffff','color-icons':'#313338','color-icons-bg':'#ffffff'},MOTION_PRESETS.snappy),
];
export const themePresetMeta:Record<string,ThemePresetMeta>={
 aleca:{category:'dark',enName:'Aleca Default',taglineZh:'经典深蓝紫基准，均衡精密动效',taglineEn:'Classic deep navy-violet baseline with balanced motion'},
 'discord-dark':{category:'dark',enName:'Discord Ash',taglineZh:'还原 Discord 扁平炭灰三层表面与 Blurple 强调色',taglineEn:'Authentic Discord matte charcoal surfaces with Blurple accent'},
 'linear-graphite':{category:'dark',enName:'Linear Graphite',taglineZh:'中性冷黑极简桌面风格，低噪音高聚焦',taglineEn:'Neutral graphite desktop aesthetic built for high focus'},
 midnight:{category:'dark',enName:'GitHub Midnight',taglineZh:'深海蓝灰代码编辑器质感，长时间低眩光',taglineEn:'Deep slate-blue dark mode inspired by GitHub Dark'},
 'nord-slate':{category:'dark',enName:'Nord Slate',taglineZh:'低饱和北欧冰岩灰蓝，柔和耐看护眼',taglineEn:'Low-glare arctic slate-blue palette for long sessions'},
 'catppuccin-mocha':{category:'dark',enName:'Catppuccin Mocha',taglineZh:'柔和暖调深紫灰与薰衣草强调，舒展弹簧动效',taglineEn:'Warm muted mocha surfaces with lavender accent & fluid motion'},
 jade:{category:'dark',enName:'Everforest Jade',taglineZh:'温润低饱和松青护眼配色，对比清晰柔和',taglineEn:'Muted botanical jade surfaces with crisp legibility'},
 'obsidian-hc':{category:'dark',enName:'OLED Obsidian HC',taglineZh:'纯黑高对比 + 轻量淡入无干扰模式',taglineEn:'OLED pure black high contrast with subtle reduced motion'},
 'paper-ivory':{category:'light',enName:'Warm Paper (Light)',taglineZh:'温润羊皮纸浅色，WCAG AA 高可读',taglineEn:'Warm paper daylight theme with WCAG AA contrast'},
 'relay-daylight':{category:'light',enName:'GitHub Daylight (Light)',taglineZh:'清澈日间冷白浅色，利落极速动效',taglineEn:'Crisp daylight slate-white with snappy feedback'},
 'discord-light':{category:'light',enName:'Discord Light',taglineZh:'干净中性浅灰白底与深 Blurple 按钮',taglineEn:'Clean neutral light surfaces with crisp Blurple accents'},
};
const hex=(value:unknown):value is string=>typeof value==='string'&&/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(value);
function safeIcon(value:unknown){if(value===undefined||value==='')return undefined;if(typeof value!=='string'||value.length>22000||!/^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(value))throw Error('主题图标必须为15KB以内PNG');const bytes=atob(value);if(bytes.length>15000||bytes.length<24||bytes.slice(12,16)!=='IHDR')throw Error('主题图标无效');const dimension=(at:number)=>((bytes.charCodeAt(at)*2**24)+(bytes.charCodeAt(at+1)<<16)+(bytes.charCodeAt(at+2)<<8)+bytes.charCodeAt(at+3));if(dimension(16)<1||dimension(20)<1||dimension(16)>1024||dimension(20)>1024)throw Error('主题图标尺寸过大');return value;}
function paletteFromCss(input:string):ThemePalette{if(input.length>16384)throw Error('主题颜色文本过大');const palette={...defaultPalette},seen=new Set<string>();for(const line of input.replace(/\r/g,'').split('\n')){if(!line.trim())continue;const match=/^\s*--(color-[a-z0-9-]+)\s*:\s*(#[a-f0-9]{6}(?:[a-f0-9]{2})?)\s*;?\s*$/i.exec(line);if(!match||!themeSlots.includes(match[1] as ThemeSlot)||seen.has(match[1]))throw Error('主题包含未知、重复或无效颜色');seen.add(match[1]);palette[match[1] as ThemeSlot]=match[2].toLowerCase();}if(!seen.size)throw Error('主题颜色为空');return palette;}
function colorsFromPalette(palette:ThemePalette):ThemeColors{
 const colors={...defaultColors};
 for(const [slot,key] of Object.entries(aliases))colors[key as keyof ThemeColors]=palette[slot as ThemeSlot];
 const bg1=palette['color-bg-1'];
 const bg2=palette['color-bg-2'];
 const text=palette['color-text'];
 const light=relativeLuminance(bg1)>0.4;
 colors.border=mixHex(text,bg2,light?0.22:0.18);
 const navCandidate=palette['color-navigation-hover'];
 colors.muted=contrastRatio(navCandidate,bg1)>=4.5?navCandidate:mixHex(text,bg1,0.72);
 return colors;
}
export function parseTheme(value:unknown):Theme{
 if(typeof value==='string')return parseTheme({name:'导入主题',author:'',colorData:value});
 if(typeof value!=='object'||!value||Array.isArray(value))throw Error('主题格式无效');const t=value as Record<string,unknown>;
 const compatible=typeof t.colorData==='string'&&t.schemaVersion===undefined;
 if(!compatible&&t.schemaVersion!==1&&t.schemaVersion!==2)throw Error('主题版本无效');
 if(typeof t.name!=='string'||!t.name.trim()||t.name.length>64||/[\x00-\x1f]/.test(t.name)||typeof t.author!=='string'||t.author.length>64||/[\x00-\x1f]/.test(t.author))throw Error('主题字段无效');
 let colors:ThemeColors,palette:ThemePalette;
 if(compatible){palette=paletteFromCss(t.colorData as string);colors=colorsFromPalette(palette);}else{
  if(typeof t.applyToOverlays!=='boolean'||!t.colors||typeof t.colors!=='object'||Array.isArray(t.colors))throw Error('主题字段无效');
  const raw=t.colors as Record<string,unknown>;colors={...defaultColors};for(const k of Object.keys(colors) as (keyof ThemeColors)[]){if(!hex(raw[k]))throw Error('主题颜色必须是六位或八位十六进制颜色');colors[k]=raw[k].toLowerCase();}
  if(t.schemaVersion===1)palette=migrate(colors);else{if(!t.palette||typeof t.palette!=='object'||Array.isArray(t.palette))throw Error('主题颜色槽缺失');palette={...defaultPalette};for(const slot of themeSlots){const raw=(t.palette as Record<string,unknown>)[slot];if(!hex(raw))throw Error('主题颜色槽无效');palette[slot]=raw.toLowerCase();}}
 }
 const iconBase64=safeIcon(t.iconBase64);
 const motion=t.motion!==undefined?parseThemeMotion(t.motion):undefined;
 return {schemaVersion:2,id:typeof t.id==='string'&&/^[a-z0-9-]{1,64}$/.test(t.id)?t.id:'custom',name:t.name.trim(),author:t.author.trim(),colors,palette,applyToOverlays:compatible?true:t.applyToOverlays as boolean,...(iconBase64?{iconBase64}:{}),...(motion?{motion}:{})};
}
export function parseThemeText(text:string):Theme{if(text.length>65536)throw Error('主题文件过大');return text.trim().startsWith('{')?parseTheme(JSON.parse(text)):parseTheme(text);}
export function readTheme(raw:string|null):Theme|null{if(!raw)return null;try{return parseThemeText(raw);}catch{return null;}}
export function serializeTheme(theme:Theme){return JSON.stringify(parseTheme(theme),null,2);}
export function serializeThemeCss(theme:Theme){const clean=parseTheme(theme);return themeSlots.map(slot=>'--'+slot+': '+clean.palette[slot]+';').join('\r\n');}
export function serializeAlecaTheme(theme:Theme){const clean=parseTheme(theme);return JSON.stringify({name:clean.name,author:clean.author,iconBase64:clean.iconBase64??'',colorData:serializeThemeCss(clean),creationDate:new Date().toISOString(),...(clean.motion?{motion:clean.motion}:{})},null,2);}
export function changeThemeSlot(theme:Theme,slot:ThemeSlot,value:string):Theme{if(!hex(value))throw Error('主题颜色无效');const colors={...theme.colors};if(aliases[slot])colors[aliases[slot]!]=value.toLowerCase();return parseTheme({...theme,id:'custom',colors,palette:{...theme.palette,[slot]:value}});}
export function changeThemeMotion(theme:Theme,motion:ThemeMotionConfig):Theme{return parseTheme({...theme,motion:parseThemeMotion(motion)});}
export function themeProperties(theme:Theme|null,overlay=false):Record<string,string>{if(!theme||overlay&&!theme.applyToOverlays)return {};const clean=parseTheme(theme),properties:Record<string,string>={};for(const [key,value]of Object.entries(clean.colors))properties['--theme-'+key.replace(/[A-Z]/g,v=>'-'+v.toLowerCase())]=value;for(const slot of themeSlots)properties['--'+slot]=clean.palette[slot];return properties;}
function mixHex(a:string,b:string,weightA:number):string{
 const [ar,ag,ab]=hexToRgb(a);
 const [br,bg,bb]=hexToRgb(b);
 const w=Math.max(0,Math.min(1,weightA));
 const ch=(x:number,y:number)=>Math.round(x*w+y*(1-w)).toString(16).padStart(2,'0');
 return `#${ch(ar,br)}${ch(ag,bg)}${ch(ab,bb)}`;
}
export function deriveTabLighter(theme:Theme):string{
 const active=theme.palette['color-tab-active'];
 const bg=theme.palette['color-bg-1'];
 const light=isLightTheme(theme);
 const target=light?'#141c2b':'#ffffff';
 let candidate=mixHex(active,target,light?0.82:0.52);
 if(contrastRatio(candidate,bg)<4.5){
  candidate=mixHex(active,target,light?0.55:0.28);
 }
 return candidate;
}
export function themeDerivedProperties(theme:Theme|null,overlay=false):Record<string,string>{
 if(!theme||overlay&&!theme.applyToOverlays)return {};
 const clean=parseTheme(theme);
 const tabLighter=deriveTabLighter(clean);
 const light=isLightTheme(clean);
 return {
  '--color-tab-lighter':tabLighter,
  '--ui-focus-ring':tabLighter,
  '--ui-accent':tabLighter,
  '--ui-accent-soft':light?'color-mix(in srgb, var(--color-tab-active) 13%, transparent)':'color-mix(in srgb, var(--color-tab-active) 22%, transparent)',
  '--ui-accent-border':light?'color-mix(in srgb, var(--color-tab-active) 42%, var(--ui-line-strong))':'color-mix(in srgb, var(--color-tab-lighter) 52%, var(--ui-line-strong))',
  '--ui-success':light?'#146c43':'#6ee7b7',
  '--ui-warning':light?'#945b00':'#f2d594',
  '--ui-danger':light?'#b42336':'#ffb8bb',
  '--ui-surface-subtle':light?'rgba(15, 23, 42, 0.045)':'rgba(255, 255, 255, 0.04)',
  '--ui-shadow-md':light?'0 10px 26px rgba(15, 23, 42, 0.14)':'0 12px 28px rgba(0, 0, 0, 0.42)',
  '--ui-shadow-lg':light?'0 22px 54px rgba(15, 23, 42, 0.2)':'0 24px 64px rgba(0, 0, 0, 0.56)',
  '--ui-line':light?'rgba(15, 23, 42, 0.14)':'color-mix(in srgb, var(--color-text) 14%, transparent)',
  '--ui-line-strong':light?'rgba(15, 23, 42, 0.26)':'color-mix(in srgb, var(--color-text) 25%, transparent)',
 };
}
export function readThemeLibrary(raw:string|null):Theme[]{if(!raw)return [];try{const values:unknown=JSON.parse(raw);if(!Array.isArray(values)||values.length>50)return [];const themes:Theme[]=[];for(const value of values){try{themes.push(parseTheme(value));}catch{}}return themes;}catch{return [];}}
export function addThemePreset(library:readonly Theme[],theme:Theme):Theme[]{const clean=parseTheme(theme),next=library.filter(t=>t.name!==clean.name||t.author!==clean.author);if(next.length>=50)throw Error('最多保存50个主题');return [...next,clean];}

export type ThemeContrastIssue={
 pair:string;
 fgSlot:ThemeSlot;
 bgSlot:ThemeSlot;
 ratio:number;
 required:number;
};

export type ThemeContrastAudit={
 pass:boolean;
 isLight:boolean;
 minTextRatio:number;
 minUiRatio:number;
 issues:ThemeContrastIssue[];
};

const CONTRAST_PAIRS:readonly {pair:string;fgSlot:ThemeSlot;bgSlot:ThemeSlot;required:number}[]=[
 {pair:'text/bg-1',fgSlot:'color-text',bgSlot:'color-bg-1',required:4.5},
 {pair:'text/bg-2',fgSlot:'color-text',bgSlot:'color-bg-2',required:4.5},
 {pair:'text/card',fgSlot:'color-text',bgSlot:'color-card',required:4.5},
 {pair:'text/card-hover',fgSlot:'color-text',bgSlot:'color-card-hover',required:4.5},
 {pair:'text/card-active',fgSlot:'color-text',bgSlot:'color-card-active',required:4.5},
 {pair:'text-bg/bg-3',fgSlot:'color-text-bg',bgSlot:'color-bg-3',required:4.5},
 {pair:'text-bg/tab',fgSlot:'color-text-bg',bgSlot:'color-tab',required:4.5},
 {pair:'text-bg/tab-hover',fgSlot:'color-text-bg',bgSlot:'color-tab-hover',required:4.5},
 {pair:'text-bg/tab-active',fgSlot:'color-text-bg',bgSlot:'color-tab-active',required:4.5},
 {pair:'text-bg/buy',fgSlot:'color-text-bg',bgSlot:'color-buy',required:4.5},
 {pair:'text-bg/sell',fgSlot:'color-text-bg',bgSlot:'color-sell',required:4.5},
 {pair:'nav/bg-1',fgSlot:'color-navigation',bgSlot:'color-bg-1',required:4.5},
 {pair:'nav-hover/bg-1',fgSlot:'color-navigation-hover',bgSlot:'color-bg-1',required:4.5},
 {pair:'nav-hover/bg-2',fgSlot:'color-navigation-hover',bgSlot:'color-bg-2',required:4.5},
 {pair:'nav-active/tab-active',fgSlot:'color-navigation-active',bgSlot:'color-tab-active',required:4.5},
 {pair:'icons/bg-1',fgSlot:'color-icons',bgSlot:'color-bg-1',required:3.0},
 {pair:'icons/card',fgSlot:'color-icons',bgSlot:'color-card',required:3.0},
 {pair:'icons-bg/tab-active',fgSlot:'color-icons-bg',bgSlot:'color-tab-active',required:3.0},
];

export function hexToRgb(color:string):[number,number,number]{
 const clean=color.replace('#','').slice(0,6);
 if(clean.length!==6)return [0,0,0];
 const r=Number.parseInt(clean.slice(0,2),16);
 const g=Number.parseInt(clean.slice(2,4),16);
 const b=Number.parseInt(clean.slice(4,6),16);
 return [Number.isFinite(r)?r:0,Number.isFinite(g)?g:0,Number.isFinite(b)?b:0];
}

export function relativeLuminance(color:string):number{
 const [r,g,b]=hexToRgb(color).map(channel=>{
  const s=channel/255;
  return s<=0.03928?s/12.92:Math.pow((s+0.055)/1.055,2.4);
 });
 return 0.2126*r+0.7152*g+0.0722*b;
}

export function contrastRatio(foreground:string,background:string):number{
 const l1=relativeLuminance(foreground);
 const l2=relativeLuminance(background);
 const lighter=Math.max(l1,l2);
 const darker=Math.min(l1,l2);
 return (lighter+0.05)/(darker+0.05);
}

export function isLightTheme(theme:Theme|null):boolean{
 if(!theme)return false;
 return relativeLuminance(theme.palette['color-bg-1'])>0.4;
}

function hexAlpha(color:string):number{
 const clean=color.replace('#','');
 if(clean.length!==8)return 1;
 const a=Number.parseInt(clean.slice(6,8),16);
 return Number.isFinite(a)?a/255:1;
}

function compositeHexOver(foreground:string,background:string):string{
 const alpha=hexAlpha(foreground);
 if(alpha>=0.999)return foreground;
 const [fr,fg,fb]=hexToRgb(foreground);
 const [br,bg,bb]=hexToRgb(background);
 const mix=(f:number,b:number)=>Math.round(f*alpha+b*(1-alpha)).toString(16).padStart(2,'0');
 return `#${mix(fr,br)}${mix(fg,bg)}${mix(fb,bb)}`;
}

export function auditThemeContrast(theme:Theme):ThemeContrastAudit{
 const issues:ThemeContrastIssue[]=[];
 let minTextRatio=21;
 let minUiRatio=21;
 const baseBg=theme.palette['color-bg-1'];
 for(const spec of CONTRAST_PAIRS){
  const rawBg=theme.palette[spec.bgSlot];
  const rawFg=theme.palette[spec.fgSlot];
  const isTranslucentHover=spec.bgSlot==='color-card-hover'&&hexAlpha(rawBg)<0.99;
  const effectiveBg=compositeHexOver(rawBg,baseBg);
  const ratio=isTranslucentHover?contrastRatio(effectiveBg,baseBg):contrastRatio(rawFg,effectiveBg);
  const required=isTranslucentHover?3.0:spec.required;
  if(required>=4.5){
   if(ratio<minTextRatio)minTextRatio=ratio;
  }else if(ratio<minUiRatio){
   minUiRatio=ratio;
  }
  if(ratio<required){
   issues.push({
    pair:spec.pair,
    fgSlot:spec.fgSlot,
    bgSlot:spec.bgSlot,
    ratio:Math.round(ratio*100)/100,
    required,
   });
  }
 }
 return {
  pass:issues.length===0,
  isLight:isLightTheme(theme),
  minTextRatio:Math.round(minTextRatio*100)/100,
  minUiRatio:Math.round(minUiRatio*100)/100,
  issues,
 };
}
