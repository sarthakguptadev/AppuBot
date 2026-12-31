// The README's pictures (assets/readme), each for GitHub's light and its dark page, drawn from the app itself so they
// never show an old look: run it again when the bots' faces, the app icon or the chat change.
//
//   header   the crew as chat-core draws bots today, over the app icon and the name (on nothing: it sits on the page)
//   app      the real renderer in mock mode (bench/shots.mjs), the launch team's room in its window; `app-phone` is the
//            same room cut to what a phone's width can read
//   ask      a finished report and the approval the bot waits on
//
//   CHROME_PATH=<chrome> node scripts/readme-art.mjs [--no-build] [--only header,app,…] [--out <dir>]
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Cdp, launchChrome, sleep } from '../apps/desktop/bench/lib/cdp.mjs';
import { serveDir } from '../apps/desktop/bench/lib/serve.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DESKTOP = join(ROOT, 'apps/desktop');
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const out = resolve(opt('--out') ?? join(ROOT, 'assets/readme'));
const only = opt('--only')?.split(',');
const wants = (name) => !only || only.includes(name);
const THEMES = ['light', 'dark'];

/* ---------- the app's screens ---------- */
// the chat in the app's own bundled type (it is the system's on a Mac, which other machines don't have); no promo card,
// and the mock's agent update put off before its notice comes
const TIDY = `localStorage.setItem('appubot.agentUpdateSnoozed', JSON.stringify({ 'claude-code': { version: '2.1.30', until: Date.now() + 1e9 } }));
  const s = document.createElement('style'); s.textContent = ':root { --font-chat: "Geist Variable", sans-serif !important; } ::-webkit-scrollbar { display: none !important; }'; document.head.appendChild(s);
  document.querySelector('[aria-label="Hide for a day"]')?.click();
  await new Promise((r) => setTimeout(r, 3500));`;
// [name, the mock's query, window size]
const SCREENS = [
  ['app', 'groups=film&approval=0', '1180x790'],
  ['app-phone', 'groups=film&approval=0', '960x800'],
  ['ask', 'thread=report', '1000x700'],
];
const dir = mkdtempSync(join(tmpdir(), 'readme-art-'));
let built = args.includes('--no-build');
for (const [name, query, size] of SCREENS.filter(([n]) => wants(n))) {
  execFileSync(process.execPath, ['bench/shots.mjs', dir, ...THEMES.map((t) => `${name}-${t}=theme=${t}&${query}|${TIDY}`), '--size', size, '--wait', '2000', ...(built ? ['--no-build'] : [])], { cwd: DESKTOP, stdio: 'inherit' });
  built = true;
}

/* ---------- the crew ---------- */
// [shape, colour, what it wears, px across, left, bottom, looking (degrees right, up)]
const CREW = {
  back: [
    ['bell', '#FFA826', '', 156, 114, 104, [14, 4]],
    ['bunny', '#8E8E93', '', 172, 284, 108, [10, 2]],
    ['robot', '#FF4A5A', '', 168, 452, 120, [8, -2]],
    ['mushroom', '#9A68FF', '', 168, 662, 120, [-8, -2]],
    ['star', '#2E8EFF', '', 172, 826, 108, [-10, 2]],
    ['cat', '#A0764F', '', 156, 1010, 104, [-14, 4]],
  ],
  front: [
    ['drop', '#6366F1', '', 176, 14, 8, [20, 0]],
    ['squircle', '#2E8EFF', 'glasses', 184, 188, 4, [4, 0]],
    ['hex', '#1FBFAE', 'cap', 192, 364, 0, [12, 2]],
    ['circle', '#F28327', '', 216, 532, -4, [0, 0]],
    ['cloud', '#FF4FA8', 'beret', 192, 726, 0, [-12, 2]],
    ['heart', '#16C47A', 'headphones', 184, 908, 4, [-14, 0]],
    ['sprout', '#FFA826', '', 176, 1090, 8, [-20, 0]],
  ],
};
function crew() {
  const code = `import { botAvatarLook, botAvatarSvg } from './packages/chat-core/src/botAvatar.ts';
import { BOT_FACE_REST, botBoxPath, botFace, botFaceGeo } from './packages/chat-core/src/botRig.ts';
const eyes = (look, yaw, pitch) => botFace(botFaceGeo(look), { ...BOT_FACE_REST, yaw, pitch }).eyes.map((e) => '<path d="' + botBoxPath(e) + '" fill="' + look.eye + '"/>');
console.log(JSON.stringify(${JSON.stringify([...CREW.back, ...CREW.front])}.map(([shape, color, wears, , , , [yaw, pitch]]) => {
  const turned = eyes(botAvatarLook(shape, color, wears || null), yaw, pitch);
  return botAvatarSvg(shape, color, 640, { accessory: wears || null, bare: true }).replace(/<rect [^>]*\\/>/g, () => turned.shift() ?? '');
})));`;
  return JSON.parse(execFileSync('npx', ['tsx', '-e', code], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 }));
}

