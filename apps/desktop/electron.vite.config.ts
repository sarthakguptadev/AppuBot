import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import { noticesPlugin } from './scripts/notices.mjs';
import { pureProtocol } from './scripts/pureProtocol.mjs';
import { mockPages } from './scripts/mockPages.mjs';
import { ownBackend } from './scripts/ownBackend.mjs';
import { startMark } from './scripts/startMark.mjs';

// Everything we ship is minified and has no source maps (a map carries the whole original source, and electron-builder.yml's
// `!**/*.map` didn't keep main's out of the installer): the app's own code isn't readable in it, like other production
// Electron apps.
// That also drops the license comments, so each build notes the packages it bundled and the renderer's, built last,
// writes THIRD_PARTY_NOTICES.txt (scripts/notices.mjs), which electron-builder.yml ships as a plain file.
// the memory search worker runs onnxruntime-web's wasm build (the renderer's voice detection runs the same file): main
// carries its own copy beside the worker, read from a real file (electron-builder.yml asarUnpack)
const ortWasm = (): Plugin => ({
  name: 'appubot-ort-wasm',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'ort-wasm-simd-threaded.wasm', source: readFileSync(resolve('node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm')) });
  },
});

// the agents' MCP bridge (packages/mcp-bridge/dist, which main starts for every agent) is built with main, `dev` too:
// one left from an older build offers only the tools it had then
const mcpBridge = (): Plugin => ({
  name: 'appubot-mcp-bridge',
  buildStart() {
    execFileSync(process.execPath, ['build.mjs'], { cwd: resolve('../../packages/mcp-bridge'), stdio: 'inherit' });
  },
});

// our own packages are TypeScript source, which Electron can't load as they are: bundled into main, never left for it to import
const ourPackages = Object.entries((JSON.parse(readFileSync(resolve('package.json'), 'utf8')) as { dependencies: Record<string, string> }).dependencies)
  .filter(([, version]) => version.startsWith('workspace:')).map(([name]) => name);

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin({ exclude: [...ourPackages, '@modelcontextprotocol/sdk'] }), noticesPlugin('main'), ortWasm(), mcpBridge()],
    resolve: { alias: { '@main': resolve('src/main') } },
    // voiceHost: the process that runs the speech models (core/services/voiceEngine.ts forks out/main/voiceHost.js);
    // memoryWorker: the thread that runs the memory search model (core/services/memoryEmbedder.ts)
    build: { rollupOptions: { input: { index: resolve('src/main/index.ts'), voiceHost: resolve('src/main/voiceHost.ts'), memoryWorker: resolve('src/main/memoryWorker.ts') } }, minify: true },
  },
  preload: {
    plugins: [externalizeDepsPlugin(), noticesPlugin('preload')],
    // supportChat: the support chat's page (main's electron/supportChat.ts)
    build: { rollupOptions: { input: { index: resolve('src/preload/index.ts'), supportChat: resolve('src/preload/supportChat.ts') } }, minify: true },
  },
  renderer: {
    plugins: [react(), tailwindcss(), pureProtocol(), startMark(), mockPages(process.env.VITE_APPUBOT_MOCK === '1'), ownBackend(process.env.APPUBOT_CLOUD_URL, process.env.APPUBOT_CONNECT_URL), noticesPlugin('renderer', { write: true })],
    resolve: { alias: { '@': resolve('src/renderer/src') } },
    build: { rollupOptions: { input: { index: resolve('src/renderer/index.html') } }, minify: true },
  },
});
