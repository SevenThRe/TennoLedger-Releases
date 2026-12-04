import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CARD_GRID_MIN_WIDTHS,
  DEFAULT_CARD_GRID_GAP,
  computeCardGridColumns,
  type CardGridKind,
} from '../src/cardGridLayoutModel.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.resolve(__dirname, '../src');

function readSrc(relPath: string): string {
  return readFileSync(path.join(srcDir, relPath), 'utf8');
}

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

test('computeCardGridColumns reduces columns cleanly across 1440, 1080, 900, 680, 340 viewports', () => {
  const expected: Record<CardGridKind, Record<number, number>> = {
    foundry: { 1440: 4, 1080: 3, 900: 2, 680: 2, 340: 1 },
    inventory: { 1440: 5, 1080: 3, 900: 3, 680: 2, 340: 1 },
    inventoryCompact: { 1440: 1, 1080: 1, 900: 1, 680: 1, 340: 1 },
    arcaneCollection: { 1440: 5, 1080: 3, 900: 3, 680: 2, 340: 1 },
    relic: { 1440: 3, 1080: 2, 900: 2, 680: 1, 340: 1 },
  };

  for (const [kind, table] of Object.entries(expected) as [CardGridKind, Record<number, number>][]) {
    for (const [widthStr, cols] of Object.entries(table)) {
      const width = Number(widthStr);
      const actual = computeCardGridColumns(width, kind);
      assert.equal(actual, cols, `${kind} @ ${width}px should resolve to ${cols} cols`);
      if (actual > 1) {
        const cardWidth = (width - (actual - 1) * DEFAULT_CARD_GRID_GAP) / actual;
        assert.ok(
          cardWidth >= CARD_GRID_MIN_WIDTHS[kind],
          `${kind} @ ${width}px card width ${cardWidth.toFixed(1)}px must be >= ${CARD_GRID_MIN_WIDTHS[kind]}px`,
        );
      }
    }
  }
});

test('computeCardGridColumns handles invalid widths and custom gaps safely', () => {
  assert.equal(computeCardGridColumns(0, 'foundry'), 1);
  assert.equal(computeCardGridColumns(-200, 'relic'), 1);
  assert.equal(computeCardGridColumns(Number.NaN, 'inventory'), 1);
  assert.equal(computeCardGridColumns(Number.POSITIVE_INFINITY, 'foundry'), 1);
  assert.equal(computeCardGridColumns(1284, 'foundry', 12), 4);
  assert.equal(computeCardGridColumns(1283, 'foundry', 12), 3);
  assert.equal(computeCardGridColumns(960, 'foundry', 12), 3);
  assert.equal(computeCardGridColumns(959, 'foundry', 12), 2);
  assert.equal(computeCardGridColumns(732, 'relic', 12), 2);
  assert.equal(computeCardGridColumns(731, 'relic', 12), 1);
  assert.equal(computeCardGridColumns(700, 'foundry', 20), 2);
  assert.equal(computeCardGridColumns(2560, 'inventoryCompact', 12), 1);
  assert.equal(computeCardGridColumns(1920, 'inventoryCompact', 0), 1);
  assert.equal(computeCardGridColumns(0, 'inventoryCompact'), 1);
});

test('relic.css fixes .relicGrid flex column container and RelicPlanner uses computeCardGridColumns', () => {
  const relicCss = stripCssComments(readSrc('relic.css'));
  const relicGridMatch = relicCss.match(/\.relicGrid\s*\{([^}]*)\}/);
  assert.ok(relicGridMatch, '.relicGrid rule must exist in relic.css');
  const relicGridBody = relicGridMatch[1];

  assert.doesNotMatch(relicGridBody, /grid-template-columns/i);
  assert.doesNotMatch(relicGridBody, /display\s*:\s*grid/i);
  assert.match(relicGridBody, /display\s*:\s*flex/i);
  assert.match(relicGridBody, /flex-direction\s*:\s*column/i);
  assert.match(relicCss, /\.relicGrid\s*>\s*\.virtualGridContainer\s*\{[^}]*width\s*:\s*100%/);
  assert.match(relicCss, /\.relicGrid\s*>\s*\.virtualGridContainer\s*\{[^}]*flex-shrink\s*:\s*0/);
  assert.match(relicCss, /\.relicResultsMore\s*\{[^}]*width\s*:\s*100%/);
  assert.match(relicCss, /\.relicPlannerEmpty\s*\{[^}]*width\s*:\s*100%/);

  const relicTsx = readSrc('RelicPlanner.tsx');
  assert.match(relicTsx, /computeCardGridColumns\s*\(\s*w\s*,\s*'relic'\s*,\s*12\s*\)/);
});

