import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const require = createRequire(new URL('../../package.json', import.meta.url));
const { build } = require('esbuild');

const resolveDir = fileURLToPath(new URL('../../src/', import.meta.url));
const built = await build({
  stdin: {
    contents: `import React from 'react';
import { createRoot } from 'react-dom/client';
import InventoryChanges from './InventoryChanges';
createRoot(document.getElementById('root')).render(<InventoryChanges />);`,
    resolveDir,
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  format: 'iife',
  jsx: 'automatic',
  define: { 'import.meta.env.DEV': 'false' },
  plugins: [
    {
      name: 'css-stub',
      setup(b) {
        b.onResolve({ filter: /\.css$/ }, a => ({ path: a.path, namespace: 'css-stub' }));
        b.onLoad({ filter: /.*/, namespace: 'css-stub' }, () => ({ loader: 'js', contents: '' }));
      },
    },
    {
      name: 'inventory-changes-boundaries',
      setup(b) {
        b.onResolve(
          {
            filter:
              /^(\.\/api|\.\/AccountProvider|\.\/MarketAccount|\.\/useMarketPrices|\.\/useCollectionSnapshot|\.\/Artwork|\.\/InventoryChangeQuote|\.\/PanelIcon|\.\/escapeStack|\.\/useFocusTrap|\.\/MotionProvider|motion\/react|@tauri-apps\/api\/core|@tauri-apps\/api\/event|react-i18next)$/,
          },
          a => ({ path: a.path, namespace: 'mock' }),
        );
        b.onLoad({ filter: /.*/, namespace: 'mock' }, a => {
          if (a.path === './api') return { loader: 'js', contents: 'export const native = true;' };
          if (a.path === './AccountProvider') return { loader: 'js', contents: 'export const useAccounts = () => ({ scope: "acct-v1-test" });' };
          if (a.path === './MarketAccount') return { loader: 'js', contents: 'export const useMarketSession = () => ({ platform: "pc", connected: false });' };
          if (a.path === './useMarketPrices') return { loader: 'js', contents: 'export const useMarketPrices = () => ({ snapshot: null, error: "" });' };
          if (a.path === './useCollectionSnapshot') return { loader: 'js', contents: 'export const useCollectionSnapshot = () => ({ complete: true, counts: { "/Lotus/Types/Recipes/Weapons/WeaponParts/AcceltraPrimeBarrel": 2, "/Lotus/Types/Recipes/Weapons/WeaponParts/BoltorPrimeStock": 1 } });' };
          if (a.path === './Artwork') return { loader: 'js', contents: 'export default function Artwork() { return null; }' };
          if (a.path === './InventoryChangeQuote') return { loader: 'js', contents: 'export default function InventoryChangeQuote() { return null; }' };
          if (a.path === './PanelIcon') return { loader: 'js', contents: 'export default function PanelIcon() { return null; }' };
          if (a.path === './escapeStack') return { loader: 'js', contents: 'export const useEscapeHandler = () => {};' };
          if (a.path === './useFocusTrap') return { loader: 'js', contents: 'export const useFocusTrap = () => {};' };
          if (a.path === './MotionProvider') {
            return {
              loader: 'js',
              resolveDir,
              contents: `import React from 'react';
export const useMotion = () => ({ tier: 'reduced', reduced: true, userReduced: true, systemReduced: false });
export const TabPill = ({ className }) => React.createElement('span', { className });
export const MotionNumber = ({ value }) => React.createElement('span', null, String(value));
export const modalBackdropProps = () => ({});
export const modalPanelProps = () => ({});`,
            };
          }
          if (a.path === 'motion/react') {
            return {
              loader: 'js',
              resolveDir,
              contents: `import React from 'react';
export const AnimatePresence = ({ children }) => React.createElement(React.Fragment, null, children);
const cache = {};
export const m = new Proxy({}, { get: (_, tag) => (cache[tag] ||= React.forwardRef(({ initial, animate, exit, transition, layoutId, ...rest }, ref) => React.createElement(String(tag), { ...rest, ref }))) });`,
            };
          }
          if (a.path === '@tauri-apps/api/core') {
            return { loader: 'js', contents: 'export const invoke = (...args) => window.mockInvoke(...args);' };
          }
          if (a.path === '@tauri-apps/api/event') {
            return { loader: 'js', contents: 'export const listen = async () => () => {};' };
          }
          if (a.path === 'react-i18next') {
            return { loader: 'js', contents: 'export const useTranslation = () => ({ i18n: { language: window.mockLang || "zh-CN" } });' };
          }
          return { loader: 'js', contents: '' };
        });
      },
    },
  ],
});

const tick = (ms = 40) => new Promise(r => setTimeout(r, ms));

const dom = new JSDOM('<div id="root"></div>', {
  url: 'http://localhost/',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
});
const w = dom.window;
w.mockLang = 'zh-CN';
w.IntersectionObserver = class {
  observe() {}
  disconnect() {}
};

const barrelId = '/Lotus/Types/Recipes/Weapons/WeaponParts/AcceltraPrimeBarrel';
const stockId = '/Lotus/Types/Recipes/Weapons/WeaponParts/BoltorPrimeStock';
const weaponAcceltra = '/Lotus/Weapons/Tenno/LongGuns/AcceltraPrime';
const weaponBoltor = '/Lotus/Weapons/Tenno/LongGuns/BoltorPrime';

w.mockInvoke = async command => {
  if (command === 'inventory_changes') {
    return {
      revision: 3,
      pending: {
        [barrelId]: { quantity: 1, firstSeen: '2026-12-01T10:00:00Z', lastSeen: '2026-12-01T10:00:00Z', arcaneCopies: false },
        [stockId]: { quantity: 2, firstSeen: '2026-12-01T10:00:00Z', lastSeen: '2026-12-01T10:00:00Z', arcaneCopies: false },
      },
    };
  }
  return null;
};

w.fetch = async url => {
  const path = String(url);
  if (path.endsWith('/catalog.json')) {
    return {
      ok: true,
      json: async () => ({
        items: [
          { id: weaponAcceltra, name: 'Acceltra Prime', zh: '迅发电浆炮 Prime', category: 'primary', recipe: { parts: [{ itemId: barrelId }] } },
          { id: barrelId, name: 'Barrel', zh: '枪管', category: 'component' },
          { id: weaponBoltor, name: 'Boltor Prime', zh: '螺钉步枪 Prime', category: 'primary', recipe: { parts: [{ itemId: stockId }] } },
          { id: stockId, name: 'Stock', zh: '枪托', category: 'component' },
        ],
      }),
    };
  }
  if (path.endsWith('/inventory-tradables.json')) {
    return {
      ok: true,
      json: async () => ({ [barrelId]: 'acceltra_prime_barrel', [stockId]: 'boltor_prime_stock' }),
    };
  }
  if (path.endsWith('/sale-crafting-index.json')) {
    return {
      ok: true,
      json: async () => ({ ducats: { [barrelId]: 45, [stockId]: 15 } }),
    };
  }
  throw new Error('Unexpected fetch: ' + path);
};

const openedMarketEvents = [];
w.addEventListener('myframe-open-market', e => openedMarketEvents.push(e.detail));

w.eval(built.outputFiles[0].text);
await tick(80);

const openBtn = w.document.querySelector('.inventoryChangesOpen');
assert.ok(openBtn, 'Expected new items notice button to mount');
openBtn.click();
await tick(80);

const headings = [...w.document.querySelectorAll('.inventoryChangeIdentity strong')].map(n => n.textContent);
assert.deepEqual(headings.sort(), ['螺钉步枪 Prime 枪托', '迅发电浆炮 Prime 枪管']);
assert.equal(headings.includes('枪管'), false, 'Should not render bare 枪管');
assert.equal(headings.includes('枪托'), false, 'Should not render bare 枪托');

// Search by weapon name filters correctly (SearchInput debounces 180ms)
const searchInput = w.document.querySelector('.inventoryChangesSearch input');
assert.ok(searchInput, 'Expected search input');
const setter = Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value').set;
setter.call(searchInput, '迅发');
searchInput.dispatchEvent(new w.Event('input', { bubbles: true }));
await tick(260);

const filteredHeadings = [...w.document.querySelectorAll('.inventoryChangeIdentity strong')].map(n => n.textContent);
assert.deepEqual(filteredHeadings, ['迅发电浆炮 Prime 枪管']);

// Clicking Trade emits qualified ZH and EN names
const tradeBtn = w.document.querySelector('.inventoryChangeTrade');
assert.ok(tradeBtn, 'Expected trade button');
tradeBtn.click();
await tick(40);
assert.equal(openedMarketEvents.length, 1);
assert.equal(openedMarketEvents[0].name, '迅发电浆炮 Prime 枪管');
assert.equal(openedMarketEvents[0].englishName, 'Acceltra Prime Barrel');

dom.window.close();
console.log('Mounted InventoryChanges tests passed (qualified weapon barrel/stock names, search, and trade event).');
