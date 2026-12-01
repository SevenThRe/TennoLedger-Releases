import test from 'node:test';
import assert from 'node:assert/strict';
import {
 MASTERY_LAYER_PALETTE,
 MASTERY_UNDER_LAYER_COLOR,
 masteryRankLabel,
 progress,
 projectedBreakdown,
 projectedPreviewWidths,
 projectedProgress,
 threshold,
 type MasterySnapshot,
} from '../src/masteryModel.ts';
import {parseMasteryPreferences} from '../src/masteryPreferences.ts';

const makeSnapshot=(masteryRank:number|null,totalXp:number|null):MasterySnapshot=>({
 masteryRank,
 credits:0,
 complete:true,
 counts:{},
 ranks:{},
 favorites:[],
 masteryAccount:totalXp==null?{ranksComplete:false}:{totalXp,ranksComplete:true},
});

test('projectedProgress matches single-rank progress when XP has not overflowed',()=>{
 const snap=makeSnapshot(15,threshold(15)+31000);
 const single=progress(snap)!;
 const proj=projectedProgress(snap)!;
 assert.equal(proj.actualRank,15);
 assert.equal(proj.projectedRank,15);
 assert.equal(proj.nextRank,16);
 assert.equal(proj.overflowRanks,0);
 assert.equal(proj.totalOverflowXp,0);
 assert.equal(proj.layerCurrent,single.current);
 assert.equal(proj.layerNeeded,single.needed);
 assert.equal(proj.layerRemaining,single.remaining);
 assert.equal(proj.layerPercent,single.percent);
 assert.equal(proj.underLayerColor,null);
 assert.equal(proj.stackColors.length,1);
});

test('projectedProgress uses non-colliding Warframe palette and obsidian under-layer across banked ranks',()=>{
 const snap=makeSnapshot(15,850000);
 const proj=projectedProgress(snap)!;
 assert.equal(proj.actualRank,15);
 assert.equal(proj.projectedRank,18);
 assert.equal(proj.nextRank,19);
 assert.equal(proj.overflowRanks,3);
 assert.equal(proj.layerCurrent,40000);
 assert.equal(proj.layerNeeded,92500);
 assert.equal(proj.layerRemaining,52500);
 assert.equal(proj.layerPercent,43);
 assert.equal(proj.totalOverflowXp,850000-threshold(16));
 assert.equal(proj.underLayerColor,MASTERY_UNDER_LAYER_COLOR);
 assert.equal(proj.layerColor,MASTERY_LAYER_PALETTE[3]);
 assert.equal(proj.stackColors.length,4);
});

test('projectedBreakdown computes banked exam steps, weapon/frame equivalents, and milestone targets',()=>{
 const proj=projectedProgress(makeSnapshot(15,850000))!;
 const detail=projectedBreakdown(proj);
 assert.equal(detail.hiddenBankedCount,0);
 assert.equal(detail.steps.length,4);
 assert.deepEqual(detail.steps.map(s=>[s.fromRank,s.toRank,s.banked,s.examOrder]),[
  [15,16,true,1],
  [16,17,true,2],
  [17,18,true,3],
  [18,19,false,4],
 ]);
 assert.equal(detail.weaponsNeeded,Math.ceil(52500/3000));
 assert.equal(detail.framesNeeded,Math.ceil(52500/6000));
 assert.equal(detail.milestoneRank,30);
 assert.equal(detail.milestoneRemainingXp,threshold(30)-850000);

 // Pre-MR16 targets MR 16 milestone and collapses >4 banked ranks cleanly
 const low=projectedProgress(makeSnapshot(5,threshold(12)+6000))!;
 const lowDetail=projectedBreakdown(low,4);
 assert.equal(lowDetail.hiddenBankedCount,3);
 assert.equal(lowDetail.steps.length,5);
 assert.equal(lowDetail.milestoneRank,16);
});

test('projectedProgress handles exact rank boundary and Legendary ranks cleanly',()=>{
 const exact=projectedProgress(makeSnapshot(15,threshold(16)))!;
 assert.equal(exact.projectedRank,16);
 assert.equal(exact.overflowRanks,1);
 assert.equal(exact.layerCurrent,0);
 assert.equal(exact.layerPercent,0);
 assert.equal(exact.underLayerColor,MASTERY_UNDER_LAYER_COLOR);
 assert.equal(exact.layerColor,MASTERY_LAYER_PALETTE[1]);

 const lrXp=threshold(32)+73750;
 const lr=projectedProgress(makeSnapshot(29,lrXp))!;
 assert.equal(lr.projectedRank,32);
 assert.equal(lr.nextRank,33);
 assert.equal(lr.overflowRanks,3);
 assert.equal(lr.layerNeeded,147500);
 assert.equal(lr.layerPercent,50);
 assert.equal(masteryRankLabel(30,false),'30 段');
 assert.equal(masteryRankLabel(30,true),'MR 30');
 assert.equal(masteryRankLabel(32,false),'传奇 2');
 assert.equal(masteryRankLabel(32,true),'LR 2');
});

test('projectedPreviewWidths keeps favorites and hover responsive on overflowed layers',()=>{
 const proj=projectedProgress(makeSnapshot(15,850000))!;
 const mid=projectedPreviewWidths(proj,18500,3000);
 assert.equal(Math.round(mid.fav),20);
 assert.ok(mid.hover>3&&mid.hover<4);
 assert.equal(mid.favExtraRanks,0);
 assert.equal(mid.hoverExtraRanks,0);

 const spill=projectedPreviewWidths(proj,60000,6000);
 assert.equal(spill.fav,100-proj.layerPercent);
 assert.equal(spill.hover,0);
 assert.equal(spill.favExtraRanks,1);
 assert.equal(spill.favTargetRank,19);
 assert.equal(spill.hoverTargetRank,19);
});

test('projectedProgress never fabricates missing XP and preferences default showProjectedRank on with explicit opt-out',()=>{
 assert.equal(projectedProgress(null),null);
 assert.equal(projectedProgress(makeSnapshot(null,500000)),null);
 assert.equal(projectedProgress(makeSnapshot(15,null)),null);

 assert.deepEqual(parseMasteryPreferences(null),{includeForma:true,hideFounders:false,showProjectedRank:true});
 assert.deepEqual(parseMasteryPreferences('{"includeForma":false,"hideFounders":true}'),{includeForma:false,hideFounders:true,showProjectedRank:true});
 assert.deepEqual(parseMasteryPreferences('{"showProjectedRank":false}'),{includeForma:true,hideFounders:false,showProjectedRank:false});
});
