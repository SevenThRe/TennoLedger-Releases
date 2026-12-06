import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
 getHuijiCanonicalMap,
 isComponentOrBlueprint,
 isSupportedWikiUrl,
 normalizeHuijiQuery,
 resolvePreferredWiki,
 resolveWikiLink,
 resolveWikiLinks,
 resolveWikiParent,
 resolveWikiTarget,
 setHuijiCanonicalMap,
 validateWikiUrl,
 wikiProviderOrder,
 wikiUrl,
} from '../src/wiki.ts';

test('huiji searches Chinese name and falls back to English',()=>{
 assert.equal(new URL(wikiUrl('huiji','Volt','伏特')).searchParams.get('search'),'伏特');
 assert.equal(new URL(wikiUrl('huiji','Volt','')).searchParams.get('search'),'Volt');
 assert.equal(new URL(wikiUrl('huiji','Volt','\uFFFDbroken')).searchParams.get('search'),'Volt');
});

test('wiki search preserves special characters without changing host',()=>{
 for(const provider of ['english','huiji'] as const){
  const url=wikiUrl(provider,'A & B/#?');
  assert.equal(isSupportedWikiUrl(url),true);
  const u=new URL(url);
  assert.equal(u.searchParams.get('search'),'A & B/#?');
  assert.equal(u.protocol,'https:');
 }
});

test('Akimbo Slip Shot uses canonical huiji title without game punctuation',()=>{
 const byName=resolveWikiLink('huiji',{name:'Akimbo Slip Shot',zh:'双枪·滑射'});
 assert.equal(byName.direct,true);
 assert.equal(decodeURIComponent(new URL(byName.url).pathname),'/wiki/双枪滑射');
 assert.equal(isSupportedWikiUrl(byName.url),true);

 const byId=resolveWikiLink('huiji',{
  id:'/Lotus/Upgrades/CosmeticEnhancers/Offensive/AmmoEfficiencyOnSliding',
  name:'Unknown Alias',
  zh:'双枪·滑射',
 });
 assert.equal(byId.direct,true);
 assert.equal(decodeURIComponent(new URL(byId.url).pathname),'/wiki/双枪滑射');
});

test('english provider prefers validated officialWiki direct URL and rejects untrusted URLs',()=>{
 const direct=resolveWikiLink('english',{
  name:'Ash Prime',
  zh:'Ash Prime',
  category:'warframe',
  officialWiki:'https://wiki.warframe.com/w/Ash%2FPrime',
 });
 assert.equal(direct.direct,true);
 assert.equal(direct.url,'https://wiki.warframe.com/w/Ash%2FPrime');
 assert.equal(direct.resolvedFromParent,undefined);

 const untrusted=[
  'http://wiki.warframe.com/w/Ash',
  'https://warframe.fandom.com/wiki/Ash',
  'https://evil.example/w/Ash',
  'https://user:pass@wiki.warframe.com/w/Ash',
  'https://wiki.warframe.com:8443/w/Ash',
  'javascript:alert(1)',
  'https://warframe.huijiwiki.com/wiki/Ash',
 ];
 for(const bad of untrusted){
  assert.equal(validateWikiUrl(bad,'english'),null,`Expected rejection for ${bad}`);
  const fallback=resolveWikiLink('english',{name:'Ash Prime',officialWiki:bad});
  assert.equal(fallback.direct,false);
  assert.equal(isSupportedWikiUrl(fallback.url),true);
  const u=new URL(fallback.url);
  assert.equal(u.hostname,'wiki.warframe.com');
  assert.equal(u.pathname,'/w/Special:Search');
  assert.equal(u.searchParams.get('search'),'Ash Prime');
 }
});

