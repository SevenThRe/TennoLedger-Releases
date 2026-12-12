import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, 'public');
const DIST_DIR = path.resolve(__dirname, 'dist');
const TAURI_CORE_LOCALIZED_PATH = path.resolve(__dirname, 'src', 'tauriCoreLocalized.ts');

function normalizeFilePath(id: string): string {
  return path.resolve(id.split('?')[0]).toLowerCase();
}

/**
 * Redirects `@tauri-apps/api/core` imports app-wide to `src/tauriCoreLocalized.ts`
 * (except from the shim itself) so every Tauri `invoke` error is automatically
 * localized while preserving machine-readable `backendErrorCode` metadata.
 */
function localizeTauriCoreInvokePlugin(): Plugin {
  const shimNorm = normalizeFilePath(TAURI_CORE_LOCALIZED_PATH);
  return {
    name: 'tennoledger-localize-tauri-core-invoke',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source !== '@tauri-apps/api/core') return null;
      if (importer && normalizeFilePath(importer) === shimNorm) return null;
      return TAURI_CORE_LOCALIZED_PATH;
    },
  };
}

/**
 * Externalized public subdirectories served at runtime from `helper/reference-assets.pak`
 * (or dev-only `qa/` fixtures that must never be bundled into production `myframe-desktop.exe`).
 */
const EXCLUDED_PUBLIC_DIRS = new Set(['reference', 'syndicates', 'qa']);

function copyDirFiltered(srcDir: string, dstDir: string, isRoot: boolean): void {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (isRoot && entry.isDirectory() && EXCLUDED_PUBLIC_DIRS.has(entry.name)) {
      continue;
    }
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copyDirFiltered(srcPath, dstPath, false);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

function copyInlinePublicAssetsPlugin(): Plugin {
  return {
    name: 'tennoledger-inline-public-assets',
    apply: 'build',
    closeBundle() {
      copyDirFiltered(PUBLIC_DIR, DIST_DIR, true);
    },
  };
}

export default defineConfig(({ command }) => ({
  // Keep full `public/` available during `vite dev`, while excluding the 248 MB immutable
  // `reference/` + `syndicates/` artwork pack and `qa/` fixtures from production `dist/`.
  publicDir: command === 'serve' ? 'public' : false,
  plugins: [localizeTauriCoreInvokePlugin(), copyInlinePublicAssetsPlugin()],
  assetsInclude: ['**/*.riv'],
  optimizeDeps: { entries: ['index.html'] },
  server: {
    watch: { ignored: ['**/src-tauri/**', '**/tests/mounted/**'] },
    proxy: {
      '/wm-dev-proxy': {
        target: 'https://api.warframe.market',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/wm-dev-proxy/, ''),
      },
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const norm = id.replace(/\\/g, '/');
          if (norm.includes('node_modules/echarts') || norm.includes('node_modules/zrender')) return 'charts';
          if (norm.includes('node_modules/three/')) return 'three';
          if (norm.includes('node_modules/react/') || norm.includes('node_modules/react-dom/') || norm.includes('node_modules/scheduler/')) return 'react';
          if (norm.includes('node_modules/i18next') || norm.includes('node_modules/react-i18next')) return 'i18n';
          if (norm.includes('node_modules/framer-motion') || norm.includes('node_modules/motion') || norm.includes('node_modules/@number-flow/') || norm.includes('node_modules/number-flow/')) return 'motion';
          if (norm.includes('node_modules/@rive-app')) return 'rive';
          if (norm.includes('node_modules/pinyin-pro')) return 'pinyin';
          if (norm.includes('node_modules/zod/')) return 'zod';
          if (norm.includes('node_modules/ai/')) return 'ai-core';
          const aiSdkMatch = norm.match(/\/node_modules\/@ai-sdk\/([^/]+)\//);
          if (aiSdkMatch) {
            const pkg = aiSdkMatch[1];
            if (pkg === 'provider' || pkg === 'provider-utils') return 'ai-provider';
            return `ai-sdk-${pkg}`;
          }
          if (
            norm.includes('node_modules/react-markdown/') ||
            norm.includes('node_modules/remark-gfm/') ||
            norm.includes('node_modules/unified/') ||
            norm.includes('node_modules/micromark') ||
            norm.includes('node_modules/mdast-util-') ||
            norm.includes('node_modules/remark-') ||
            norm.includes('node_modules/hast-') ||
            norm.includes('node_modules/unist-') ||
            norm.includes('node_modules/vfile')
          ) {
            return 'markdown';
          }
          if (norm.includes('node_modules/lucide-react/') || norm.includes('node_modules/@radix-ui/')) return 'icons';
          if (norm.includes('node_modules/@tauri-apps/')) return 'tauri';
          if (norm.includes('node_modules/@dnd-kit/')) return 'dnd-kit';
          if (norm.includes('node_modules/@tanstack/react-virtual/') || norm.includes('node_modules/@tanstack/virtual-core/')) return 'virtual';
          if (norm.includes('officialItemNamesData')) return 'official-names';
          if (norm.includes('communityThemes.json')) return 'theme-presets';
          return undefined;
        },
      },
    },
  },
}));
