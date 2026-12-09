import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  LOADOUT_MOD_ARTWORK_FALLBACK,
  resolveLoadoutCardImageSources,
} from '../src/assistant/loadoutBuilderModel.ts';
import {
  createBlankSlotsForTemplate,
  resolveBuildLoadout,
  type LoadoutCatalogItem,
} from '../src/assistant/loadoutModel.ts';
import { craftingNames } from '../src/itemNames.ts';
import { navigationChild, navigationChildren } from '../src/navigationModel.ts';
import {
  BUILTIN_ORDIS_CHOREOGRAPHY_CLIPS,
  compileChoreographyClipToCue,
  localizeChoreographyClip,
  matchChoreographyClipByText,
} from '../src/ordisChoreographyPackModel.ts';
import { rewardDisplayName } from '../src/worldModel.ts';

const PUBLIC_DIR = join(process.cwd(), 'public');
const SRC_DIR = join(process.cwd(), 'src');

test('UI-03: light theme CSS inverts monochrome white-silhouette icons while preserving full-color Warframe icons', () => {
  const themeCss = readFileSync(join(SRC_DIR, 'theme.css'), 'utf8');
  const expectedInverted = [
    '/reference/ui/starEmpty.png',
    '/reference/ui/set.png',
    '/reference/ui/wfMarketIconBW.png',
    '/reference/ui/filter.png',
    '/reference/ui/ordering.png',
    '/reference/ui/mods.png',
    '/reference/ui/galaxy.png',
    '/reference/ui/Modular.png',
    '/reference/ui/world.png',
    '/reference/ui/notification.png',
    '/reference/ui/Sortie_b.webp',
    '/reference/ui/fissure.webp',
    '/reference/bounties/bounty.png',
  ];
  for (const icon of expectedInverted) {
    assert.ok(themeCss.includes(icon), `Expected light-theme invert rule to include ${icon}`);
  }

  const invertBlockMatch = themeCss.match(
    /html\[data-theme-scheme=light\]\s+img:is\(([^)]+)\)\{filter:invert\(1\)/,
  );
  assert.ok(invertBlockMatch, 'Expected selective light-theme monochrome icon invert rule');
  const invertList = invertBlockMatch[1];
  const preservedColored = [
    'platinum.png',
    'ducats.png',
    'star2.png',
    'tick.png',
    'vaulted.png',
    'notVaulted.png',
    'mastered_laurel.png',
    'helminth.png',
    'warning.png',
    'wfMarketIcon.png',
    'endo.png',
  ];
  for (const icon of preservedColored) {
    assert.equal(
      invertList.includes(icon),
      false,
      `Full-color icon ${icon} must not be inverted in light theme`,
    );
  }
});

test('UI-07 / FNDRY-11: all catalog mods and arcanes resolve to valid primary artwork without broken local files', () => {
  const catalog = JSON.parse(readFileSync(join(PUBLIC_DIR, 'catalog.json'), 'utf8')) as {
    items: LoadoutCatalogItem[];
  };
  const missingLocal: string[] = [];
  for (const item of catalog.items) {
    if (item.category !== 'mod' && item.category !== 'arcane') continue;
    const sources = resolveLoadoutCardImageSources(item);
    assert.ok(sources.length >= 1, `Expected artwork sources for ${item.name}`);
    const primary = sources[0];
    if (primary.startsWith('/')) {
      if (!existsSync(join(PUBLIC_DIR, primary))) {
        missingLocal.push(`${item.name}: ${primary}`);
      }
    }
  }
  assert.deepEqual(missingLocal, []);

  const umbral = catalog.items.find(i => i.name === 'Umbral Intensify');
  const ash = catalog.items.find(i => i.name === 'Ash');
  assert.ok(umbral && ash);
  const slots = createBlankSlotsForTemplate('warframe');
  slots[2].itemId = umbral.id;
  slots[2].targetRank = 10;
  const resolved = resolveBuildLoadout({
    draft: { title: 'Ash', equipmentId: ash.id, hasCatalystOrReactor: true, slots },
    catalog: [ash, umbral],
  });
  assert.ok(resolved.slots[2].cardImage);
  assert.equal(resolved.slots[2].cardImage?.startsWith('/reference/artwork/'), false);
  assert.ok(existsSync(join(PUBLIC_DIR, LOADOUT_MOD_ARTWORK_FALLBACK)));
});

test('UI-08 / UI-09: component names qualify with parent equipment in both zh-CN and en', () => {
  const catalog = JSON.parse(readFileSync(join(PUBLIC_DIR, 'catalog.json'), 'utf8')) as {
    items: {
      id: string;
      name: string;
      zh?: string;
      category: string;
      recipe?: { parts: { itemId: string }[] };
      displayParts?: { itemId: string }[];
    }[];
  };
  const byId = new Map(catalog.items.map(i => [i.id, i]));
  const zh = craftingNames(byId, false);
  const en = craftingNames(byId, true);

  assert.equal(zh('/Lotus/Types/Recipes/WarframeRecipes/AshPrimeChassisComponent'), 'Ash Prime 机体');
  assert.equal(en('/Lotus/Types/Recipes/WarframeRecipes/AshPrimeChassisComponent'), 'Ash Prime Chassis');
  assert.equal(zh('/Lotus/Types/Recipes/Weapons/WeaponParts/FragorPrimeHead'), '重击巨锤 Prime 锤头');
  assert.equal(en('/Lotus/Types/Recipes/Weapons/WeaponParts/FragorPrimeHead'), 'Fragor Prime Head');

  const collectionSrc = readFileSync(join(SRC_DIR, 'Collection.tsx'), 'utf8');
  assert.match(collectionSrc, /i\?\.category==='component'\?describePart\(i\.id\):itemName\(i,en\)/);
});