test('foundry-visual.css enforces container-query scaling and minimum readable artwork width', () => {
  const css = stripCssComments(readSrc('foundry-visual.css'));

  const visualCardMatch = css.match(/\.itemGrid\s+\.itemCard\.visualCard\s*\{([^}]*)\}/);
  assert.ok(visualCardMatch, '.itemGrid .itemCard.visualCard rule must exist');
  assert.match(visualCardMatch[1], /container-type\s*:\s*inline-size/i);

  const artworkWrapMatch = css.match(/\.visualCard\s+\.foundryArtworkWrap\s*\{([^}]*)\}/);
  assert.ok(artworkWrapMatch, '.visualCard .foundryArtworkWrap rule must exist');
  assert.match(artworkWrapMatch[1], /min-width\s*:\s*80px/i);
  assert.match(artworkWrapMatch[1], /flex\s*:\s*1\s+1\s+92px/i);

  const orbsMatch = css.match(/\.visualCard\s+\.componentOrbs\s*\{([^}]*)\}/);
  assert.ok(orbsMatch, '.visualCard .componentOrbs rule must exist');
  assert.match(orbsMatch[1], /flex\s*:\s*0\s+1\s+154px/i);
  assert.match(orbsMatch[1], /max-width\s*:\s*154px/i);
  assert.match(orbsMatch[1], /width\s*:\s*auto/i);

  const c285 = css.match(/@container\s*\(\s*max-width\s*:\s*285px\s*\)\s*\{([\s\S]*?)\}\s*(?:\n|$)/);
  assert.ok(c285, '@container (max-width: 285px) block must exist');
  assert.match(c285[1], /min-width\s*:\s*72px/i);
  assert.match(c285[1], /max-width\s*:\s*128px/i);
  assert.match(c285[1], /width\s*:\s*38px/i);
  assert.match(c285[1], /height\s*:\s*38px/i);

  const c230 = css.match(/@container\s*\(\s*max-width\s*:\s*230px\s*\)\s*\{([\s\S]*?)\}\s*(?:\n|$)/);
  assert.ok(c230, '@container (max-width: 230px) block must exist');
  assert.match(c230[1], /flex-direction\s*:\s*column/i);
  assert.match(c230[1], /width\s*:\s*34px/i);
  assert.match(c230[1], /height\s*:\s*34px/i);
});

