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
 preset('midnight','午夜深蓝 (GitHub)',{background:'#0b111a',panel:'#121b28',raised:'#1a2536',border:'#2c3d57',text:'#e6edf3',muted:'#9ab0c9',accent:'#1a6ee8',accentText:'#ffffff'},{'color-card-hover':'#223047','color-card-active':'#2b3c57','color-tab':'#1457ba','color-tab-hover':'#1a6ee8','color-tab-active':'#1a6ee8','color-buy':'#15543c','color-buy-hover':'#1c6e4f','color-buy-active':'#238c64','color-sell':'#61222a','color-sell-hover':'#7d2c36','color-sell-active':'#d93848','color-navigation':'#8ea5bf','color-navigation-hover':'#d2e0f0'},MOTION_PRESETS.orokin),
 preset('amber-espresso','暖棕琥珀 (Gruvbox)',{background:'#1c1714',panel:'#26201b',raised:'#322923',border:'#57483d',text:'#f5ebd9',muted:'#c9b89e',accent:'#a64a06',accentText:'#ffffff'},{'color-card-hover':'#3d322a','color-card-active':'#493c32','color-tab':'#873b05','color-tab-hover':'#a64a06','color-tab-active':'#a64a06','color-buy':'#245c36','color-buy-hover':'#2f7545','color-buy-active':'#3e995a','color-sell':'#782720','color-sell-hover':'#943028','color-sell-active':'#cc4438','color-navigation':'#bda98e','color-navigation-hover':'#eadbc5'},MOTION_PRESETS.fluid),
 preset('jade','森绿护眼 (Everforest)',{background:'#111e1a',panel:'#182b25',raised:'#213a32',border:'#3f6b5d',text:'#e8f5ee',muted:'#9dc4b2',accent:'#14785b',accentText:'#ffffff'},{'color-card-hover':'#2a493f','color-card-active':'#33584c','color-tab':'#0f6149','color-tab-hover':'#14785b','color-tab-active':'#14785b','color-buy':'#1c5c42','color-buy-hover':'#247554','color-buy-active':'#2ea374','color-sell':'#6b2833','color-sell-hover':'#873341','color-sell-active':'#c2465b','color-navigation':'#98bfb0','color-navigation-hover':'#d4ede3'},MOTION_PRESETS.orokin),
 preset('crimson-slate','绯红暗岩 (Crimson)',{background:'#181115',panel:'#23181e',raised:'#2f2028',border:'#593e4c',text:'#f7edf2',muted:'#c9b0bd',accent:'#b8294a',accentText:'#ffffff'},{'color-card-hover':'#3b2832','color-card-active':'#47313c','color-tab':'#96203c','color-tab-hover':'#b8294a','color-tab-active':'#b8294a','color-buy':'#175c4a','color-buy-hover':'#1e755e','color-buy-active':'#259678','color-sell':'#752231','color-sell-hover':'#912b3d','color-sell-active':'#c73a53','color-navigation':'#bfa3b2','color-navigation-hover':'#ebd7e1'},MOTION_PRESETS.snappy),
 preset('obsidian-hc','OLED 纯黑高对比',{background:'#000000',panel:'#0a0d12',raised:'#121820',border:'#394b61',text:'#ffffff',muted:'#b8c9db',accent:'#0b6fa4',accentText:'#ffffff'},{'color-card-hover':'#1b2430','color-card-active':'#243040','color-tab':'#085882','color-tab-hover':'#0b6fa4','color-tab-active':'#0b6fa4','color-buy':'#0f5c43','color-buy-hover':'#147555','color-buy-active':'#13a370','color-sell':'#7a1c2e','color-sell-hover':'#942238','color-sell-active':'#cc2d48','color-navigation':'#adc0d4','color-navigation-hover':'#ffffff'},MOTION_PRESETS.reduced),
 preset('paper-ivory','羊皮纸浅色 (Paper)',{background:'#f5efe2',panel:'#ebe2cf',raised:'#e0d5be',border:'#c7baa3',text:'#241d15',muted:'#594c3e',accent:'#9e4716',accentText:'#ffffff'},{'color-card':'#fffdf8','color-card-hover':'#f3ece0','color-card-active':'#e8decb','color-bg-3':'#e0d5be','color-tab':'#853b12','color-tab-hover':'#9e4716','color-tab-active':'#9e4716','color-buy':'#1f6142','color-buy-hover':'#184f35','color-buy-active':'#13402b','color-sell':'#8f2828','color-sell-hover':'#752020','color-sell-active':'#5e1818','color-navigation':'#524538','color-navigation-hover':'#292018','color-navigation-active':'#ffffff','color-text':'#241d15','color-text-bg':'#ffffff','color-icons':'#33281d','color-icons-bg':'#ffffff'},MOTION_PRESETS.orokin),
 preset('relay-daylight','晴空浅色 (Daylight)',{background:'#f5f8fc',panel:'#e8eef6',raised:'#dce5f0',border:'#b8c7da',text:'#14202e',muted:'#46586b',accent:'#1a5db0',accentText:'#ffffff'},{'color-card':'#ffffff','color-card-hover':'#edf3fa','color-card-active':'#dfe9f5','color-bg-3':'#dce5f0','color-tab':'#164e94','color-tab-hover':'#1a5db0','color-tab-active':'#1a5db0','color-buy':'#176148','color-buy-hover':'#124f3a','color-buy-active':'#0e402f','color-sell':'#8f2839','color-sell-hover':'#78202f','color-sell-active':'#611825','color-navigation':'#425466','color-navigation-hover':'#1c2a38','color-navigation-active':'#ffffff','color-text':'#14202e','color-text-bg':'#ffffff','color-icons':'#1f2f3f','color-icons-bg':'#ffffff'},MOTION_PRESETS.snappy),
 preset('discord-light','Discord 浅灰',{background:'#f2f3f5',panel:'#e6e8ec',raised:'#dcdfe6',border:'#c4c9d4',text:'#1e1f22',muted:'#4e5058',accent:'#4752c4',accentText:'#ffffff'},{'color-card':'#ffffff','color-card-hover':'#ebedf0','color-card-active':'#e0e3e8','color-bg-3':'#dcdfe6','color-tab':'#3c45a5','color-tab-hover':'#4752c4','color-tab-active':'#4752c4','color-buy':'#18603c','color-buy-hover':'#134f31','color-buy-active':'#0e3d26','color-sell':'#9e262b','color-sell-hover':'#851f23','color-sell-active':'#6b181c','color-navigation':'#4e5058','color-navigation-hover':'#1e1f22','color-navigation-active':'#ffffff','color-text':'#1e1f22','color-text-bg':'#ffffff','color-icons':'#313338','color-icons-bg':'#ffffff'},MOTION_PRESETS.snappy),
];
export const themePresetMeta:Record<string,ThemePresetMeta>={
 aleca:{category:'dark',enName:'Aleca Default',taglineZh:'经典深蓝紫基准配色',taglineEn:'Classic deep navy-violet baseline'},
 'discord-dark':{category:'dark',enName:'Discord Ash',taglineZh:'Discord 扁平中性炭灰与 Blurple 蓝紫',taglineEn:'Matte charcoal surfaces with Discord Blurple'},
 midnight:{category:'dark',enName:'GitHub Midnight',taglineZh:'深海冷蓝底色与高亮钴蓝',taglineEn:'Deep ocean-ink surfaces with cobalt blue'},
 'amber-espresso':{category:'dark',enName:'Gruvbox Amber',taglineZh:'暖咖啡棕底色与琥珀橙强调色',taglineEn:'Warm espresso surfaces with amber-copper accents'},
 jade:{category:'dark',enName:'Everforest Jade',taglineZh:'深苔森绿护眼底色与翡翠青绿',taglineEn:'Deep botanical pine surfaces with emerald accents'},
 'crimson-slate':{category:'dark',enName:'Crimson Slate',taglineZh:'深酒红炭岩底色与绯红玫瑰强调色',taglineEn:'Deep plum-charcoal surfaces with crimson accents'},
 'obsidian-hc':{category:'dark',enName:'OLED Pure Black',taglineZh:'OLED 纯黑底色与高对比冷青',taglineEn:'Pure #000000 OLED surfaces with high-contrast cyan'},
 'paper-ivory':{category:'light',enName:'Warm Paper',taglineZh:'温润米白羊皮纸底色与暖陶土强调色',taglineEn:'Warm parchment paper with terracotta accents'},
 'relay-daylight':{category:'light',enName:'Daylight Blue',taglineZh:'清爽日间冷白与钴蓝强调色',taglineEn:'Crisp cool-white surfaces with cobalt blue'},
 'discord-light':{category:'light',enName:'Discord Light',taglineZh:'中性浅灰白底与 Blurple 按钮',taglineEn:'Clean neutral light surfaces with Blurple'},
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
 return {schemaVersion:2,id:typeof t.id==='string'&&/^[a-z0-9-]{1,64}$/.test(t.id)?t.id:'custom',name:t.name.trim(),author:t.author.trim(),colors,palette,applyToOverlays:compatible?(typeof t.applyToOverlays==='boolean'?t.applyToOverlays:true):(t.applyToOverlays as boolean),...(iconBase64?{iconBase64}:{}),...(motion?{motion}:{})};
}
export function parseThemeText(text:string):Theme{if(text.length>65536)throw Error('主题文件过大');return text.trim().startsWith('{')?parseTheme(JSON.parse(text)):parseTheme(text);}
export function readTheme(raw:string|null):Theme|null{if(!raw)return null;try{return parseThemeText(raw);}catch{return null;}}
export function serializeTheme(theme:Theme){return JSON.stringify(parseTheme(theme),null,2);}
export function serializeThemeCss(theme:Theme){const clean=parseTheme(theme);return themeSlots.map(slot=>'--'+slot+': '+clean.palette[slot]+';').join('\r\n');}
export function serializeAlecaTheme(theme:Theme){const clean=parseTheme(theme);return JSON.stringify({name:clean.name,author:clean.author,iconBase64:clean.iconBase64??'',colorData:serializeThemeCss(clean),creationDate:new Date().toISOString(),...(clean.applyToOverlays===false?{applyToOverlays:false}:{}),...(clean.motion?{motion:clean.motion}:{})},null,2);}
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
 {pair:'text/bg-3',fgSlot:'color-text',bgSlot:'color-bg-3',required:4.5},
 {pair:'nav-hover/bg-3',fgSlot:'color-navigation-hover',bgSlot:'color-bg-3',required:4.5},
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
