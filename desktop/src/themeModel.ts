/** AlecaFrame 3.0.4 modals.js exposes these 22 independent color properties. */
export const themeSlots=['color-bg-1','color-bg-2','color-bg-3','color-card','color-card-hover','color-card-active','color-tab','color-tab-hover','color-tab-active','color-buy','color-buy-hover','color-buy-active','color-sell','color-sell-hover','color-sell-active','color-navigation','color-navigation-hover','color-navigation-active','color-text','color-text-bg','color-icons','color-icons-bg'] as const;
export type ThemeSlot=typeof themeSlots[number];
export type ThemePalette=Record<ThemeSlot,string>;
export type ThemeColors={background:string;panel:string;raised:string;border:string;text:string;muted:string;accent:string;accentText:string};
export type Theme={schemaVersion:2;id:string;name:string;author:string;colors:ThemeColors;palette:ThemePalette;applyToOverlays:boolean;iconBase64?:string};
export const themeKey='myframe.theme.v1'; // Retain storage key for lossless v1 migration.
export const themeLibraryKey='myframe.theme.library.v2';
export const defaultPalette:ThemePalette={'color-bg-1':'#101623','color-bg-2':'#171e30','color-bg-3':'#20283e','color-card':'#20283e','color-card-hover':'#272f47','color-card-active':'#313a58','color-tab':'#432289','color-tab-hover':'#5e44af','color-tab-active':'#5923cb','color-buy':'#1c4d46','color-buy-hover':'#24675d','color-buy-active':'#11a64f','color-sell':'#512939','color-sell-hover':'#75314c','color-sell-active':'#af2d2d','color-navigation':'#8a8c95','color-navigation-hover':'#ccccce','color-navigation-active':'#ffffff','color-text':'#ffffff','color-text-bg':'#ffffff','color-icons':'#ffffff','color-icons-bg':'#ffffff'};
const defaultColors:ThemeColors={background:'#101623',panel:'#171e30',raised:'#20283e',border:'#394155',text:'#ffffff',muted:'#aebbd3',accent:'#5923cb',accentText:'#ffffff'};
const aliases:Partial<Record<ThemeSlot,keyof ThemeColors>>={'color-bg-1':'background','color-bg-2':'panel','color-card':'raised','color-tab-active':'accent','color-text':'text','color-text-bg':'accentText'};
function migrate(colors:ThemeColors):ThemePalette{return {...defaultPalette,'color-bg-1':colors.background,'color-bg-2':colors.panel,'color-bg-3':colors.raised,'color-card':colors.raised,'color-card-hover':colors.raised,'color-card-active':colors.raised,'color-tab':colors.accent,'color-tab-hover':colors.accent,'color-tab-active':colors.accent,'color-navigation':colors.muted,'color-navigation-active':colors.accentText,'color-text':colors.text,'color-text-bg':colors.accentText,'color-icons':colors.text,'color-icons-bg':colors.accentText};}
function preset(id:string,name:string,colors:ThemeColors,palette=migrate(colors)):Theme{return {schemaVersion:2,id,name,author:'TennoLedger',applyToOverlays:true,colors,palette};}
export const themePresets:Theme[]=[preset('aleca','Aleca',defaultColors,{...defaultPalette}),preset('midnight','午夜',{background:'#090e18',panel:'#111b2b',raised:'#1b2940',border:'#304461',text:'#edf5ff',muted:'#9bb6d5',accent:'#2676bd',accentText:'#ffffff'}),preset('jade','碧玉',{background:'#101b1b',panel:'#192c2c',raised:'#233b39',border:'#36554e',text:'#edf9f2',muted:'#a1c4b5',accent:'#237c60',accentText:'#ffffff'})];
const hex=(value:unknown):value is string=>typeof value==='string'&&/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(value);
function safeIcon(value:unknown){if(value===undefined||value==='')return undefined;if(typeof value!=='string'||value.length>22000||!/^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(value))throw Error('主题图标必须为15KB以内PNG');const bytes=atob(value);if(bytes.length>15000||bytes.length<24||bytes.slice(12,16)!=='IHDR')throw Error('主题图标无效');const dimension=(at:number)=>((bytes.charCodeAt(at)*2**24)+(bytes.charCodeAt(at+1)<<16)+(bytes.charCodeAt(at+2)<<8)+bytes.charCodeAt(at+3));if(dimension(16)<1||dimension(20)<1||dimension(16)>1024||dimension(20)>1024)throw Error('主题图标尺寸过大');return value;}
function paletteFromCss(input:string):ThemePalette{if(input.length>16384)throw Error('主题颜色文本过大');const palette={...defaultPalette},seen=new Set<string>();for(const line of input.replace(/\r/g,'').split('\n')){if(!line.trim())continue;const match=/^\s*--(color-[a-z0-9-]+)\s*:\s*(#[a-f0-9]{6}(?:[a-f0-9]{2})?)\s*;?\s*$/i.exec(line);if(!match||!themeSlots.includes(match[1] as ThemeSlot)||seen.has(match[1]))throw Error('主题包含未知、重复或无效颜色');seen.add(match[1]);palette[match[1] as ThemeSlot]=match[2].toLowerCase();}if(!seen.size)throw Error('主题颜色为空');return palette;}
function colorsFromPalette(palette:ThemePalette):ThemeColors{const colors={...defaultColors};for(const [slot,key] of Object.entries(aliases))colors[key as keyof ThemeColors]=palette[slot as ThemeSlot];return colors;}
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
 const iconBase64=safeIcon(t.iconBase64);return {schemaVersion:2,id:typeof t.id==='string'&&/^[a-z0-9-]{1,64}$/.test(t.id)?t.id:'custom',name:t.name.trim(),author:t.author.trim(),colors,palette,applyToOverlays:compatible?true:t.applyToOverlays as boolean,...(iconBase64?{iconBase64}:{})};
}
export function parseThemeText(text:string):Theme{if(text.length>65536)throw Error('主题文件过大');return text.trim().startsWith('{')?parseTheme(JSON.parse(text)):parseTheme(text);}
export function readTheme(raw:string|null):Theme|null{if(!raw)return null;try{return parseThemeText(raw);}catch{return null;}}
export function serializeTheme(theme:Theme){return JSON.stringify(parseTheme(theme),null,2);}
export function serializeThemeCss(theme:Theme){const clean=parseTheme(theme);return themeSlots.map(slot=>'--'+slot+': '+clean.palette[slot]+';').join('\r\n');}
export function serializeAlecaTheme(theme:Theme){const clean=parseTheme(theme);return JSON.stringify({name:clean.name,author:clean.author,iconBase64:clean.iconBase64??'',colorData:serializeThemeCss(clean),creationDate:new Date().toISOString()},null,2);}
export function changeThemeSlot(theme:Theme,slot:ThemeSlot,value:string):Theme{if(!hex(value))throw Error('主题颜色无效');const colors={...theme.colors};if(aliases[slot])colors[aliases[slot]!]=value.toLowerCase();return parseTheme({...theme,id:'custom',colors,palette:{...theme.palette,[slot]:value}});}
export function themeProperties(theme:Theme|null,overlay=false):Record<string,string>{if(!theme||overlay&&!theme.applyToOverlays)return {};const clean=parseTheme(theme),properties:Record<string,string>={};for(const [key,value]of Object.entries(clean.colors))properties['--theme-'+key.replace(/[A-Z]/g,v=>'-'+v.toLowerCase())]=value;for(const slot of themeSlots)properties['--'+slot]=clean.palette[slot];return properties;}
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
