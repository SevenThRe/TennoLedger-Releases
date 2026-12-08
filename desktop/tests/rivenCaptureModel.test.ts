import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseRivenCapture,capturedWeaponName,captureComparisonRows,capturePrimaryCard,captureCardSignature,captureAttributePositive,captureSimilarRequest} from '../src/rivenCaptureModel.ts';
const fixture=()=>JSON.parse(readFileSync(new URL('../../collector/fixtures/riven-capture-synthetic-event.json',import.meta.url),'utf8'));
test('Python synthetic protocol preserves bilingual names and left/right observed values',()=>{
 const result=parseRivenCapture(fixture());assert.ok(result);assert.equal(result.evidence,'synthetic-ocr');assert.equal(result.cards[0].side,'left');assert.equal(result.cards[1].attributes[0].signedValue,145);assert.equal(capturedWeaponName(result.cards[0],'zh-CN'),'托里德');assert.equal(captureComparisonRows(result)[0].delta,45);
});
test('unknown metadata stays null and zero remains explicitly observed zero',()=>{
 const value=fixture();value.cards[0].rank=null;value.cards[0].masteryLevel=null;value.cards[0].rerolls=0;
 const result=parseRivenCapture(value);assert.ok(result);assert.equal(result.cards[0].rank,null);assert.equal(result.cards[0].rerolls,0);assert.equal(captureComparisonRows(result)[0].delta,null);
});
test('comparison needs same frame position, weapon and explicit proof',()=>{
 for(const mutate of [v=>v.comparisonEvidence=null,v=>v.cards.reverse(),v=>v.cards[1].weaponId='/Lotus/Other',v=>v.cards[1].bounds[0]=200]) {const value=fixture();mutate(value);assert.equal(parseRivenCapture(value),null);}
});
test('raw credentials, invalid geometry, stats and low confidence fail closed',()=>{
 for(const mutate of [v=>v.cards[0].rawBlocks[0].text='Bearer secret',v=>v.cards[0].rawBlocks[0].x=-1,v=>v.cards[0].confidence=.84,v=>v.cards[0].attributes[0].signedValue=NaN,v=>v.cards[0].attributes[1].slug=v.cards[0].attributes[0].slug,v=>v.cards[0].attributes[0].printedSign='-',v=>v.cards[0].rank=9]) {const value=fixture();mutate(value);assert.equal(parseRivenCapture(value),null);}
});
test('whitelist copy excludes inferred quality and arbitrary capture credentials',()=>{
 const value=fixture();value.token='private';value.cards[0].grade='S';value.cards[0].perfectness=100;value.cards[0].attributes[0].positive=true;
 const result=parseRivenCapture(value);assert.ok(result);const serialized=JSON.stringify(result);assert.ok(!serialized.includes('private'));assert.ok(!serialized.includes('grade'));assert.ok(!serialized.includes('perfectness'));assert.ok(!serialized.includes('positive'));
});
test('unknown mode has one card and no comparison deltas',()=>{
 const value=fixture();value.mode='unknown';value.comparisonEvidence=null;value.cards=value.cards.slice(0,1);value.cards[0].side='single';
 const result=parseRivenCapture(value);assert.ok(result);assert.deepEqual(captureComparisonRows(result),[]);
});
test('comparison computes delta with rankAssumed when both ranks are null and suppresses delta on unequal ranks',()=>{
 const equalKnown=parseRivenCapture(fixture());assert.ok(equalKnown);
 const equalRows=captureComparisonRows(equalKnown);
 assert.equal(equalRows[0].delta,45);
 assert.equal(equalRows[0].rankAssumed,false);

 const bothNullRaw=fixture();bothNullRaw.cards[0].rank=null;bothNullRaw.cards[1].rank=null;
 const bothNull=parseRivenCapture(bothNullRaw);assert.ok(bothNull);
 const assumedRows=captureComparisonRows(bothNull);
 assert.equal(assumedRows[0].delta,45);
 assert.equal(assumedRows[0].rankAssumed,true);

 const unequalRaw=fixture();unequalRaw.cards[0].rank=0;unequalRaw.cards[1].rank=8;
 const unequal=parseRivenCapture(unequalRaw);assert.ok(unequal);
 const unequalRows=captureComparisonRows(unequal);
 assert.equal(unequalRows[0].delta,null);
 assert.equal(unequalRows[0].rankAssumed,false);

 const partialRaw=fixture();partialRaw.cards[0].rank=null;partialRaw.cards[1].rank=8;
 const partial=parseRivenCapture(partialRaw);assert.ok(partial);
 const partialRows=captureComparisonRows(partial);
 assert.equal(partialRows[0].delta,null);
 assert.equal(partialRows[0].rankAssumed,false);
});
test('comparison keeps delta null and rankAssumed false for attributes present on only one side',()=>{
 const raw=fixture();raw.cards[0].rank=null;raw.cards[1].rank=null;raw.cards[1].attributes=raw.cards[1].attributes.slice(0,2);
 const parsed=parseRivenCapture(raw);assert.ok(parsed);
 const zoomRow=captureComparisonRows(parsed).find(r=>r.slug==='zoom');
 assert.ok(zoomRow);
 assert.equal(zoomRow.delta,null);
 assert.equal(zoomRow.rankAssumed,false);
});
test('captureSimilarRequest resolves weapon slug, melee category, and signed attribute polarity',()=>{
 const parsed=parseRivenCapture(fixture());assert.ok(parsed);
 const primary=capturePrimaryCard(parsed);
 assert.equal(primary?.side,'right');
 assert.ok(captureCardSignature(primary).includes('base_damage_/_melee_damage:+145'));
 const req=captureSimilarRequest(primary,[{id:'/Lotus/Weapons/ClanTech/Bio/BioWeapon',slug:'torid',name:'Torid',category:'rifle'}]);
 assert.ok(req);
 assert.equal(req.weaponSlug,'torid');
 assert.equal(req.melee,false);
 assert.deepEqual(req.attrs,[
  {name:'WeaponDamageAmountMod',positive:true,required:false},
  {name:'WeaponCritChanceMod',positive:true,required:false},
  {name:'WeaponZoomFovMod',positive:false,required:false},
 ]);
 assert.equal(captureAttributePositive({slug:'recoil',name:'Recoil',nameZh:null,value:60,signedValue:-60,printedSign:'-',unit:'%',rawText:'-60% Recoil',confidence:.95}),true);
 assert.equal(captureAttributePositive({slug:'recoil',name:'Recoil',nameZh:null,value:60,signedValue:60,printedSign:'+',unit:'%',rawText:'+60% Recoil',confidence:.95}),false);
 assert.equal(captureAttributePositive({slug:'damage_vs_grineer',name:'Damage to Grineer',nameZh:null,value:1.4,signedValue:1.4,printedSign:'×',unit:'x',rawText:'×1.4 Damage to Grineer',confidence:.95}),true);
 assert.equal(captureAttributePositive({slug:'damage_vs_grineer',name:'Damage to Grineer',nameZh:null,value:0.8,signedValue:0.8,printedSign:'×',unit:'x',rawText:'×0.8 Damage to Grineer',confidence:.95}),false);
 assert.equal(captureSimilarRequest(primary,[]),null);
 const dssReq=captureSimilarRequest({...primary!,weaponId:'/Lotus/Weapons/Tenno/Melee/Swords/DarkSplitSword',weaponName:'Dark Split-Sword'},[{id:'/Lotus/Weapons/Tenno/Melee/Swords/DarkSplitSword',slug:'dark_split_sword_(dual_swords)',name:'Dark Split-Sword',category:'melee'}]);
 assert.equal(dssReq?.weaponSlug,'dark_split_sword_(dual_swords)');
 assert.equal(dssReq?.melee,true);
});