test('huiji query normalization strips middle dots, CJK spaces, and blueprint suffixes safely',()=>{
 assert.equal(normalizeHuijiQuery('Umbral Intensify','暗影 聚精会神'),'暗影聚精会神');
 assert.equal(normalizeHuijiQuery('Amalgam Argonak Metal Auger','并合 氩格纳克 合金钻头'),'并合氩格纳克合金钻头');
 assert.equal(normalizeHuijiQuery('Prisma Shade','棱晶 阴影'),'棱晶阴影');
 assert.equal(normalizeHuijiQuery('Ekwana Jai Ii','伊克瓦纳 翟 II'),'伊克瓦纳翟 II');
 assert.equal(normalizeHuijiQuery('Acceltra Prime','迅发电浆炮 Prime'),'迅发电浆炮 Prime');
 assert.equal(normalizeHuijiQuery('Dex Sybaris','Dex 席芭莉丝'),'Dex 席芭莉丝');
 assert.equal(normalizeHuijiQuery('Kuva Bramma','赤毒·布拉玛'),'赤毒布拉玛');
 assert.equal(normalizeHuijiQuery('Braton Vandal','布莱顿·破坏者'),'布莱顿破坏者');
 assert.equal(normalizeHuijiQuery('Coda Bassocyst','终幕·低音爆囊'),'终幕低音爆囊');
 assert.equal(normalizeHuijiQuery('Arcane Acceleration','赋能·加速'),'赋能加速');
 assert.equal(normalizeHuijiQuery('Blueprint','Forma 蓝图'),'Forma');
 assert.equal(normalizeHuijiQuery('Blueprint','奥罗金电池 总图'),'奥罗金电池');
 assert.equal(normalizeHuijiQuery('Forma Blueprint',''),'Forma');
 // Bare blueprint strings must not collapse to empty string
 assert.equal(normalizeHuijiQuery('Blueprint','蓝图'),'蓝图');
 assert.equal(normalizeHuijiQuery('Blueprint',''),'Blueprint');
 // Non-dot special punctuation stays intact
 assert.equal(normalizeHuijiQuery('A & B/#?',''),'A & B/#?');

 const umbralUrl=wikiUrl('huiji','Umbral Intensify','暗影 聚精会神');
 assert.equal(
  umbralUrl,
  'https://warframe.huijiwiki.com/index.php?title=%E7%89%B9%E6%AE%8A:%E6%90%9C%E7%B4%A2&profile=default&search=%E6%9A%97%E5%BD%B1%E8%81%9A%E7%B2%BE%E4%BC%9A%E7%A5%9E&fulltext=1',
 );
 assert.equal(isSupportedWikiUrl(umbralUrl),true);
});

test('runtime and per-call huijiMap overrides resolve direct URLs and reject foreign hosts',()=>{
 const perCall=resolveWikiLink('huiji',{
  id:'/Lotus/Weapons/Grineer/Bows/GrnBow/GrnBowWeapon',
  name:'Kuva Bramma',
  zh:'赤毒·布拉玛',
  huijiMap:{'/Lotus/Weapons/Grineer/Bows/GrnBow/GrnBowWeapon':'赤毒布拉玛'},
 });
 assert.equal(perCall.direct,true);
 assert.equal(decodeURIComponent(new URL(perCall.url).pathname),'/wiki/赤毒布拉玛');

 const perCallUrl=resolveWikiLink('huiji',{
  name:'Kuva Bramma',
  zh:'赤毒·布拉玛',
  huijiMap:{'kuva bramma':'https://warframe.huijiwiki.com/wiki/%E8%B5%A4%E6%AF%92%E5%B8%83%E6%8B%89%E7%8E%9B'},
 });
 assert.equal(perCallUrl.direct,true);
 assert.equal(decodeURIComponent(new URL(perCallUrl.url).pathname),'/wiki/赤毒布拉玛');

 const poisoned=resolveWikiLink('huiji',{
  name:'Kuva Bramma',
  zh:'赤毒·布拉玛',
  huijiMap:{'kuva bramma':'https://evil.example/wiki/Kuva'},
 });
 assert.equal(poisoned.direct,false);
 assert.equal(new URL(poisoned.url).hostname,'warframe.huijiwiki.com');
 assert.equal(new URL(poisoned.url).searchParams.get('search'),'赤毒布拉玛');
 assert.equal(isSupportedWikiUrl(poisoned.url),true);

 try{
  setHuijiCanonicalMap({'Braton Vandal':'布莱顿破坏者'});
  assert.equal(getHuijiCanonicalMap()['braton vandal'],'布莱顿破坏者');
  const fromRuntime=resolveWikiLink('huiji',{name:'Braton Vandal',zh:'布莱顿·破坏者'});
  assert.equal(fromRuntime.direct,true);
  assert.equal(decodeURIComponent(new URL(fromRuntime.url).pathname),'/wiki/布莱顿破坏者');
 }finally{
  setHuijiCanonicalMap(null);
 }
 assert.deepEqual(getHuijiCanonicalMap(),{});
});

