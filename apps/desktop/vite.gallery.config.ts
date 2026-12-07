/**
 * The avatar gallery (src/renderer/gallery.html) as one self-contained HTML file: `pnpm gallery` writes
 * release/avatar-gallery.html, to open in any browser.
 */
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { pureProtocol } from './scripts/pureProtocol.mjs';

const OUT = resolve('release/avatar-gallery');

/** Puts the built script, styles and fonts inside the page, so it is one file. */
const inline = (): Plugin => ({
  name: 'appubot-gallery-inline',
  apply: 'build',
  closeBundle() {
    let html = readFileSync(resolve(OUT, 'gallery.html'), 'utf8');
    html = html.replace(/<script type="module" crossorigin src="\/?([^"]+)"><\/script>/g, (_, f: string) => '<script type="module">' + readFileSync(resolve(OUT, f), 'utf8').replace(/<\/script/g, '<\\/script') + '</script>');
    html = html.replace(/<link rel="stylesheet" crossorigin href="\/?([^"]+)">/g, (_, f: string) => '<style>' + readFileSync(resolve(OUT, f), 'utf8') + '</style>');
    writeFileSync(resolve('release/avatar-gallery.html'), html);
    rmSync(OUT, { recursive: true, force: true });
  },
});

export default defineConfig({
  root: resolve('src/renderer'),
  base: './',
  plugins: [react(), tailwindcss(), pureProtocol(), inline()],
  resolve: { alias: { '@': resolve('src/renderer/src') } },
  build: {
    outDir: OUT, emptyOutDir: true, assetsInlineLimit: 100_000_000, cssCodeSplit: false,
    rollupOptions: { input: resolve('src/renderer/gallery.html'), output: { inlineDynamicImports: true } },
  },
});
