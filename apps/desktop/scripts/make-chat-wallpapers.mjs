/**
 * The chat's wallpapers (Settings › Appearance › Chat background): landscapes painted in code
 * (scripts/chat-wallpapers/scenes.js, a 2D canvas each, in a dark and a light version) and kept smooth as WebPs the app
 * bundles, with the few colours each is dithered into (k-means over its pixels). The app dithers them itself, on the
 * chat pane's own grid of dots, so every dot is whole device pixels at any size and scale (chat-core chatBackground.ts).
 *   CHROME_PATH=<chrome> node scripts/make-chat-wallpapers.mjs
 * Writes src/renderer/src/features/chat/wallpapers/<scene>.<dark|light>.webp, and the inks to chat-core's
 * chatBackgroundInks.ts.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Cdp, launchChrome, sleep } from '../bench/lib/cdp.mjs';
import { serveDir } from '../bench/lib/serve.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..', 'src/renderer/src/features/chat/wallpapers');
/** the source's size: enough for a 2560-wide pane at two CSS px a dot, and smooth enough to scale past it */
const W = 1600;
const H = 1000;
/** how many colours a scene is dithered into */
const COLOURS = 7;
const QUALITY = 0.86;

mkdirSync(outDir, { recursive: true });
const port = 5400 + Math.floor(Math.random() * 400);
const server = await serveDir(join(here, 'chat-wallpapers'), port);
const chrome = await launchChrome({ width: 800, height: 600 });
try {
  const browser = await Cdp.attach((await (await fetch(`http://127.0.0.1:${chrome.port}/json/version`)).json()).webSocketDebuggerUrl);
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
  const tab = await Cdp.attach((await (await fetch(`http://127.0.0.1:${chrome.port}/json/list`)).json()).find((t) => t.id === targetId).webSocketDebuggerUrl);
  await tab.send('Page.enable');
  await tab.send('Runtime.enable');
  await tab.send('Page.navigate', { url: `http://127.0.0.1:${port}/page.html` });
  for (let i = 0; i < 50 && !(await tab.eval('window.ready === true')); i++) await sleep(200);
  const scenes = await tab.eval('window.scenes');
  const inks = {};
  for (const id of scenes) {
    inks[id] = {};
    for (const scheme of ['dark', 'light']) {
      const { webp, palette } = await tab.eval(`window.render(${JSON.stringify(id)}, ${scheme === 'dark'}, ${W}, ${H}, ${COLOURS}, ${QUALITY})`);
      const bytes = Buffer.from(webp.slice(webp.indexOf(',') + 1), 'base64');
      writeFileSync(join(outDir, `${id}.${scheme}.webp`), bytes);
      inks[id][scheme] = palette;
      console.log(`${id}.${scheme}.webp ${(bytes.length / 1024).toFixed(0)} KB ${palette.join(' ')}`);
    }
  }
  tab.close();
  browser.close();
  const body = Object.entries(inks).map(([id, v]) => `  ${id}: {\n    dark: ${JSON.stringify(v.dark).replace(/"/g, "'").replace(/,/g, ', ')},\n    light: ${JSON.stringify(v.light).replace(/"/g, "'").replace(/,/g, ', ')},\n  },`).join('\n');
  writeFileSync(join(here, '../../../packages/chat-core/src/chatBackgroundInks.ts'), `// Written by apps/desktop/scripts/make-chat-wallpapers.mjs: the colours each wallpaper is dithered into, darkest first.\nexport const WALLPAPER_INKS = {\n${body}\n} as const;\n`);
} finally {
  await chrome.stop();
  server.close();
}