test('CommandPalette avoids layoutId pill drift inside scrollable list and uses crisp CSS row highlight', () => {
  const tsx = readSrc('CommandPalette.tsx');
  assert.doesNotMatch(tsx, /layoutId=["']cmd-palette-active["']/);
  assert.doesNotMatch(tsx, /<TabPill\b/);
  assert.doesNotMatch(tsx, /cmdPaletteActiveBg/);

  const css = stripCssComments(readSrc('commandPalette.css'));
  const rowMatch = css.match(/\.cmdPaletteRow\s*\{([^}]*)\}/);
  assert.ok(rowMatch, '.cmdPaletteRow rule must exist');
  assert.match(rowMatch[1], /position\s*:\s*relative/i);
  assert.match(rowMatch[1], /box-sizing\s*:\s*border-box/i);
  assert.match(rowMatch[1], /flex-shrink\s*:\s*0/i);
  assert.match(rowMatch[1], /transition\s*:/i);

  assert.match(css, /\.cmdPaletteRow::before\s*\{/);
  assert.match(css, /\.cmdPaletteRow\.active::before\s*\{[^}]*opacity\s*:\s*1/);
  assert.match(css, /\.cmdPaletteRow:hover\s*\{/);
  assert.match(css, /\.cmdPaletteRow\.active[\s\S]*?background\s*:/);
  assert.match(css, /\.cmdPaletteItemWrap\s*\{[^}]*flex-shrink\s*:\s*0/);
});

test('Collection re-attaches ResizeObserver and scroll listener after initialLoading completes', () => {
  const tsx = readSrc('Collection.tsx');
  const initialLoadingIdx = tsx.indexOf('const initialLoading=');
  const gridHostIdx = tsx.indexOf('const gridHostRef=');
  assert.ok(initialLoadingIdx >= 0 && gridHostIdx >= 0, 'initialLoading and gridHostRef must exist');
  assert.ok(initialLoadingIdx < gridHostIdx, 'initialLoading must be declared before gridHostRef effects');

  assert.match(
    tsx,
    /computeCardGridColumns\(w,kind,DEFAULT_CARD_GRID_GAP\)[\s\S]*?\[page,category,arcaneCollection,inventoryView\.view,initialLoading\]/,
  );
  assert.match(
    tsx,
    /const anchor=layoutRef\.current;[\s\S]*?\[page,category,initialLoading\]/,
  );
});

test('inventory.css configures single-column compact list layout with container queries and zero legacy conflicts', () => {
  const css = stripCssComments(readSrc('inventory.css'));

  assert.doesNotMatch(css, /\.inventoryCompact\s+\.inventoryInfo\b/);
  assert.doesNotMatch(css, /\.inventoryCompact\s+\.inventoryNumbers\s*\{[^}]*flex-direction\s*:\s*column/i);

  assert.match(
    css,
    /\.inventoryGrid\.inventoryCompact\s*\{[^}]*grid-template-columns\s*:\s*minmax\(0,\s*1fr\)[^}]*gap\s*:\s*6px[^}]*container-type\s*:\s*inline-size/i,
  );
  assert.match(
    css,
    /\.inventoryGrid\.inventoryCompact\s+\.inventoryCard[^\{]*\{[^}]*container-type\s*:\s*inline-size[^}]*grid-template-columns\s*:\s*44px\s+minmax\(180px,\s*1fr\)\s+minmax\(220px,\s*280px\)/i,
  );
  assert.match(
    css,
    /\.inventoryGrid\.inventoryCompact\s+\.inventoryCard\.hasSaleSafety[^\{]*\{[^}]*grid-template-columns\s*:\s*44px\s+minmax\(160px,\s*1fr\)\s+minmax\(220px,\s*270px\)\s+minmax\(200px,\s*240px\)/i,
  );
  assert.match(
    css,
    /\.inventoryGrid\.inventoryCompact\s+\.inventoryIdentity\s*\{[^}]*min-width\s*:\s*0/i,
  );
  assert.match(
    css,
    /\.inventoryGrid\.inventoryCompact\s+\.inventorySaleSafety\s*\{[^}]*grid-column\s*:\s*3[^}]*grid-row\s*:\s*1/i,
  );
  assert.match(
    css,
    /\.inventoryGrid\.inventoryCompact\s+\.inventoryCard\.hasSaleSafety\s+\.inventoryCardFooter[^\{]*\{[^}]*grid-column\s*:\s*4[^}]*grid-row\s*:\s*1/i,
  );

  const c859 = css.match(/@container\s+inventory-compact\s*\(\s*max-width\s*:\s*859px\s*\)\s*\{([\s\S]*?)\}\s*(?:\n|$)/);
  assert.ok(c859, '@container inventory-compact (max-width: 859px) block must exist');
  assert.match(c859[1], /grid-template-columns\s*:\s*44px\s+minmax\(0,\s*1fr\)\s+minmax\(190px,\s*240px\)/i);
  assert.match(c859[1], /grid-column\s*:\s*1\s*\/\s*-1\s*;\s*grid-row\s*:\s*2/i);
  assert.match(c859[1], /grid-column\s*:\s*3\s*;\s*grid-row\s*:\s*1/i);

  const c560 = css.match(/@container\s+inventory-compact\s*\(\s*max-width\s*:\s*560px\s*\)\s*\{([\s\S]*?)\}\s*(?:\n|$)/);
  assert.ok(c560, '@container inventory-compact (max-width: 560px) block must exist');
  assert.match(c560[1], /grid-template-columns\s*:\s*44px\s+minmax\(0,\s*1fr\)/i);
  assert.match(c560[1], /grid-column\s*:\s*1\s*\/\s*-1\s*;\s*grid-row\s*:\s*auto/i);
});

test('Collection locks compact list view to 1 column and re-measures rowVirtualizer on view switch', () => {
  const tsx = readSrc('Collection.tsx');
  assert.match(tsx, /const\s+isCompactList\s*=\s*page==='inventory'&&!arcaneCollection&&inventoryView\.view==='compact'/);
  assert.match(tsx, /estimateSize:\(\)=>page==='inventory'\?\(isCompactList\?76:214\):234/);
  assert.match(tsx, /gap:isCompactList\?6:12/);
  assert.match(tsx, /isCompactList\?82:226/);
  assert.match(
    tsx,
    /useEffect\(\(\)=>\{[\s\S]*?rowVirtualizer\.measure\(\);[\s\S]*?\},\[page,category,arcaneCollection,inventoryView\.view,gridCols\]\)/,
  );
});