test('component and blueprint items fall back to parent wiki for both providers',()=>{
 const parent={
  id:'/Lotus/Powersuits/Ninja/AshPrime',
  name:'Ash Prime',
  zh:'Ash Prime',
  category:'warframe',
  officialWiki:'https://wiki.warframe.com/w/Ash%2FPrime',
 };

 const enLink=resolveWikiLink('english',{
  id:'/Lotus/Types/Recipes/WarframeRecipes/AshPrimeChassisComponent',
  name:'Chassis',
  zh:'机体',
  category:'component',
  parent,
 });
 assert.equal(enLink.direct,true);
 assert.equal(enLink.resolvedFromParent,true);
 assert.equal(enLink.url,'https://wiki.warframe.com/w/Ash%2FPrime');

 const zhLink=resolveWikiLink('huiji',{
  id:'/Lotus/Types/Recipes/WarframeRecipes/AshPrimeChassisComponent',
  name:'Chassis',
  zh:'机体',
  category:'component',
  parent,
 });
 assert.equal(zhLink.direct,false);
 assert.equal(zhLink.resolvedFromParent,true);
 assert.equal(new URL(zhLink.url).searchParams.get('search'),'Ash Prime');

 // Name-based component detection works even when category is omitted
 const byNameSuffix=resolveWikiLink('english',{
  name:'Ash Prime Neuroptics Blueprint',
  zh:'Ash Prime 头部神经光元 蓝图',
  parent:{name:'Ash Prime',zh:'Ash Prime'},
 });
 assert.equal(byNameSuffix.direct,false);
 assert.equal(byNameSuffix.resolvedFromParent,true);
 assert.equal(new URL(byNameSuffix.url).searchParams.get('search'),'Ash Prime');
});

test('non-component items never fall back to parent item wiki',()=>{
 assert.equal(isComponentOrBlueprint({name:'Atmo Systems',zh:'大气系统',category:'resource'}),false);
 assert.equal(isComponentOrBlueprint({name:'Conductive Blade',zh:'通电刀刃',category:'mod'}),false);
 assert.equal(isComponentOrBlueprint({name:'Bolto',zh:'螺钉手枪',category:'secondary'}),false);

 const bolto=resolveWikiLink('english',{
  name:'Bolto',
  zh:'螺钉手枪',
  category:'secondary',
  parent:{name:'Akbolto',zh:'螺钉双枪',officialWiki:'https://wiki.warframe.com/w/Akbolto'},
 });
 assert.equal(bolto.resolvedFromParent,undefined);
 assert.equal(bolto.direct,false);
 assert.equal(new URL(bolto.url).searchParams.get('search'),'Bolto');
});