/* ---------- the pages ---------- */
const require = createRequire(join(DESKTOP, 'package.json'));
cpSync(join(dirname(require.resolve('@fontsource-variable/geist/package.json')), 'files/geist-latin-wght-normal.woff2'), join(dir, 'geist.woff2'));
for (const f of ['theme.css', 'ribbon.svg']) cpSync(join(DESKTOP, 'scripts/whats-new-headers', f), join(dir, f));
cpSync(join(DESKTOP, 'resources/icon.svg'), join(dir, 'icon.svg'));

const HEAD = `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: Geist; src: url(geist.woff2) format('woff2'); font-weight: 100 900; }
html, body { margin: 0; overflow: hidden; font-family: Geist, sans-serif; -webkit-font-smoothing: antialiased; }
</style>`;

function header(theme) {
  const drawn = crew();
  const bots = [...CREW.back, ...CREW.front].map(([, , , w, x, y], i) => `<img src="data:image/svg+xml;base64,${Buffer.from(drawn[i]).toString('base64')}" style="left:${x}px;bottom:${y + 178}px;width:${w}px">`).join('');
  return `${HEAD}<style>
  body { width: 1280px; height: 466px; position: relative; color: ${theme === 'dark' ? '#f0f6fc' : '#101214'}; }
  body > img { position: absolute; }
  h1 { position: absolute; inset: auto 0 0; height: 160px; margin: 0; display: flex; align-items: center; justify-content: center; gap: 26px; font-size: 136px; font-weight: 600; letter-spacing: -.055em; line-height: 1; }
  h1 i { width: 124px; height: 124px; background: url(icon.svg) center / 124.3% no-repeat; }
</style>${bots}<h1><i></i>AppuBot</h1>`;
}

/** a screen in its window on the landing hero's ground; `at`: [width of the window, its left, its top], a crop of the screen */
const DOTS = '<b style="background:#ff5f57"></b><b style="background:#febc2e"></b><b style="background:#28c840"></b>';
function windowed(name, theme, { w, h, screen: [sw, sh], left, top, scale = 1, dots = true }) {
  return `<html class="${theme}">${HEAD}<link rel="stylesheet" href="theme.css"><style>
  html, body { width: ${w}px; height: ${h}px; }
  .win { position: absolute; left: ${left}px; top: ${top}px; width: ${sw * scale}px; height: ${sh * scale}px; border-radius: ${16 * scale}px; overflow: hidden; box-shadow: 0 0 0 1px ${theme === 'dark' ? 'rgba(255,255,255,.12)' : 'rgba(30,12,20,.1)'}, 0 30px 80px ${theme === 'dark' ? 'rgba(0,0,0,.55)' : 'rgba(110,40,70,.26)'}; }
  .win img { display: block; width: 100%; height: 100%; }
  .win p { position: absolute; left: 20px; top: 20px; margin: 0; display: flex; gap: 8px; zoom: ${scale}; }
  .win b { width: 12px; height: 12px; border-radius: 50%; }
</style><div class="win"><img src="${name}-${theme}.png">${dots ? `<p>${DOTS}</p>` : ''}</div>`;
}
const PICTURES = {
  header: { size: [1280, 466], page: header, clear: true },
  app: { size: [1280, 880], page: (t) => windowed('app', t, { w: 1280, h: 880, screen: [1180, 790], left: 50, top: 45 }) },
  'app-phone': { size: [640, 800], page: (t) => windowed('app-phone', t, { w: 640, h: 800, screen: [960, 800], left: -362, top: 40, dots: false }) },
  ask: { size: [1280, 900], page: (t) => windowed('ask', t, { w: 1280, h: 900, screen: [1000, 700], left: -660, top: -466, scale: 1.9, dots: false }) },
};

mkdirSync(out, { recursive: true });
const port = 5700 + Math.floor(Math.random() * 200);
const server = await serveDir(dir, port);
const chrome = await launchChrome({ width: 1280, height: 900 });
const browser = await Cdp.attach((await (await fetch(`http://127.0.0.1:${chrome.port}/json/version`)).json()).webSocketDebuggerUrl);
const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
const tab = await Cdp.attach((await (await fetch(`http://127.0.0.1:${chrome.port}/json/list`)).json()).find((t) => t.id === targetId).webSocketDebuggerUrl);
await tab.send('Page.enable');
await tab.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
for (const [name, { size: [w, h], page, clear }] of Object.entries(PICTURES)) {
  if (!wants(name)) continue;
  for (const theme of THEMES) {
    writeFileSync(join(dir, 'page.html'), page(theme));
    await tab.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: false });
    await tab.send('Page.navigate', { url: `http://127.0.0.1:${port}/page.html` });
    await sleep(900);
    await tab.eval('Promise.all([document.fonts.ready, ...[...document.images].map((i) => i.decode())]).then(() => true)');
    const shot = await tab.send('Page.captureScreenshot', { format: 'webp', quality: clear ? 92 : 88 });
    const file = join(out, `${name}-${theme}.webp`);
    writeFileSync(file, Buffer.from(shot.data, 'base64'));
    console.log(`${name}-${theme}.webp  ${(readFileSync(file).length / 1024).toFixed(0)} KB`);
  }
}
tab.close(); browser.close(); await chrome.stop(); server.close(); rmSync(dir, { recursive: true, force: true });
process.exit(0);