test('UI-10 / UI-11: fullWorld scrolls cleanly without fixed viewport clipping and PlayerCard subtitle truncates with ellipsis', () => {
  const worldCss = readFileSync(join(SRC_DIR, 'world.css'), 'utf8');
  assert.equal(
    /\.fullWorld\{[^}]*(?:^|[;{])height:\s*calc\(100vh - 130px\)/.test(worldCss),
    false,
    '.fullWorld must not pin height to calc(100vh - 130px)',
  );
  assert.match(worldCss, /\.fullWorld\{[^}]*height:auto;overflow:visible/);
  assert.match(worldCss, /\.fullWorld \.worldTabBody\{[^}]*min-height:380px;overflow:visible/);

  const playerCardCss = readFileSync(join(SRC_DIR, 'playerCard.css'), 'utf8');
  assert.match(
    playerCardCss,
    /\.accountStatusCopy small\{[^}]*overflow:hidden;text-overflow:ellipsis/,
  );
});

test('UI-12 / UI-13: builtin Ordis choreography clips localize to English and World reward blueprints localize to 蓝图', () => {
  for (const clip of BUILTIN_ORDIS_CHOREOGRAPHY_CLIPS) {
    assert.ok(clip.titleEn, `Missing titleEn for ${clip.id}`);
    assert.ok(clip.descriptionEn, `Missing descriptionEn for ${clip.id}`);
    assert.ok(clip.captionEn, `Missing captionEn for ${clip.id}`);
    assert.ok(clip.triggersEn && clip.triggersEn.length > 0, `Missing triggersEn for ${clip.id}`);

    const enView = localizeChoreographyClip(clip, true);
    assert.doesNotMatch(enView.title, /[\u4e00-\u9fa5]/);
    assert.doesNotMatch(enView.description ?? '', /[\u4e00-\u9fa5]/);
    assert.doesNotMatch(enView.caption ?? '', /[\u4e00-\u9fa5]/);
    for (const trigger of enView.triggers) {
      assert.doesNotMatch(trigger, /[\u4e00-\u9fa5]/);
    }

    const enCue = compileChoreographyClipToCue(clip, true);
    assert.equal(enCue.caption, clip.captionEn);
  }

  assert.equal(
    matchChoreographyClipByText('do an Orokin Salutation', BUILTIN_ORDIS_CHOREOGRAPHY_CLIPS)?.id,
    'orokin-bow',
  );

  assert.equal(
    rewardDisplayName(
      { id: '/Lotus/Types/Recipes/Weapons/AcceltraBlueprint', name: 'Blueprint', category: 'weapon' },
      { name: 'Blueprint', zh: '', category: 'component' },
      [{ name: 'Acceltra', zh: '迅发电浆炮' }],
      false,
    ),
    '迅发电浆炮 蓝图',
  );
  assert.equal(
    rewardDisplayName(
      { id: '/Lotus/Types/Recipes/Weapons/AcceltraPrimeBlueprint', name: 'Blueprint', category: 'weapon' },
      { name: 'Blueprint', zh: '', category: 'component' },
      [{ name: 'Acceltra Prime', zh: '迅发电浆炮 Prime' }],
      false,
    ),
    '迅发电浆炮 Prime 蓝图',
  );
  assert.equal(
    rewardDisplayName(
      { id: '/Lotus/Types/Recipes/Weapons/AcceltraBlueprint', name: 'Blueprint', category: 'weapon' },
      { name: 'Blueprint', zh: '', category: 'component' },
      [{ name: 'Acceltra', zh: '迅发电浆炮' }],
      true,
    ),
    'Acceltra Blueprint',
  );
});

test('UI-14: Planner navigation includes farm-routes and syncs sidebar subview cleanly', () => {
  const plannerViews = navigationChildren.planner.map(child => child.detail.view);
  assert.ok(plannerViews.includes('farm-routes'));
  const farmRouteChild = navigationChild({ page: 'planner', view: 'farm-routes' });
  assert.equal(farmRouteChild?.zh, '刷取路线');
  assert.equal(farmRouteChild?.en, 'Farm Routes');

  const mainSrc = readFileSync(join(SRC_DIR, 'main.tsx'), 'utf8');
  assert.equal(mainSrc.includes("target.view==='farm-routes'?'mods'"), false);

  const modPlannerSrc = readFileSync(join(SRC_DIR, 'ModPlanner.tsx'), 'utf8');
  assert.equal(modPlannerSrc.includes("if(tab!=='farm-routes')onViewChange?.(tab)"), false);
});
