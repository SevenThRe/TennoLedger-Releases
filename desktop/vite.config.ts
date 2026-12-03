import { defineConfig } from 'vite';

export default defineConfig({
  assetsInclude: ['**/*.riv'],
  optimizeDeps: { entries: ['index.html'] },
  server: { watch: { ignored: ['**/src-tauri/**', '**/tests/mounted/**'] } },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/echarts') || id.includes('node_modules/zrender')) return 'charts';
          if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/') || id.includes('node_modules/scheduler/')) return 'react';
          if (id.includes('node_modules/i18next') || id.includes('node_modules/react-i18next')) return 'i18n';
          if (id.includes('node_modules/framer-motion') || id.includes('node_modules/motion')) return 'motion';
          if (id.includes('node_modules/@rive-app')) return 'rive';
          if (id.includes('node_modules/pinyin-pro')) return 'pinyin';
          if (id.includes('officialItemNamesData')) return 'official-names';
          return undefined;
        },
      },
    },
  },
});
