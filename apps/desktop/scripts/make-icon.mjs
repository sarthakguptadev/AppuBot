#!/usr/bin/env node
/**
 * The app icon, "Appu": the whole tile is the bot's body, drawn as the bots' avatars are (chat-core botAvatar.ts): one
 * orange from the top to 42% of the way down, then on to a deeper foot, with no light on it, and two tall white pill
 * eyes (the system's glass on macOS 26+). On the Mac it is an Icon Composer bundle
 * (`resources/AppuBot.icon`: the body is a picture layer over a fill of its own tones, one picture for Default and a
 * near-black one for Dark; the eyes are a layer of their own), which macOS 26+ draws in every appearance: Default, Dark, and
 * Clear and Tinted (light/dark), where the body's picture is hidden and the eyes stay on the system's own tile. The
 * flat `resources/icon.svg` (the installers' art) is the same drawing. Run it again after changing the
 * drawing: `node scripts/make-icon.mjs` (`--preview <dir>` renders each appearance with ictool). Needs Xcode 26+
 * (Icon Composer). The menu bar glyph (src/main/electron/trayGlyph.ts) shares this geometry: change them together.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

// /usr/bin/ictool is only actool's shim; the renderer is Icon Composer's own
const ICTOOL = ['/Applications/Xcode.app/Contents/Applications/Icon Composer.app/Contents/Executables/ictool'].find(existsSync) ?? 'ictool';
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', 'resources');
const S = 1024;
const f = (n) => Math.round(n * 10) / 10;
// ictool writes Display P3 PNGs; Windows, Linux and the web may ignore the profile, so the PNGs we ship are sRGB
const SRGB = '/System/Library/ColorSync/Profiles/sRGB Profile.icc';
const toSrgb = (file) => execFileSync('sips', ['--matchTo', SRGB, file, '--out', file], { stdio: 'ignore' });
/** one appearance of the bundle, drawn by Icon Composer's renderer at `size` px, edge to edge, in sRGB */
const exportRendition = (bundle, rendition, size, file, scale = 1) => {
  execFileSync(ICTOOL, [bundle, '--export-image', '--output-file', file, '--platform', 'macOS', '--rendition', rendition, '--width', String(size), '--height', String(size), '--scale', String(scale), ...(rendition.startsWith('Tinted') ? ['--tint-color', '0.08', '--tint-strength', '0.8'] : [])], { stdio: 'inherit' });
  toSrgb(file);
};

// Geometry in tile units: 1024 = the tile edge to edge (Icon Composer's canvas; the flat SVG puts it on macOS's 824px
// grid). The eyes are the avatars' (chat-core BOT_FACE: tall pills, close together), sized for a body the tile's width.
const EYE = { w: 108, h: 248, dx: 118, cy: 503 };
const WHITE = '#FFFFFF';
// the body's tones (chat-core botTones of the palette's orange, #F28327): the colour, held from the top to 42% of the way
// down, and the foot
const BODY = ['#F28327', '#ED5507'];
// Dark: a near-black body, as the system's own icons turn in dark mode, under the same white eyes
const BODY_DARK = ['#1F1F21', '#121213'];
const MID = 0.42;

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const svg = (body, defs = '', box = `0 0 ${S} ${S}`) => `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="${box}">${defs ? `<defs>${defs}</defs>` : ''}${body}</svg>\n`;
const eyesEl = (ink) => [-1, 1].map((side) => `<rect x="${f(S / 2 + side * EYE.dx - EYE.w / 2)}" y="${f(EYE.cy - EYE.h / 2)}" width="${EYE.w}" height="${EYE.h}" rx="${EYE.w / 2}" fill="${ink}"/>`).join('');
const srgb = (h) => `srgb:${hex(h).map((v) => v.toFixed(5)).join(',')},1.00000`;

