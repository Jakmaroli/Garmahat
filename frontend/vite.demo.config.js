// Build of the app that runs with no server: the API is answered in the browser by src/demo.
//
//   npx vite build -c vite.demo.config.js --outDir /tmp/garmahat-demo-dist
//
// Output: index.html + assets/ with relative paths (base './'), so it works from file://,
// any static host, or a sandboxed page. Screens can check import.meta.env.VITE_DEMO === '1'.
import { renameSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

process.env.VITE_DEMO = '1';

let outDir = process.env.DEMO_OUT_DIR || '/tmp/garmahat-demo-dist';

/** The entry is index.demo.html; ship it as index.html. */
function renameEntry() {
  return {
    name: 'garmahat-demo-index',
    configResolved(config) {
      outDir = config.build.outDir;
    },
    closeBundle() {
      const from = resolve(outDir, 'index.demo.html');
      if (existsSync(from)) renameSync(from, resolve(outDir, 'index.html'));
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), renameEntry()],
  define: {
    'import.meta.env.VITE_DEMO': JSON.stringify('1'),
  },
  build: {
    outDir,
    emptyOutDir: true,
    rollupOptions: { input: resolve(import.meta.dirname, 'index.demo.html') },
  },
});
