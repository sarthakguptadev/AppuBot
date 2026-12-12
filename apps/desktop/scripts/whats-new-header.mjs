/**
 * A release's header picture for the update dialog (What's new), on the appu.bot landing hero's ground: a scene drawn
 * as an HTML page over whats-new-headers/theme.css (the hero's grainy purple, pink, orange and amber glow, its ribbon of
 * light, and frosted-glass tokens for the UI on top), shot in headless Chrome at 2x once in each scheme and saved as
 * WebP pictures the app bundles (works offline):
 *   src/renderer/src/features/whatsNew/headers/<version>.dark.webp and <version>.light.webp
 *
 *   CHROME_PATH=<chrome> node scripts/whats-new-header.mjs <version> [--scene <file.html>] [--preview <dir>]
 *
 * The scene defaults to scripts/whats-new-headers/<version>.html: a 496×232 page (the dialog's header at 1x) that
 * links theme.css and draws the release's lead feature with its classes; the script sets `dark` or `light` on <html>
 * before each shot. No words in the scene: the dialog draws the version and the headline in code. Each picture must fit
 * chat-core's HEADER_MAX_BYTES; the quality steps down from 86 until it does. `--preview` also writes both as PNG.
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Cdp, launchChrome, sleep } from '../bench/lib/cdp.mjs';
import { serveDir } from '../bench/lib/serve.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const version = args.find((a, i) => !a.startsWith('--') && !['--scene', '--preview'].includes(args[i - 1]));
if (!version || !/^\d{4}\.\d+\.\d+$/.test(version)) throw new Error('usage: node scripts/whats-new-header.mjs <version> [--scene <file.html>] [--preview <dir>]');
const scene = resolve(opt('--scene') ?? join(here, 'whats-new-headers', `${version}.html`));
if (!existsSync(scene)) throw new Error(`no scene at ${scene}`);
const preview = opt('--preview');
const outDir = join(here, '..', 'src/renderer/src/features/whatsNew/headers');
const theme = join(here, 'whats-new-headers');

/** the header's size in CSS px (chat-core HEADER_W × HEADER_H), its scale, and the most a picture may weigh (HEADER_MAX_BYTES) */
const W = 496;
const H = 232;
const SCALE = 2;
const MAX_BYTES = 64 * 1024;

const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'header-'));
copyFileSync(scene, join(dir, 'scene.html'));
for (const f of ['theme.css', 'ribbon.svg']) copyFileSync(join(theme, f), join(dir, f));
const port = 5400 + Math.floor(Math.random() * 400);
const server = await serveDir(dir, port);
const chrome = await launchChrome({ width: W, height: H });
try {
  const browser = await Cdp.attach((await (await fetch(`http://127.0.0.1:${chrome.port}/json/version`)).json()).webSocketDebuggerUrl);
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
  const tab = await Cdp.attach((await (await fetch(`http://127.0.0.1:${chrome.port}/json/list`)).json()).find((t) => t.id === targetId).webSocketDebuggerUrl);
  await tab.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: SCALE, mobile: false });
  await tab.send('Page.enable');
  await tab.send('Page.navigate', { url: `http://127.0.0.1:${port}/scene.html` });
  await sleep(800);
  await tab.eval('document.fonts.ready.then(() => true)');
  mkdirSync(outDir, { recursive: true });
  for (const mode of ['dark', 'light']) {
    await tab.eval(`document.documentElement.className = '${mode}'; true`);
    await sleep(300);
    const shot = (await tab.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: W, height: H, scale: 1 } })).data;
    let data;
    for (let q = 86; q >= 60; q -= 4) {
      const url = await tab.eval(`(async () => {
        const img = new Image(); img.src = 'data:image/png;base64,${shot}'; await img.decode();
        const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
        c.getContext('2d').drawImage(img, 0, 0);
        return c.toDataURL('image/webp', ${q / 100});
      })()`);
      data = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
      if (data.length <= MAX_BYTES) break;
    }
    if (data.length > MAX_BYTES) throw new Error(`${mode}: ${(data.length / 1024).toFixed(1)} KB even at the lowest quality; draw less fine detail`);
    const file = join(outDir, `${version}.${mode}.webp`);
    writeFileSync(file, data);
    console.log(`wrote ${basename(file)} (${(data.length / 1024).toFixed(1)} KB)`);
    if (preview) { mkdirSync(preview, { recursive: true }); writeFileSync(join(preview, `${version}.${mode}.png`), Buffer.from(shot, 'base64')); }
  }
  tab.close(); browser.close();
} finally {
  chrome.stop(); server.close(); rmSync(dir, { recursive: true, force: true });
}