/** macOS's tile as a superellipse (n = 5) `half` px from its middle to its edge, centred on the 1024 grid */
function tilePath(half) {
  const sp = (c) => Math.sign(c) * Math.abs(c) ** (2 / 5);
  const pts = [];
  for (let i = 0; i < 360; i++) {
    const t = (i / 360) * 2 * Math.PI;
    pts.push(`${i ? 'L' : 'M'}${f(512 + half * sp(Math.cos(t)))} ${f(512 + half * sp(Math.sin(t)))}`);
  }
  return `${pts.join('')}Z`;
}

/* ---------- the body as a picture ---------- */
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
/** An 8-bit PNG from `size`×`size` pixels: RGB (3 bytes each) or, with 4 `channels`, RGBA. */
function png(size, px, channels = 3) {
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'latin1');
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, channels === 4 ? 6 : 2, 0, 0, 0], 8);
  const row = size * channels;
  const raw = Buffer.alloc(size * (row + 1));
  for (let y = 0; y < size; y++) px.copy(raw, y * (row + 1) + 1, y * row, (y + 1) * row);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
/** The body's colour at `y` (0 the top, 1 the foot), as three channels from 0 to 1. */
function toneAt([top, foot], y) {
  const t = Math.max(0, (y - MID) / (1 - MID));
  return top.map((v, c) => v + (foot[c] - v) * t);
}
/** The body filling the canvas, in `tones`. */
function bodyPicture(tones) {
  const ends = tones.map(hex);
  const rgb = Buffer.alloc(S * S * 3);
  const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  for (let py = 0; py < S; py++) {
    const tone = toneAt(ends, (py + 0.5) / S);
    for (let px = 0; px < S; px++) for (let c = 0; c < 3; c++) {
      const v = tone[c];
      const dither = (bayer[(py & 3) * 4 + (px & 3)] + 0.5) / 16 - 0.5;
      rgb[(py * S + px) * 3 + c] = Math.max(0, Math.min(255, Math.round(v * 255 + dither)));
    }
  }
  return png(S, rgb);
}
/**
 * How far in from the left macOS's own tile starts at height `y` of the 1024 grid: a rounded square whose corners (266 px)
 * ease into its sides. The pictures wear it, as the Dock's other icons do; the flat SVG keeps its superellipse.
 */
const tileEdge = (() => {
  const curves = [
    [[1.52867, 0], [1.08849, 0], [0.86841, 0], [0.63149, 0.07491]],
    [[0.63149, 0.07491], [0.37282, 0.16906], [0.16906, 0.37282], [0.07491, 0.63149]],
    [[0.07491, 0.63149], [0, 0.86841], [0, 1.08849], [0, 1.52867]],
  ];
  const pts = curves.flatMap((c) => Array.from({ length: 400 }, (_, i) => {
    const t = i / 400;
    const w = [(1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t * t, t ** 3];
    return [0, 1].map((k) => 266 * c.reduce((sum, p, j) => sum + w[j] * p[k], 0));
  }));
  const rows = Array.from({ length: S * 4 }, (_, i) => pts.find(([, y]) => y >= i / 4)?.[0] ?? 0);
  return (y) => rows[Math.floor(Math.max(0, y) * 4)];
})();
/** The icon at `size` px on transparent: the tile to the canvas's edges (the whole square with `bleed`), and the eyes. */
function iconPicture(tones, size, { bleed = false } = {}) {
  const ends = tones.map(hex);
  const inTile = (x, y) => bleed || Math.min(x, S - x) >= tileEdge(Math.min(y, S - y));
  const inEye = (x, y) => Math.hypot(Math.abs(x - S / 2) - EYE.dx, Math.max(0, Math.abs(y - EYE.cy) - (EYE.h - EYE.w) / 2)) <= EYE.w / 2;
  const u = S / size;
  const n = 8;
  // how much of a pixel a shape covers: its corners tell a whole pixel from one on the shape's edge
  const cover = (inside, x, y) => {
    const corners = inside(x, y) + inside(x + u, y) + inside(x, y + u) + inside(x + u, y + u);
    if (corners === 0 || corners === 4) return corners / 4;
    let hits = 0;
    for (let i = 0; i < n * n; i++) hits += inside(x + ((i % n) + 0.5) * (u / n), y + (Math.floor(i / n) + 0.5) * (u / n));
    return hits / (n * n);
  };
  const px = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    const tone = toneAt(ends, (y + 0.5) / size);
    for (let x = 0; x < size; x++) {
      const eye = cover(inEye, x * u, y * u);
      px.set([...tone.map((v) => Math.round((v + (1 - v) * eye) * 255)), Math.round(cover(inTile, x * u, y * u) * 255)], (y * size + x) * 4);
    }
  }
  return png(size, px, 4);
}

