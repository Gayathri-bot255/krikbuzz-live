/** Builds the website as a static page with the match running in the browser: npm run build:demo */
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const swaps: [RegExp, string][] = [[/\/AuthDialog\.tsx$/, './demo/JoinDialog.tsx'], [/^\.\/Alerts\.tsx$/, './demo/Alerts.tsx'], [/\/(config|llm)\.ts$/, './demo/stubs.ts']];

export default defineConfig({
  root: 'demo',
  base: './',
  define: { 'import.meta.env.VITE_DEMO': 'true' },
  plugins: [react(), { name: 'demo-swaps', enforce: 'pre', resolveId(id, from) { const hit = from && !from.includes('node_modules') && swaps.find(([re]) => re.test(id)); return hit ? at(hit[1]) : null; } }],
  build: { outDir: '../dist-demo', emptyOutDir: true, assetsInlineLimit: 500_000, modulePreload: false, rollupOptions: { output: { entryFileNames: 'app.js', assetFileNames: 'app[extname]' } } },
});
