import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {defaultWanted} from '../src/rivenModel.ts';
import {alecaRivenTag,mergedRivenRequest,parseMergedRivens,mergedRivenRows} from '../src/rivenMergedModel.ts';
test('original similarity tags are explicit and preserve required positive, optional and negative contracts',()=>{
 const request=mergedRivenRequest({...defaultWanted,required:['critical_chance'],optional:['critical_damage'],negative:'zoom',maxPrice:200,maxRerolls:3},false,'pc');
 assert.deepEqual(request.attrs,[{name:'WeaponCritChanceMod',positive:true,required:true},{name:'WeaponCritDamageMod',positive:true,required:false},{name:'WeaponZoomFovMod',positive:false,required:true}]);
 assert.equal(request.filters.maxPrice,200);assert.equal(request.filters.maxRerolls,3);assert.equal(request.filters.negativeRequired,true);
 assert.equal(alecaRivenTag('constructor',false),null);assert.equal(alecaRivenTag('__proto__',false),null);
 assert.equal(alecaRivenTag('base_damage_/_melee_damage',false),'WeaponDamageAmountMod');assert.equal(alecaRivenTag('base_damage_/_melee_damage',true),'WeaponMeleeDamageMod');assert.equal(alecaRivenTag('damage_vs_corpus',true),'WeaponMeleeFactionDamageCorpus');
 assert.throws(()=>mergedRivenRequest({...defaultWanted,required:['unknown_new_trait']},false,'pc'),/待核实/);
 assert.throws(()=>mergedRivenRequest({...defaultWanted,required:['critical_chance']},false,'ps4'),/平台/);
 assert.throws(()=>mergedRivenRequest({...defaultWanted,required:['critical_chance'],maxMastery:8},false,'pc'),/MR/);
 assert.throws(()=>mergedRivenRequest({...defaultWanted,required:['critical_chance'],negative:'critical_chance'},false,'pc'),/冲突/);
});
test('real public merged response retains both sources, source timestamps, raw values and safe links',()=>{
 const fixture=JSON.parse(readFileSync(new URL('./fixtures/riven-merged-public.json',import.meta.url),'utf8'));
 const rows=parseMergedRivens(fixture.similarRivens);assert.equal(rows.length,100);assert.equal(rows.filter(r=>r.source===2).length,50);assert.equal(rows.filter(r=>r.source===4).length,50);
 assert.equal(rows[0].attributes[0].value,163.2);assert.ok(rows.some(r=>r.time>=Date.UTC(2026,9,23)));assert.ok(rows.some(r=>r.time<Date.UTC(2026,0,1)),'old listings retain their actual old source time');
 assert.equal(mergedRivenRows(rows,'all').length,25);assert.ok(mergedRivenRows(rows,'wfm').every(r=>r.source===2));assert.ok(mergedRivenRows(rows,'riven-market').every(r=>r.source===4));
 assert.throws(()=>parseMergedRivens([{...fixture.similarRivens[0],link:'https://evil.example/auction/x'}]));
 assert.throws(()=>parseMergedRivens([{...fixture.similarRivens[0],source:'2'}]));assert.throws(()=>parseMergedRivens([{...fixture.similarRivens[0],price:NaN}]));
});

