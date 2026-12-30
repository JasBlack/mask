// Mask: a static build with every path relative, so dist/ can be served from any folder.
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

const here = fileURLToPath(new URL('.', import.meta.url));
// the runtimes kept on the device are kept under these versions (src/files.js): a new release is fetched anew
const versionOf = (name) => JSON.parse(readFileSync(`${here}node_modules/${name}/package.json`, 'utf8')).version;

export default {
  root: here,
  base: './',
  publicDir: 'public',
  optimizeDeps: { entries: ['index.html'] },
  define: {
    __MEDIAPIPE_VERSION__: JSON.stringify(versionOf('@mediapipe/tasks-vision')),
    __LITERT_VERSION__: JSON.stringify(versionOf('@litertjs/core')),
  },
  build: {
    target: 'es2022',
    outDir: `${here}dist`,
    emptyOutDir: true,
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    chunkSizeWarningLimit: 4000,
  },
};
