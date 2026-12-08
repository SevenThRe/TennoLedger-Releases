import {test} from 'node:test';import assert from 'node:assert/strict';import {overlayKind,overlayDefaults,parseOverlayPreferences,formatRewardCopyText,nextRewardAutoCopy,buildOverlayRewardVaultedMap,isOverlayRewardVaulted} from '../src/overlayModel.ts';
test('overlay creation uses a finite allowlist and reference overlay defaults are enabled',()=>{assert.equal(overlayDefaults.enabled,true);assert.equal(overlayKind('relic-rewards'),'relic-rewards');assert.equal(overlayKind('../../main'),null);assert.equal(overlayKind('arbitration-live'),null);assert.deepEqual(parseOverlayPreferences({}),overlayDefaults);});
test('overlay settings refuse malformed booleans and invalid scale',()=>{assert.throws(()=>parseOverlayPreferences({enabled:'true'}));assert.throws(()=>parseOverlayPreferences({scale:NaN}));assert.throws(()=>parseOverlayPreferences({scale:69}));assert.throws(()=>parseOverlayPreferences({scale:151}));assert.equal(parseOverlayPreferences({enabled:true,scale:120}).scale,120);});
test('rivenChat and rivenReroll switches stay independent',()=>{
 const parsed=parseOverlayPreferences({rivenChat:true,rivenReroll:false});
 assert.equal(parsed.rivenChat,true);
 assert.equal(parsed.rivenReroll,false);
});
test('relic timeout defaults to fifteen seconds and validates saved values',()=>{assert.equal(parseOverlayPreferences({}).relicTimeoutSeconds,15);assert.equal(parseOverlayPreferences({relicTimeoutSeconds:12}).relicTimeoutSeconds,12);for(const value of [0,61,1.5,'8',NaN])assert.throws(()=>parseOverlayPreferences({relicTimeoutSeconds:value}));});
test('formatRewardCopyText formats prices, quantities > 1, and graceful null price fallback',()=>{
 const text=formatRewardCopyText([
  {itemId:'/a',text:'Gara Prime Blueprint',name:'Gara Prime Blueprint',quantity:1,price:45},
  {itemId:'/b',text:'Forma Blueprint',name:'Forma Blueprint',quantity:2,price:null},
  {itemId:null,text:'Unresolved Drop',quantity:undefined,price:null},
 ]);
 assert.equal(text,'[Gara Prime Blueprint] 45p · 2× [Forma Blueprint] · [Unresolved Drop]');
});
test('nextRewardAutoCopy deduplicates per rewardSession and updates at most once when prices resolve',()=>{
 const first=nextRewardAutoCopy(null,'session-1','[Gara Prime Blueprint] · 2× [Forma Blueprint]',false);
 assert.equal(first.copy,true);
 const sameFramePending=nextRewardAutoCopy(first.next,'session-1','[Gara Prime Blueprint] · 2× [Forma Blueprint]',false);
 assert.equal(sameFramePending.copy,false);
 const settledWithPrices=nextRewardAutoCopy(sameFramePending.next,'session-1','[Gara Prime Blueprint] 45p · 2× [Forma Blueprint]',true);
 assert.equal(settledWithPrices.copy,true);
 const laterCaptureFrame=nextRewardAutoCopy(settledWithPrices.next,'session-1','[Gara Prime Blueprint] 45p · 2× [Forma Blueprint]',true);
 assert.equal(laterCaptureFrame.copy,false);
 const nextSession=nextRewardAutoCopy(laterCaptureFrame.next,'session-2','[Wisp Prime Chassis] 20p',true);
 assert.equal(nextSession.copy,true);
 const nextSessionRepeat=nextRewardAutoCopy(nextSession.next,'session-2','[Wisp Prime Chassis] 20p',true);
 assert.equal(nextSessionRepeat.copy,false);
});
test('nextRewardAutoCopy does not re-copy on settlement when text did not change',()=>{
 const first=nextRewardAutoCopy(null,'session-forma','2× [Forma Blueprint]',false);
 assert.equal(first.copy,true);
 const settledSame=nextRewardAutoCopy(first.next,'session-forma','2× [Forma Blueprint]',true);
 assert.equal(settledSame.copy,false);
 assert.equal(settledSame.next?.settled,true);
});
test('buildOverlayRewardVaultedMap prefers authoritative relic-catalog drop status over stale catalog flags',()=>{
 const vaultedMap=buildOverlayRewardVaultedMap([
  {vaulted:true,rewards:[{id:'/part/cernos'},{id:'/part/kavasa'}]},
  {vaulted:false,rewards:[{id:'/part/cernos'}]},
 ]);
 assert.equal(isOverlayRewardVaulted({id:'/part/cernos',vaulted:true},{vaulted:true},vaultedMap),false);
 assert.equal(isOverlayRewardVaulted({id:'/part/kavasa',vaulted:null},{vaulted:null},vaultedMap),true);
 assert.equal(isOverlayRewardVaulted({id:'/part/fallback',vaulted:true},null,vaultedMap),true);
});