/* ---------- Icon Composer bundle ---------- */
const bundle = join(root, 'AppuBot.icon');
rmSync(bundle, { recursive: true, force: true });
mkdirSync(join(bundle, 'Assets'), { recursive: true });
writeFileSync(join(bundle, 'Assets', 'body.png'), bodyPicture(BODY));
writeFileSync(join(bundle, 'Assets', 'body-dark.png'), bodyPicture(BODY_DARK));
writeFileSync(join(bundle, 'Assets', 'eyes.svg'), svg(eyesEl(WHITE)));
const fillOf = ([top, foot]) => ({ 'linear-gradient': [srgb(top), srgb(foot)], orientation: { start: { x: 0.5, y: 0 }, stop: { x: 0.5, y: 1 } } });
const flat = { shadow: { kind: 'none', opacity: 0 }, translucency: { enabled: false, value: 0.5 }, specular: false };
// the eyes are the system's glass, lit along their edges and lifted off the body by a soft shadow
const EYES = { name: 'Eyes', layers: [{ name: 'eyes', 'image-name': 'eyes.svg', glass: true }], shadow: { kind: 'neutral', opacity: 0.5 }, translucency: { enabled: true, value: 0.1 }, specular: true };
const icon = {
  // under the body's picture, its own tones; Clear and Tinted take the fill away and draw the system's tile
  'fill-specializations': [
    { value: fillOf(BODY) },
    { appearance: 'dark', value: fillOf(BODY_DARK) },
  ],
  // front to back: the eyes; the body, one picture per appearance, out of the way where the Mac tints the icon itself
  groups: [
    EYES,
    {
      name: 'Body',
      layers: [
        { name: 'body', 'image-name': 'body.png', glass: false, 'hidden-specializations': [{ appearance: 'dark', value: true }, { appearance: 'tinted', value: true }] },
        { name: 'body-dark', 'image-name': 'body-dark.png', glass: false, 'hidden-specializations': [{ value: true }, { appearance: 'dark', value: false }, { appearance: 'tinted', value: true }] },
      ],
      ...flat,
    },
  ],
  'supported-platforms': { squares: ['macOS'] },
};
writeFileSync(join(bundle, 'icon.json'), `${JSON.stringify(icon, null, 2)}\n`);

/* ---------- flat SVG (the installers' art): the same drawing on the 824px macOS tile ---------- */
const k = 824 / S;
const stop = (at, color) => `<stop offset="${at}" stop-color="${color}"/>`;
writeFileSync(join(root, 'icon.svg'), svg(
  `<use href="#edge" transform="translate(100 100) scale(${k})" fill="url(#tile)"/>`
  + `<g transform="translate(100 100) scale(${k})">${eyesEl(WHITE)}</g>`,
  `<linearGradient id="tile" x1="0" y1="0" x2="0" y2="1">${stop(MID, BODY[0])}${stop(1, BODY[1])}</linearGradient><path id="edge" d="${tilePath(512)}"/>`,
));

