import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {artworkSources,knownItemArtwork} from '../src/artworkModel.ts';
test('mod art always selects the full card and never the illustration in the user screenshot',()=>{
 const item={id:'serration',category:'mod',image:'/reference/artwork/fire.png',imageUrl:'https://cdn.alecaframe.com/warframeData/img/RifleDamageAmountMod.jpg',mod:{cardImage:'/reference/artwork/serration-card.png',wikiaThumbnail:'https://wiki.warframe.com/images/SerrationMod.png'}};
 assert.deepEqual(artworkSources(item),[item.mod.cardImage,item.mod.wikiaThumbnail,'/mod-card-placeholder.svg']);
 assert(!artworkSources(item).includes(item.image));
});
test('missing mod card metadata uses an honest card placeholder while ordinary images retain their order',()=>{
 assert.deepEqual(artworkSources({id:'missing',category:'mod',image:'illustration.jpg'}),['/mod-card-placeholder.svg']);
 assert.deepEqual(artworkSources({id:'item',image:'local.png',imageUrl:'remote.png'}),['local.png','remote.png','/reference/ui/question.png']);
});
test('Requiem rewards (Ayatan Stars, Riven Sliver, Exilus Weapon Adapter Blueprint) resolve official on-disk artwork before fallback',()=>{
 for(const id of [
  '/Lotus/Types/Items/FusionTreasures/OroFusexOrnamentB',
  '/Lotus/Types/Items/FusionTreasures/OroFusexOrnamentA',
  '/Lotus/Types/Items/MiscItems/RivenFragment',
  '/Lotus/Types/Recipes/Components/WeaponUtilityUnlockerBlueprint',
 ]){
  const primary=knownItemArtwork(id);
  assert.ok(primary,`expected known artwork for ${id}`);
  assert.ok(existsSync(new URL('../public'+primary,import.meta.url)),`artwork file missing on disk: ${primary}`);
  const sources=artworkSources({id,image:'/reference/artwork/7103cbbb3146baadbd3ca506.png'});
  assert.equal(sources[0],primary);
  assert.notEqual(sources[0],'/reference/ui/question.png');
 }
});
