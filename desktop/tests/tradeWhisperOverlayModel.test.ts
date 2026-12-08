import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {
 formatOrdisTradeWhisperCallout,
 parseTradeWhisperDetected,
 resolveTradeWhisperItem,
 stripSetSuffixForTradeSearch,
 type WhisperCatalogItem,
 type WhisperMarketRow,
} from '../src/tradeWhisperOverlayModel.ts';
import {overlayKind,parseOverlayPreferences} from '../src/overlayModel.ts';
import type {InventorySet} from '../src/inventorySetsModel.ts';

test('overlayModel supports trade-whisper overlay kind and preference defaulting to true',()=>{
 assert.equal(overlayKind('trade-whisper'),'trade-whisper');
 assert.equal(parseOverlayPreferences({}).tradeWhisper,true);
 assert.equal(parseOverlayPreferences({tradeWhisper:false}).tradeWhisper,false);
});

test('stripSetSuffixForTradeSearch removes Set / 一套 suffix so game trade search finds all parts',()=>{
 assert.equal(stripSetSuffixForTradeSearch('Wisp Prime Set'),'Wisp Prime');
 assert.equal(stripSetSuffixForTradeSearch('沙罗之牙 Prime 一套'),'沙罗之牙 Prime');
 assert.equal(stripSetSuffixForTradeSearch('沙罗之牙 Prime 握柄'),'沙罗之牙 Prime 握柄');
});

test('resolveTradeWhisperItem translates English WFM whisper to Chinese/English with real parent artwork and one-click copy name',()=>{
 const wmDoc=JSON.parse(readFileSync(new URL('../public/wm-prices.json',import.meta.url),'utf-8')) as {rows:WhisperMarketRow[]};
 const catDoc=JSON.parse(readFileSync(new URL('../public/catalog.json',import.meta.url),'utf-8')) as {items:WhisperCatalogItem[]};
 const setDoc=JSON.parse(readFileSync(new URL('../public/inventory-sets.json',import.meta.url),'utf-8')) as {sets:InventorySet[]};
 const catalogById=new Map(catDoc.items.map(i=>[i.id,i]));

 const parsed=parseTradeWhisperDetected({
  id:'w-1',
  accountScope:'scope-a',
  partner:'BronyaZaychik19',
  intent:'buy',
  itemName:'Sarofang Prime Handle',
  platinum:2,
  quantity:1,
  source:'chat-ocr',
  capturedAt:'2026-12-08T13:50:00Z',
 },'scope-a');
 assert.ok(parsed);

 const zh=resolveTradeWhisperItem({
  whisper:parsed,
  wmRows:wmDoc.rows,
  catalogById,
  sets:setDoc.sets,
  counts:{'/Lotus/Types/Recipes/Weapons/WeaponParts/SarofangPrimeHandle':3},
  en:false,
 });
 assert.equal(zh.localizedName,'沙罗之牙 Prime 握柄');
 assert.equal(zh.secondaryName,'Sarofang Prime Handle');
 assert.equal(zh.copySearchName,'沙罗之牙 Prime 握柄');
 assert.equal(zh.inviteCommand,'/invite BronyaZaychik19');
 assert.equal(zh.ownedCount,3);
 assert.equal(zh.artworkItem?.id,'/Lotus/Weapons/Tenno/Melee/Axe/PrimeVorunaAxeWeapon');
 assert.ok(formatOrdisTradeWhisperCallout(zh,false).includes('BronyaZaychik19'));
 assert.ok(formatOrdisTradeWhisperCallout(zh,false).includes('沙罗之牙 Prime 握柄'));

 const enRes=resolveTradeWhisperItem({
  whisper:parsed,
  wmRows:wmDoc.rows,
  catalogById,
  sets:setDoc.sets,
  counts:{'/Lotus/Types/Recipes/Weapons/WeaponParts/SarofangPrimeHandle':3},
  en:true,
 });
 assert.equal(enRes.localizedName,'Sarofang Prime Handle');
 assert.equal(enRes.copySearchName,'Sarofang Prime Handle');
 assert.ok(formatOrdisTradeWhisperCallout(enRes,true).includes('Sarofang Prime Handle'));

 // Full set whisper translates and strips 一套 for game search pasting
 const setWhisper=parseTradeWhisperDetected({
  partner:'TennoBuyer',
  intent:'buy',
  itemName:'Sarofang Prime Set',
  platinum:45,
  quantity:1,
 })!;
 const zhSet=resolveTradeWhisperItem({
  whisper:setWhisper,
  wmRows:wmDoc.rows,
  catalogById,
  sets:setDoc.sets,
  en:false,
 });
 assert.equal(zhSet.localizedName,'沙罗之牙 Prime 一套');
 assert.equal(zhSet.copySearchName,'沙罗之牙 Prime');
});