/* ---------- the pictures, drawn here: the system's renderer would light the tile's edge ---------- */
// icon.png: Default at full size, edge to edge (Windows/Linux window icon, the fallback icns)
writeFileSync(join(root, 'icon.png'), iconPicture(BODY, 1024));
// the app's own copy (About, onboarding, the connection screen) and the README's: small, at 2x for a 128px mark
const assets = join(root, '..', 'src', 'renderer', 'src', 'assets');
writeFileSync(join(assets, 'app-icon.png'), iconPicture(BODY, 256));
writeFileSync(join(root, '..', '..', '..', 'assets', 'icon.png'), iconPicture(BODY, 256));
// the web app on a phone's home screen: the phone rounds the corners itself
writeFileSync(join(assets, 'touch-icon.png'), iconPicture(BODY, 180, { bleed: true }));

/* ---------- the rest needs a Mac. Previews: every appearance, through Icon Composer's renderer ---------- */
const at = process.argv.indexOf('--preview');
if (at > 0) {
  const out = process.argv[at + 1];
  mkdirSync(out, { recursive: true });
  for (const r of ['Default', 'Dark', 'ClearLight', 'ClearDark', 'TintedLight', 'TintedDark']) {
    for (const size of [1024, 128, 32, 16]) exportRendition(bundle, r, size, join(out, `${r}-${size}.png`));
  }
}
// The Mac app's icon, compiled as electron-builder would (its macosIconComposer), so packaging needs no actool: the
// asset catalog (Assets.car, app icon "Icon"). actool needs Xcode 26+ on macOS 26+.
const compiled = join(root, 'compiled-icon');
const work = join(tmpdir(), `appubot-icon-${process.pid}`);
rmSync(work, { recursive: true, force: true });
mkdirSync(join(work, 'out'), { recursive: true });
cpSync(bundle, join(work, 'Icon.icon'), { recursive: true });
execFileSync('xcrun', [
  'actool', join(work, 'Icon.icon'), '--compile', join(work, 'out'), '--output-format', 'human-readable-text', '--notices', '--warnings',
  '--output-partial-info-plist', join(work, 'out', 'info.plist'), '--app-icon', 'Icon', '--include-all-app-icons',
  '--accent-color', 'AccentColor', '--enable-on-demand-resources', 'NO', '--development-region', 'en', '--target-device', 'mac',
  '--minimum-deployment-target', '26.0', '--platform', 'macosx',
], { stdio: 'ignore' });
mkdirSync(compiled, { recursive: true });
cpSync(join(work, 'out', 'Assets.car'), join(compiled, 'Assets.car'));
// dock-icon.png and dock-icon-dark.png: the Dock pictures the app draws itself (electron/appIcon.ts: a dev run's, and the
// dark one on macOS before 26), Default and Dark on macOS's icon grid (the 824px tile centred in 1024px
// with a transparent margin and the Dock's shadow, like every app in the Dock; icon.png fills the whole canvas).
execFileSync('swift', [join(here, 'pad-icon.swift'), join(root, 'icon.png'), join(root, 'dock-icon.png'), '--shadow'], { stdio: 'inherit' });
const darkFull = join(work, 'dark.png');
writeFileSync(darkFull, iconPicture(BODY_DARK, 1024));
execFileSync('swift', [join(here, 'pad-icon.swift'), darkFull, join(root, 'dock-icon-dark.png'), '--shadow'], { stdio: 'inherit' });
// Icon.icns, what older macOS shows: the same picture as the Dock's, at each size
const iconset = join(work, 'Icon.iconset');
mkdirSync(iconset);
for (const size of [16, 32, 128, 256, 512]) for (const scale of [1, 2]) {
  execFileSync('sips', ['-z', String(size * scale), String(size * scale), join(root, 'dock-icon.png'), '--out', join(iconset, `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`)], { stdio: 'ignore' });
}
execFileSync('iconutil', ['-c', 'icns', iconset, '-o', join(compiled, 'Icon.icns')]);
rmSync(work, { recursive: true, force: true });
console.log('wrote', bundle, 'icon.svg, icon.png, dock-icon.png, dock-icon-dark.png, the app\'s and README\'s copies and compiled-icon/');