test('all 50 WFM v2 riven attribute slugs map to valid Rust SIMILAR_TAGS including melee vs gun factions',()=>{
 const catalog=JSON.parse(readFileSync(new URL('../public/riven-catalog.json',import.meta.url),'utf8')) as {attributes:{slug:string}[]};
 const rustSrc=readFileSync(new URL('../src-tauri/src/riven_services.rs',import.meta.url),'utf8');
 const similarBlock=rustSrc.match(/const SIMILAR_TAGS: &\[&str\] = &\[([\s\S]*?)\];/);
 assert.ok(similarBlock,'SIMILAR_TAGS block should exist in riven_services.rs');
 const allowedTags=new Set([...similarBlock[1].matchAll(/"([^"]+)"/g)].map(m=>m[1]));

 assert.equal(catalog.attributes.length,50);
 for(const {slug} of catalog.attributes){
  const gunTag=alecaRivenTag(slug,false);
  const meleeTag=alecaRivenTag(slug,true);
  assert.ok(gunTag,`expected non-null gun tag for ${slug}`);
  assert.ok(meleeTag,`expected non-null melee tag for ${slug}`);
  assert.ok(allowedTags.has(gunTag),`gun tag ${gunTag} for ${slug} not in SIMILAR_TAGS`);
  assert.ok(allowedTags.has(meleeTag),`melee tag ${meleeTag} for ${slug} not in SIMILAR_TAGS`);
 }

 // Spot-check newly added faction & non-faction mappings
 assert.equal(alecaRivenTag('damage_to_orokin',false),'WeaponFactionDamageOrokin');
 assert.equal(alecaRivenTag('damage_to_orokin',true),'WeaponMeleeFactionDamageOrokin');
 assert.equal(alecaRivenTag('damage_to_scaldra',false),'WeaponFactionDamageScaldra');
 assert.equal(alecaRivenTag('damage_to_scaldra',true),'WeaponMeleeFactionDamageScaldra');
 assert.equal(alecaRivenTag('damage_to_techrot',false),'WeaponFactionDamageTechrot');
 assert.equal(alecaRivenTag('damage_to_techrot',true),'WeaponMeleeFactionDamageTechrot');
 assert.equal(alecaRivenTag('channeling_damage',true),'WeaponMeleeComboInitialBonusMod');
 assert.equal(alecaRivenTag('channeling_efficiency',true),'WeaponMeleeComboEfficiencyMod');
 assert.equal(alecaRivenTag('chance_to_gain_combo_count',true),'WeaponMeleeComboPointsOnHitMod');
 assert.equal(alecaRivenTag('chance_to_gain_extra_combo_count',true),'WeaponMeleeComboBonusOnHitMod');
 assert.equal(alecaRivenTag('ammo_efficiency',false),'WeaponAmmoEfficiencyMod');
 assert.equal(alecaRivenTag('heavy_attack_wind_up_speed',true),'WeaponMeleeHeavyAttackWindupMod');
 assert.equal(alecaRivenTag('magazine_reloaded_s_when_holstered',false),'WeaponHolsterReloadMod');
 assert.equal(alecaRivenTag('melee_damage_on_heavy_attack',true),'WeaponMeleeHeavyAttackDamageMod');
 assert.equal(alecaRivenTag('parry_angle',true),'WeaponMeleeParryAngleMod');
 assert.equal(alecaRivenTag('slam_attack_damage',true),'WeaponMeleeSlamAttackDamageMod');
 assert.equal(alecaRivenTag('status_damage',false),'WeaponStatusDamageMod');
 assert.equal(alecaRivenTag('weak_point_critical_chance',false),'WeaponWeakPointCritChanceMod');
 assert.equal(alecaRivenTag('weak_point_damage',false),'WeaponWeakPointDamageMod');
 assert.equal(alecaRivenTag('blast',false),'WeaponBlastDamageMod');
 assert.equal(alecaRivenTag('corrosive',false),'WeaponCorrosiveDamageMod');
 assert.equal(alecaRivenTag('gas',false),'WeaponGasDamageMod');
 assert.equal(alecaRivenTag('magnetic',false),'WeaponMagneticDamageMod');
 assert.equal(alecaRivenTag('radiation',false),'WeaponRadiationDamageMod');
 assert.equal(alecaRivenTag('viral',false),'WeaponViralDamageMod');
});

test('negativeRequired enforces mandatory negative even when negativeRequired flag is false in both request and row filter',()=>{
 const reqWithRequiredNeg=mergedRivenRequest({...defaultWanted,required:['critical_chance'],negative:'zoom',negativeRequired:false,negativeOptional:false},false,'pc');
 assert.equal(reqWithRequiredNeg.filters.negativeRequired,true);

 const reqWithOptionalNeg=mergedRivenRequest({...defaultWanted,required:['critical_chance'],negative:'zoom',negativeRequired:false,negativeOptional:true},false,'pc');
 assert.equal(reqWithOptionalNeg.filters.negativeRequired,false);

 const reqWithFlagOnly=mergedRivenRequest({...defaultWanted,required:['critical_chance'],negative:'',negativeRequired:true},false,'pc');
 assert.equal(reqWithFlagOnly.filters.negativeRequired,true);

 const mkRow=(id:string,hasNeg:boolean,similarity=0.9)=>({
  id,source:2 as const,price:100,link:`https://warframe.market/auction/${id}`,time:Date.UTC(2026,0,1),similarity,
  attributes:[
   {tag:'WeaponCritChanceMod',value:150,positive:true,matches:true},
   ...(hasNeg?[{tag:'WeaponZoomFovMod',value:-40,positive:false,matches:true}]:[]),
  ],
 });
 const sample=[mkRow('with-neg',true),mkRow('no-neg',false)];

 // Explicit negative with negativeRequired: false & negativeOptional: false MUST still require a negative
 assert.deepEqual(
  mergedRivenRows(sample,'all',{...defaultWanted,negative:'zoom',negativeRequired:false,negativeOptional:false}).map(r=>r.id),
  ['with-neg'],
 );
 // Optional negative allows listings without a negative
 assert.deepEqual(
  mergedRivenRows(sample,'all',{...defaultWanted,negative:'zoom',negativeRequired:false,negativeOptional:true}).map(r=>r.id),
  ['with-neg','no-neg'],
 );
 // negativeRequired: true with no specific negative slug still requires a negative
 assert.deepEqual(
  mergedRivenRows(sample,'all',{...defaultWanted,negative:'',negativeRequired:true}).map(r=>r.id),
  ['with-neg'],
 );
});

test('mergedRivenRows handles IEEE-754 boundary similarity thresholds accurately (0.56 / 0.57 / 0.58 / 0.29)',()=>{
 const mkRow=(id:string,similarity:number)=>({
  id,source:2 as const,price:100,link:`https://warframe.market/auction/${id}`,time:Date.UTC(2026,0,1),similarity,
  attributes:[{tag:'WeaponCritChanceMod',value:150,positive:true,matches:true}],
 });
 const rows=[
  mkRow('s29',0.29),
  mkRow('s56',0.56),
  mkRow('s569999',0.569999),
  mkRow('s57',0.57),
  mkRow('s58',0.58),
 ];

 // 0.57 * 100 === 56.99999999999999 and 0.58 * 100 === 57.99999999999999 in IEEE-754; both must pass their exact thresholds
 assert.deepEqual(mergedRivenRows(rows,'all',{...defaultWanted,minSimilarity:29}).map(r=>r.id),['s29','s56','s569999','s57','s58']);
 assert.deepEqual(mergedRivenRows(rows,'all',{...defaultWanted,minSimilarity:56}).map(r=>r.id),['s56','s569999','s57','s58']);
 assert.deepEqual(mergedRivenRows(rows,'all',{...defaultWanted,minSimilarity:57}).map(r=>r.id),['s57','s58']);
 assert.deepEqual(mergedRivenRows(rows,'all',{...defaultWanted,minSimilarity:58}).map(r=>r.id),['s58']);
 assert.deepEqual(mergedRivenRows(rows,'all',{...defaultWanted,minSimilarity:59}).map(r=>r.id),[]);
});

test('dark_split_sword_(dual_swords) slug and weapon_recoil alias are accepted by mergedRivenRequest',()=>{
 assert.equal(alecaRivenTag('weapon_recoil',false),'WeaponRecoilReductionMod');
 const req=mergedRivenRequest({...defaultWanted,weaponSlug:'dark_split_sword_(dual_swords)',required:['critical_chance'],negative:'weapon_recoil'},true,'pc');
 assert.equal(req.weaponSlug,'dark_split_sword_(dual_swords)');
 assert.deepEqual(req.attrs,[{name:'WeaponCritChanceMod',positive:true,required:true},{name:'WeaponRecoilReductionMod',positive:false,required:true}]);
});