test('resolveWikiParent traverses unambiguous single-parent chains up to 2 hops',()=>{
 const items=new Map([
  ['octavia',{id:'octavia',name:'Octavia',zh:'Octavia',category:'warframe'}],
  ['mandachord',{id:'mandachord',name:'Mandachord',zh:'曼达和弦琴',category:'component'}],
  ['mandachord-bp',{id:'mandachord-bp',name:'Blueprint',zh:'曼达和弦琴 蓝图',category:'component'}],
  ['barrel',{id:'barrel',name:'Barrel',zh:'枪管',category:'component'}],
  ['acceltra',{id:'acceltra',name:'Acceltra Prime',zh:'迅发电浆炮 Prime',category:'primary'}],
  ['shared-part',{id:'shared-part',name:'Shared Part',zh:'共享部件',category:'component'}],
  ['weapon-a',{id:'weapon-a',name:'Weapon A',zh:'武器A',category:'primary'}],
  ['weapon-b',{id:'weapon-b',name:'Weapon B',zh:'武器B',category:'primary'}],
 ]);
 const parentIndex=new Map([
  ['mandachord-bp',[{itemId:'mandachord'}]],
  ['mandachord',[{itemId:'octavia'}]],
  ['barrel',[{itemId:'acceltra'}]],
  ['shared-part',[{itemId:'weapon-a'},{itemId:'weapon-b'}]],
 ]);
 const wikis:Record<string,string>={
  octavia:'https://wiki.warframe.com/w/Octavia',
  acceltra:'https://wiki.warframe.com/w/Acceltra%2FPrime',
 };

 const hop1=resolveWikiParent('barrel',items,parentIndex,id=>wikis[id]);
 assert.deepEqual(hop1,{id:'acceltra',name:'Acceltra Prime',zh:'迅发电浆炮 Prime',category:'primary',officialWiki:'https://wiki.warframe.com/w/Acceltra%2FPrime'});

 const hop2=resolveWikiParent('mandachord-bp',items,parentIndex,id=>wikis[id]);
 assert.deepEqual(hop2,{id:'octavia',name:'Octavia',zh:'Octavia',category:'warframe',officialWiki:'https://wiki.warframe.com/w/Octavia'});

 // Multi-parent component is ambiguous and must not guess
 assert.equal(resolveWikiParent('shared-part',items,parentIndex,id=>wikis[id]),undefined);

 // Non-component returns undefined
 assert.equal(resolveWikiParent('acceltra',items,parentIndex,id=>wikis[id]),undefined);

 // Cyclic component graph terminates safely
 const cyclicItems=new Map([
  ['a',{id:'a',name:'Part A',zh:'部件A',category:'component'}],
  ['b',{id:'b',name:'Part B',zh:'部件B',category:'component'}],
 ]);
 const cyclicParents=new Map([
  ['a',[{itemId:'b'}]],
  ['b',[{itemId:'a'}]],
 ]);
 assert.equal(resolveWikiParent('a',cyclicItems,cyclicParents)?.id,'b');
});

test('language-aware provider ordering and resolveWikiTarget',()=>{
 assert.deepEqual(wikiProviderOrder('zh'),['huiji','english']);
 assert.deepEqual(wikiProviderOrder('en'),['english','huiji']);

 const input={
  id:'/Lotus/Powersuits/Ninja/AshPrime',
  name:'Ash Prime',
  zh:'Ash Prime',
  category:'warframe',
  officialWiki:'https://wiki.warframe.com/w/Ash%2FPrime',
 };

 const zhLinks=resolveWikiLinks(input,'zh');
 assert.deepEqual(zhLinks.map(l=>l.provider),['huiji','english']);
 assert.equal(zhLinks[0].labelZh,'灰机 Wiki');
 assert.equal(zhLinks[1].labelZh,'英文 Wiki');
 assert.equal(zhLinks[1].direct,true);

 const enLinks=resolveWikiLinks(input,'en');
 assert.deepEqual(enLinks.map(l=>l.provider),['english','huiji']);
 assert.equal(enLinks[0].labelEn,'English Wiki');
 assert.equal(enLinks[0].direct,true);
 assert.equal(enLinks[1].labelEn,'Huiji Wiki');

 assert.equal(resolveWikiTarget(input,'zh').provider,'huiji');
 assert.equal(resolveWikiTarget(input,'en').provider,'english');
 assert.deepEqual(resolvePreferredWiki(input,'en'),resolveWikiTarget(input,'en'));
});
