import {defineConfig} from 'vite';
export default defineConfig({
 assetsInclude:['**/*.riv'],
 optimizeDeps:{entries:['index.html']},
 server:{watch:{ignored:['**/src-tauri/**','**/tests/mounted/**']}},
 build:{rollupOptions:{output:{manualChunks:{charts:['echarts'],react:['react','react-dom'],i18n:['i18next','react-i18next']}}}},
});
