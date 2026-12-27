// The web build of the desktop window (appu.bot/app): the same renderer as electron.vite.config.ts's, served by the
// backend under /app (its files under /app/web/), with the preload bridge and this Mac's gateway replaced in the
// browser (src/renderer/src/web). `pnpm dev:web` serves it at http://localhost:5199/app with /app's account and API
// proxied to appu.bot (APPUBOT_WEB_BACKEND for another), its cookies kept on localhost.
import { defineConfig, type Plugin, type ProxyOptions } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pureProtocol } from './scripts/pureProtocol.mjs';
import { mockPages } from './scripts/mockPages.mjs';
import { webPreload } from './scripts/webPreload.mjs';
import { webRecover } from './scripts/webRecover.mjs';

const BACKEND = (process.env.APPUBOT_WEB_BACKEND ?? 'https://appu.bot').replace(/\/+$/, '');
const mock = process.env.VITE_APPUBOT_MOCK === '1';
/** the site beside the app: the Marketplace's lists and bot files (/directory, /skills), proxied in dev */
const SITE = (process.env.APPUBOT_WEB_SITE ?? 'https://appu.bot').replace(/\/+$/, '');
const toSite: ProxyOptions = { target: SITE, changeOrigin: true, secure: true };

/** the newest version in What's new: what this build tells a computer it pairs with */
function latestVersion(): string {
  const src = readFileSync(resolve('../../packages/chat-core/src/releases.ts'), 'utf8');
  return /version:\s*'([\d.]+)'/.exec(src)?.[1] ?? '0.0.0';
}

/** /app and the app's own paths load the page (web.html); everything else under /app goes to the backend */
const APP_PAGE = /^\/app\/?(\?.*)?$/;
const pageAtApp = (): Plugin => ({
  name: 'appubot-web-page',
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      if (req.url && APP_PAGE.test(req.url)) req.url = `/app/web.html${req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''}`;
      next();
    });
  },
});

/** the dev server talks to the backend as its own host: Origin rewritten, cookies kept on localhost (Path /app) */
const toBackend: ProxyOptions = {
  target: BACKEND,
  changeOrigin: true,
  ws: true,
  secure: true,
  cookieDomainRewrite: '',
  configure: (proxy) => {
    proxy.on('proxyReq', (req) => { if (req.getHeader('origin')) req.setHeader('origin', BACKEND); });
    proxy.on('proxyReqWs', (req) => { req.setHeader('origin', BACKEND); });
    proxy.on('proxyRes', (res) => {
      const set = res.headers['set-cookie'];
      if (set) res.headers['set-cookie'] = set.map((c) => c.replace(/;\s*Secure/gi, '').replace(/;\s*SameSite=None/gi, '; SameSite=Lax'));
      const loc = res.headers.location;
      if (typeof loc === 'string' && loc.startsWith(BACKEND)) res.headers.location = loc.slice(BACKEND.length) || '/';
    });
  },
};

export default defineConfig({
  root: resolve('src/renderer'),
  base: '/app/',
  plugins: [pageAtApp(), react(), tailwindcss(), pureProtocol(), mockPages(mock), webRecover(), webPreload(['src/renderer/src/main.tsx', 'src/renderer/src/web/webCore.ts'])],
  resolve: { alias: { '@': resolve('src/renderer/src') } },
  define: {
    'import.meta.env.VITE_APPUBOT_WEB': JSON.stringify('1'),
    'import.meta.env.VITE_APPUBOT_VERSION': JSON.stringify(process.env.APPUBOT_WEB_VERSION ?? latestVersion()),
  },
  server: {
    port: Number(process.env.APPUBOT_WEB_PORT ?? 5199),
    strictPort: true,
    proxy: mock ? { '/directory': toSite, '/bots': toSite, '/skills': toSite } : {
      '/directory': toSite,
      '/bots': toSite,
      '/skills': toSite,
      '/app/v1': toBackend,
      '/app/account': toBackend,
      '/app/billing': toBackend,
      '/app/favicon.svg': toBackend,
      '/app/fonts': toBackend,
      '/__/': toBackend,
    },
  },
  build: {
    outDir: resolve('out/web'),
    emptyOutDir: true,
    assetsDir: 'web/assets',
    sourcemap: false,
    minify: true,
    rollupOptions: { input: { web: resolve('src/renderer/web.html') } },
  },
});
