/**
 * A release's header picture for the update dialog (What's new), in AppuBot's dither: a scene drawn as an HTML page in
 * shades of grey, shot in headless Chrome, then dithered with the 8×8 Bayer matrix on 2px dots (the app's own, as in
 * the chat's dither field) into four inks: the ground, a dim ink, orange #FF7A1F and a bright ink. The same dots are
 * written twice, with a dark palette and a light one, as 2-bit PNGs the app bundles (works offline):
 *   src/renderer/src/features/whatsNew/headers/<version>.dark.png and <version>.light.png
 *
 *   CHROME_PATH=<chrome> node scripts/whats-new-header.mjs <version> [--scene <file.html>] [--preview <dir>]
 *
 * The scene defaults to scripts/whats-new-headers/<version>.html: a 496×232 page (the dialog's header at 1x) whose
 * black is the ground, #555 the dim ink, #aaa orange and white the bright ink; greys between them mix the two inks
 * nearest. No words in the scene: the dialog draws the version, the headline and a stats card in code, so they stay
 * sharp. `--preview` also writes both at 4x for checking by eye.
 */
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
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

/** the header's size in CSS px (the dialog's width less its inset), and its dots */
export const W = 496;
export const H = 232;
const DOT = 2;
const SCALE = 2;

/** inks, darkest tone first: ground, dim, orange, bright (headerArt.ts HEADER_PALETTES, which the stand-in uses) */
const PALETTES = {
  dark: ['#15110e', '#3a2a20', '#ff7a1f', '#ffe7d3'],
  light: ['#fbf3eb', '#f1d9c4', '#ff7a1f', '#2a1a10'],
};

const BAYER8 = (() => {
  let m = [[0]];
  for (let size = 1; size < 8; size *= 2) {
    const next = Array.from({ length: size * 2 }, () => new Array(size * 2).fill(0));
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const v = 4 * m[y][x];
      next[y][x] = v; next[y][x + size] = v + 2; next[y + size][x] = v + 3; next[y + size][x + size] = v + 1;
    }
    m = next;
  }
  return m.flat();
})();

/** a tone 0..1 at dot (col, row) as an ink 0..3: between the two inks nearest, by the matrix */
function ink(tone, col, row) {
  const t = Math.min(1, Math.max(0, tone)) * 3;
  const low = Math.min(2, Math.floor(t));
  return low + ((t - low) > (BAYER8[((row & 7) << 3) | (col & 7)] + 0.5) / 64 ? 1 : 0);
}

/** the scene's tone per dot, read in headless Chrome: the average grey of each dot's square */
async function tones() {
  const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'header-'));
  copyFileSync(scene, join(dir, 'scene.html'));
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
    await sleep(600);
    await tab.eval('document.fonts.ready.then(() => true)');
    const shot = (await tab.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: W, height: H, scale: 1 } })).data;
    const cols = W / DOT;
    const rows = H / DOT;
    const values = await tab.eval(`(async () => {
      const img = new Image(); img.src = 'data:image/png;base64,${shot}'; await img.decode();
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data;
      const s = c.width / ${cols}; const out = [];
      for (let r = 0; r < ${rows}; r++) for (let q = 0; q < ${cols}; q++) {
        let sum = 0;
        for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) { const i = ((r * s + y) * c.width + q * s + x) * 4; sum += (d[i] + d[i + 1] + d[i + 2]) / 765; }
        out.push(Math.round((sum / (s * s)) * 1000) / 1000);
      }
      return out;
    })()`);
    tab.close(); browser.close();
    return { cols, rows, values };
  } finally {
    chrome.stop(); server.close(); rmSync(dir, { recursive: true, force: true });
  }
}

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** a 2-bit palette PNG of the dots, each `px` pixels square */
function png(dots, cols, rows, palette, px) {
  const w = cols * px;
  const h = rows * px;
  const stride = Math.ceil(w / 4);
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    const line = (stride + 1) * y;
    for (let x = 0; x < w; x++) {
      const v = dots[Math.floor(y / px) * cols + Math.floor(x / px)];
      raw[line + 1 + (x >> 2)] |= v << (6 - 2 * (x & 3));
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 2; ihdr[9] = 3;
  const plte = Buffer.from(palette.flatMap((hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('PLTE', plte), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const { cols, rows, values } = await tones();
const dots = values.map((v, i) => ink(v, i % cols, Math.floor(i / cols)));
mkdirSync(outDir, { recursive: true });
for (const [mode, palette] of Object.entries(PALETTES)) {
  const file = join(outDir, `${version}.${mode}.png`);
  const data = png(dots, cols, rows, palette, DOT * SCALE);
  writeFileSync(file, data);
  console.log(`wrote ${basename(file)} (${(data.length / 1024).toFixed(1)} KB)`);
  if (preview) { mkdirSync(preview, { recursive: true }); writeFileSync(join(preview, `${version}.${mode}@4x.png`), png(dots, cols, rows, palette, DOT * 4)); }
}
