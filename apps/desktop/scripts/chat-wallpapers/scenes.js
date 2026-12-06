// Landscape scenes painted on a 2D canvas, smooth (no dither): each scene(ctx, W, H, dark).
export function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function noise1(seed) { const r = rng(seed); const p = Array.from({ length: 1025 }, () => r()); return (x) => { const xi = Math.floor(x); const i = ((xi % 1024) + 1024) % 1024; const f = x - xi; const u = f * f * (3 - 2 * f); return p[i] * (1 - u) + p[i + 1] * u; }; }
function fbm(n, x, oct = 6, gain = 0.5) { let a = 1, s = 0, f = 1, norm = 0; for (let i = 0; i < oct; i++) { s += a * n(x * f + i * 17.3); norm += a; a *= gain; f *= 2.07; } return s / norm; }
function ridgeFbm(n, x, oct = 6) { let a = 1, s = 0, f = 1, norm = 0; for (let i = 0; i < oct; i++) { s += a * (1 - Math.abs(2 * n(x * f + i * 31.7) - 1)); norm += a; a *= 0.5; f *= 2.1; } return s / norm; }
function lin(ctx, x0, y0, x1, y1, stops) { const g = ctx.createLinearGradient(x0, y0, x1, y1); for (const [o, c] of stops) g.addColorStop(o, c); return g; }
function rad(ctx, x, y, r, stops) { const g = ctx.createRadialGradient(x, y, 0, x, y, r); for (const [o, c] of stops) g.addColorStop(o, c); return g; }
/** a filled band under a height line: ys[i] for x = i*step */
function fillUnder(ctx, W, H, yAt, fill, step = 2) { ctx.beginPath(); ctx.moveTo(0, H); for (let x = 0; x <= W + step; x += step) ctx.lineTo(x, yAt(x)); ctx.lineTo(W, H); ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); }
function sky(ctx, W, H, stops, to = H) { ctx.fillStyle = lin(ctx, 0, 0, 0, to, stops); ctx.fillRect(0, 0, W, H); }
function stars(ctx, W, H, { seed, count, maxY, color, big = 0.04 }) { const r = rng(seed); for (let i = 0; i < count; i++) { const x = r() * W; const y = Math.pow(r(), 1.3) * maxY; const b = r(); ctx.globalAlpha = 0.35 + 0.65 * b * (1 - y / maxY * 0.6); ctx.fillStyle = color; const s = r() < big ? 2.6 : b > 0.8 ? 1.8 : 1.2; ctx.fillRect(x, y, s, s); } ctx.globalAlpha = 1; }
function pine(ctx, x, base, h, color) { const w = h * 0.36; ctx.fillStyle = color; ctx.beginPath(); const tiers = 5; for (let t = 0; t < tiers; t++) { const y0 = base - h * (t / tiers) * 0.92; const y1 = y0 - h * 0.34; const ww = w * (1 - t / tiers * 0.75); ctx.moveTo(x - ww, y0); ctx.lineTo(x, y1); ctx.lineTo(x + ww, y0); ctx.closePath(); } ctx.fill(); ctx.fillRect(x - h * 0.025, base - h * 0.1, h * 0.05, h * 0.12); }
function treeLine(ctx, W, yAt, { seed, minH, maxH, gap, color }) { const r = rng(seed); for (let x = -20; x < W + 20; x += gap * (0.5 + r())) { const h = minH + (maxH - minH) * r(); pine(ctx, x, yAt(x) + h * 0.05, h, color); } }
/** a pine with ragged branches */
function ragged(ctx, x, base, h, color, r) {
  ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(x, base - h);
  const steps = 9;
  for (let i = 1; i <= steps; i++) { const y = base - h + (h * 0.92) * (i / steps); const w = h * 0.05 + h * 0.2 * (i / steps) * (0.7 + 0.5 * r()); ctx.lineTo(x + w, y); ctx.lineTo(x + w * 0.35, y - h * 0.015); }
  ctx.lineTo(x + h * 0.03, base); ctx.lineTo(x - h * 0.03, base);
  for (let i = steps; i >= 1; i--) { const y = base - h + (h * 0.92) * (i / steps); const w = h * 0.05 + h * 0.2 * (i / steps) * (0.7 + 0.5 * r()); ctx.lineTo(x - w * 0.35, y - h * 0.015); ctx.lineTo(x - w, y); }
  ctx.closePath(); ctx.fill();
}
function haze(ctx, W, y, h, color) { ctx.fillStyle = lin(ctx, 0, y - h, 0, y + h, [[0, 'rgba(0,0,0,0)'], [0.5, color], [1, 'rgba(0,0,0,0)']]); ctx.fillRect(0, y - h, W, 2 * h); }
function mix(a, b, t) { const pa = a.match(/\w\w/g).map((v) => parseInt(v, 16)); const pb = b.match(/\w\w/g).map((v) => parseInt(v, 16)); return '#' + pa.map((v, i) => Math.round(v + (pb[i] - v) * t).toString(16).padStart(2, '0')).join(''); }
function alpha(hex, a) { const p = hex.match(/\w\w/g).map((v) => parseInt(v, 16)); return `rgba(${p[0]},${p[1]},${p[2]},${a})`; }


function hex3(h) { return h.match(/\w\w/g).map((v) => parseInt(v, 16)); }
const sstep = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
/**
 * paint every pixel under a ridge line with colour(x, y, below, slope) -> [r,g,b]. The slope that shades a face is read
 * along a line leaning `lean` px sideways per px down (with a ragged wobble), over a span that widens with depth, so a
 * lit face meets a shaded one along a slanted ridge that softens lower down instead of a vertical seam.
 */
function under(ctx, W, H, ridge, colour, { lean = 0.4, spread = 0.35, wobble = 0.025, seed = 7 } = {}) {
  const img = ctx.getImageData(0, 0, W, H);
  const d = img.data;
  const shape = ridge.macro ?? ridge;
  const off = 2 * W;
  const at = Float32Array.from({ length: 5 * W }, (_, i) => shape(i - off));
  const S = (x) => at[Math.min(at.length - 1, Math.max(0, Math.round(x) + off))];
  const n = noise1(seed);
  for (let x = 0; x < W; x++) {
    const y0 = ridge(x);
    for (let y = Math.max(0, Math.ceil(y0)); y < H; y++) {
      const below = y - y0;
      const xs = x + lean * below + H * wobble * (fbm(n, y / 23 + x / 400, 3) - 0.5) * Math.min(1, below / 12);
      const h = 4 + spread * below;
      const slope = (S(xs + h) - S(xs - h)) / (2 * h);
      const c = colour(x, y, below, slope);
      const i = (y * W + x) * 4;
      d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}
const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
/** a mountain line: a few big peaks with ridged detail */
function range(seed, W, H, { base, height, peaks, sharp = 1, detail = 0.18 }) {
  const r = rng(seed);
  const ps = Array.from({ length: peaks }, (_, i) => ({ x: (i + 0.15 + 0.7 * r()) / peaks * W * 1.1 - W * 0.05, h: height * (0.55 + 0.45 * r()), w: W / peaks * (0.55 + 0.5 * r()) }));
  const n = noise1(seed + 1);
  const macro = (x) => {
    let m = 0;
    for (const p of ps) { const t = Math.abs(x - p.x) / p.w; m = Math.max(m, p.h * Math.max(0, 1 - Math.pow(t, sharp))); }
    return base - m;
  };
  const line = (x) => macro(x) - height * detail * (ridgeFbm(n, x / 90, 5) - 0.5);
  line.macro = macro;
  return line;
}

export const SCENES = {
  // a range of mountains at dusk, ridge behind ridge into the haze, lit from the glow on the right
  mountains(ctx, W, H, dark) {
    const c = dark
      ? { sky: [[0, '#121733'], [0.42, '#2e2f5a'], [0.7, '#7a5579'], [0.86, '#d58c7c'], [1, '#f3c294']], near: '#0b0d1c', far: '#8b6a88', lit: '#f0b08f', haze: '#c98a86', star: '#f3ecff' }
      : { sky: [[0, '#7eaad6'], [0.55, '#bcd4ea'], [0.85, '#eae6e0'], [1, '#f6e8d4']], near: '#34465f', far: '#c3d1e2', lit: '#f4efe6', haze: '#e9edf2', star: null };
    sky(ctx, W, H, c.sky, H * 0.75);
    if (c.star) stars(ctx, W, H, { seed: 3, count: 240, maxY: H * 0.4, color: c.star });
    const layers = 5;
    for (let k = 0; k < layers; k++) {
      const t = k / (layers - 1);
      const ridge = range(11 + k * 7, W, H, { base: H * (0.62 + 0.09 * k), height: H * (0.34 - 0.04 * k), peaks: [3, 4, 3, 5, 4][k], sharp: 1.15, detail: 0.16 });
      const col = hex3(mix(c.far, c.near, Math.pow(t, 0.8)));
      const lit = mixc(col, hex3(c.lit), 0.32 * (1 - t * 0.5));
      const haze = hex3(c.haze);
      under(ctx, W, H, ridge, (x, y, below, slope) => {
        const face = sstep(-0.15, 0.25, -slope);
        let p = mixc(col, lit, face * Math.exp(-below / (H * 0.12)));
        return mixc(p, haze, 0.55 * (1 - t * 0.6) * sstep(H * 0.03, H * 0.16, below));
      }, { lean: [0.45, -0.3, 0.55, -0.4, 0.35][k], seed: 70 + k });
    }
  },
  // snowy peaks under a sky full of stars, moonlit from the left
  peaks(ctx, W, H, dark) {
    const c = dark
      ? { sky: [[0, '#05081a'], [0.6, '#111a3a'], [1, '#273860']], rock: '#141b33', rockLit: '#3a4670', snow: '#d5dcef', snowShade: '#6d7aa3', hill: '#05070f', star: '#ffffff' }
      : { sky: [[0, '#3f7cc2'], [0.6, '#93badf'], [1, '#dbe8f5']], rock: '#4c5a74', rockLit: '#8090aa', snow: '#ffffff', snowShade: '#aebdd6', hill: '#1f3a2c', star: null };
    sky(ctx, W, H, c.sky, H * 0.8);
    if (c.star) {
      ctx.save(); ctx.translate(W * 0.45, H * 0.28); ctx.rotate(-0.42); ctx.scale(1, 0.16); ctx.fillStyle = rad(ctx, 0, 0, W * 0.5, [[0, 'rgba(150,165,225,0.26)'], [1, 'rgba(150,165,225,0)']]); ctx.beginPath(); ctx.arc(0, 0, W * 0.5, 0, Math.PI * 2); ctx.fill(); ctx.restore();
      stars(ctx, W, H, { seed: 5, count: 1100, maxY: H * 0.72, color: c.star });
    }
    const back = range(20, W, H, { base: H * 0.72, height: H * 0.3, peaks: 4, sharp: 0.9, detail: 0.12 });
    const front = range(21, W, H, { base: H * 0.8, height: H * 0.42, peaks: 3, sharp: 0.85, detail: 0.14 });
    const n = noise1(22);
    const paint = (ridge, fade) => {
      const rock = hex3(c.rock), rockLit = hex3(c.rockLit), snow = hex3(c.snow), snowShade = hex3(c.snowShade), sk = hex3(dark ? '#273860' : '#dbe8f5');
      under(ctx, W, H, ridge, (x, y, below, slope) => {
        const lit = sstep(-0.12, 0.12, -slope);
        const snowLine = H * (0.12 + 0.08 * fbm(n, x / 70, 4)) + H * 0.04 * Math.sin(x / 40);
        const s = sstep(snowLine + H * 0.03 * fbm(n, x / 9, 2), snowLine - H * 0.01, below);
        const top = mixc(snowShade, snow, lit);
        const ground = mixc(rock, rockLit, lit);
        return mixc(mixc(ground, top, s), sk, fade * (1 - below / H));
      }, { lean: fade > 0.2 ? -0.35 : -0.5, spread: 0.25, seed: fade > 0.2 ? 90 : 91 });
    };
    paint(back, 0.45);
    paint(front, 0.05);
    const n2 = noise1(23);
    const hill = (x) => H * 0.9 - H * 0.05 * fbm(n2, x / 260, 4);
    fillUnder(ctx, W, H, hill, c.hill);
    treeLine(ctx, W, hill, { seed: 24, minH: H * 0.05, maxH: H * 0.11, gap: 16, color: c.hill });
  },
  // a pine forest in mist, row behind row, light breaking through at the top
  forest(ctx, W, H, dark) {
    const c = dark
      ? { sky: [[0, '#16222f'], [0.5, '#3c5262'], [1, '#7d929b']], near: '#071014', far: '#7a8f98', fog: '#9fb2b8' }
      : { sky: [[0, '#b8cbc7'], [0.5, '#dfe7e1'], [1, '#f3f4ee']], near: '#17332a', far: '#c4d3cc', fog: '#f4f6f1' };
    sky(ctx, W, H, c.sky);
    ctx.fillStyle = rad(ctx, W * 0.72, -H * 0.1, H * 0.9, [[0, alpha(dark ? '#c7d6d9' : '#ffffff', 0.4)], [1, 'rgba(0,0,0,0)']]); ctx.fillRect(0, 0, W, H);
    const rows = 5;
    for (let k = 0; k < rows; k++) {
      const t = k / (rows - 1);
      const n = noise1(31 + k);
      const base = H * (0.45 + 0.11 * k);
      const col = mix(c.far, c.near, Math.pow(t, 1.25));
      const yAt = (x) => base - H * 0.05 * fbm(n, x / 360, 3);
      fillUnder(ctx, W, H, yAt, col);
      const r = rng(40 + k);
      for (let x = -30; x < W + 30; x += (10 + 12 * k) * (0.55 + r())) {
        const h = H * (0.1 + 0.07 * k) * (0.6 + 0.8 * r());
        ragged(ctx, x, yAt(x) + 4, h, col, r);
      }
      haze(ctx, W, base + H * 0.03, H * (0.06 + 0.02 * k), alpha(c.fog, 0.6 * (1 - t * 0.75)));
    }
  },
  // waves rolling in at sunset, the sun on the horizon
  ocean(ctx, W, H, dark) {
    const c = dark
      ? { sky: [[0, '#2a2d58'], [0.5, '#8e5a7c'], [0.82, '#f0a477'], [1, '#ffd79a']], sun: '#fff1c9', sea: '#1d2547', seaFar: '#7a5a7c', crest: '#f3c49a' }
      : { sky: [[0, '#6aa6da'], [0.7, '#bcdaf0'], [1, '#eef6fb']], sun: '#ffffff', sea: '#1f6c97', seaFar: '#8fc4dc', crest: '#f5fbff' };
    const hz = H * 0.56;
    sky(ctx, W, H, c.sky, hz);
    const sx = W * 0.5;
    ctx.fillStyle = rad(ctx, sx, hz, H * 0.45, [[0, alpha(c.sun, 0.9)], [0.15, alpha(c.sun, 0.35)], [1, alpha(c.sun, 0)]]); ctx.fillRect(0, 0, W, hz);
    ctx.fillStyle = c.sun; ctx.beginPath(); ctx.arc(sx, hz + 6, H * 0.06, Math.PI, 0); ctx.fill();
    ctx.fillStyle = lin(ctx, 0, hz, 0, H, [[0, c.seaFar], [1, c.sea]]); ctx.fillRect(0, hz, W, H - hz);
    // a path of light on the water under the sun
    const r = rng(51);
    for (let i = 0; i < 1600; i++) { const y = hz + Math.pow(r(), 1.6) * (H - hz); const d = (y - hz) / (H - hz); const w = 6 + 60 * r() * (0.2 + d); const x = sx + (r() - 0.5) * (W * 0.08 + W * 0.5 * d); ctx.globalAlpha = 0.5 * (1 - d * 0.6) * (1 - Math.abs(x - sx) / (W * 0.4)); ctx.fillStyle = c.sun; ctx.fillRect(x - w / 2, y, w, 1.5 + 2 * d); }
    ctx.globalAlpha = 1;
    // swells, darker in their troughs and lit on their crests
    for (let k = 0; k < 7; k++) {
      const y0 = hz + (H - hz) * (0.12 + 0.13 * k) ** 1.15 * 1.4;
      const amp = 4 + 7 * k;
      const n = noise1(60 + k);
      const yAt = (x) => y0 + amp * Math.sin(x / (90 + 40 * k) + k) + amp * 0.6 * (fbm(n, x / 200, 3) - 0.5);
      ctx.beginPath(); for (let x = 0; x <= W; x += 3) { const y = yAt(x); if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
      ctx.strokeStyle = alpha(c.crest, 0.25 + 0.06 * k); ctx.lineWidth = 1 + k * 0.6; ctx.stroke();
      ctx.lineTo(W, yAt(W) + amp * 3); ctx.lineTo(0, yAt(0) + amp * 3); ctx.closePath();
      ctx.fillStyle = alpha(c.sea, 0.25); ctx.fill();
    }
    // the near wave breaking
    const yb = (x) => H * 0.9 - H * 0.05 * Math.sin(x / W * Math.PI * 1.3 + 0.4) - 10 * fbm(noise1(70), x / 60, 3);
    fillUnder(ctx, W, H, yb, lin(ctx, 0, H * 0.8, 0, H, [[0, mix(c.sea, c.crest, 0.35)], [0.25, c.sea], [1, mix(c.sea, '#000000', 0.3)]]));
    ctx.beginPath(); for (let x = 0; x <= W; x += 3) ctx.lineTo(x, yb(x)); ctx.strokeStyle = c.crest; ctx.lineWidth = 3; ctx.stroke();
  },
  // dunes under a huge moon, lit on the side that faces it
  dunes(ctx, W, H, dark) {
    const c = dark
      ? { sky: [[0, '#06121c'], [0.7, '#14354a'], [1, '#2d5869']], moon: '#f3f0e1', lit: '#a9a690', shade: '#152430', star: '#e8f2ff' }
      : { sky: [[0, '#6aa0cc'], [0.75, '#c3dbef'], [1, '#f1e4cc']], moon: '#ffffff', lit: '#f1d4a0', shade: '#b07f4d', star: null };
    sky(ctx, W, H, c.sky, H * 0.66);
    if (c.star) stars(ctx, W, H, { seed: 81, count: 480, maxY: H * 0.6, color: c.star });
    const mx = W * 0.3, my = H * 0.27, mr = H * 0.17;
    ctx.fillStyle = rad(ctx, mx, my, mr * 3.4, [[0, alpha(c.moon, dark ? 0.32 : 0.45)], [0.3, alpha(c.moon, 0.1)], [1, alpha(c.moon, 0)]]); ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = dark ? 1 : 0.7; ctx.fillStyle = c.moon; ctx.beginPath(); ctx.arc(mx, my, mr, 0, Math.PI * 2); ctx.fill();
    const mar = rng(84); ctx.fillStyle = alpha(dark ? '#cfcbb6' : '#e4edf6', 0.55);
    for (let i = 0; i < 7; i++) { const a = mar() * Math.PI * 2, d = mar() * mr * 0.62; ctx.beginPath(); ctx.arc(mx + Math.cos(a) * d, my + Math.sin(a) * d, mr * (0.1 + 0.16 * mar()), 0, Math.PI * 2); ctx.fill(); }
    ctx.globalAlpha = 1;
    const sk = hex3(c.sky[2][1]);
    for (let k = 0; k < 4; k++) {
      const t = k / 3;
      const lam = W * (0.3 - 0.04 * k);
      const ph = k * 2.1 + 0.6;
      const base = H * (0.66 + 0.11 * k);
      const amp = H * (0.09 + 0.05 * k);
      const nn = noise1(85 + k);
      const ridge = (x) => { const u = x / lam + ph + 0.8 * fbm(nn, x / 500, 2); return base - amp * (1 - Math.abs(Math.sin(u + 0.4 * Math.sin(u)))) ** 1.6; };
      const lit = mixc(hex3(c.lit), sk, 0.5 * (1 - t));
      const shade = mixc(hex3(c.shade), sk, 0.35 * (1 - t));
      under(ctx, W, H, ridge, (x, y, below, slope) => {
        const face = sstep(-0.08, 0.08, -slope);
        const p = mixc(shade, lit, face);
        return mixc(p, mixc(shade, lit, 0.4), sstep(0, H * 0.14, below) * 0.5);
      }, { lean: 0.9, spread: 0.2, wobble: 0.01, seed: 95 + k });
    }
  },
  // a city across a river at night, windows lit, mirrored in the water
  city(ctx, W, H, dark) {
    const c = dark
      ? { sky: [[0, '#070b1c'], [0.7, '#1b2147'], [1, '#4b3a5c']], tower: '#0b0e1d', tower2: '#151a33', win: '#ffd88a', water: '#0a0e1e', star: '#dfe6ff' }
      : { sky: [[0, '#8cb5dd'], [0.7, '#cfe1f1'], [1, '#f1ece4']], tower: '#5b6b84', tower2: '#8796ad', win: '#3d4a60', water: '#7f98b4', star: null };
    const hz = H * 0.68;
    sky(ctx, W, H, c.sky, hz);
    if (c.star) stars(ctx, W, H, { seed: 91, count: 200, maxY: H * 0.4, color: c.star });
    const r = rng(92);
    const draw = (layer) => {
      const col = layer ? c.tower : c.tower2;
      let x = -10;
      while (x < W) {
        const w = 30 + r() * (layer ? 70 : 50);
        const centre = 1 - Math.abs(x / W - 0.55) * 1.2;
        const h = (layer ? H * 0.12 : H * 0.18) + r() * H * (layer ? 0.26 : 0.2) * Math.max(0.25, centre);
        ctx.fillStyle = col; ctx.fillRect(x, hz - h, w, h);
        if (r() < 0.25) ctx.fillRect(x + w * 0.45, hz - h - H * 0.04, 2, H * 0.04);
        if (layer) {
          ctx.fillStyle = c.win;
          for (let wy = hz - h + 8; wy < hz - 6; wy += 9) for (let wx = x + 5; wx < x + w - 6; wx += 8) if (r() < (dark ? 0.32 : 0.5)) { ctx.globalAlpha = dark ? 0.55 + 0.45 * r() : 0.5; ctx.fillRect(wx, wy, 3.5, 4.5); }
          ctx.globalAlpha = 1;
        }
        x += w + r() * 6;
      }
    };
    ctx.fillStyle = rad(ctx, W * 0.55, hz, W * 0.5, [[0, alpha(dark ? '#e0906a' : '#ffffff', 0.35)], [1, 'rgba(0,0,0,0)']]); ctx.fillRect(0, 0, W, hz);
    draw(0); draw(1);
    // the river: the city mirrored, darker, broken by ripples
    const img = ctx.getImageData(0, 0, W, Math.ceil(hz));
    const water = ctx.createImageData(W, H - Math.floor(hz));
    const wc = c.water.match(/\w\w/g).map((v) => parseInt(v, 16));
    const n = noise1(93);
    for (let y = 0; y < water.height; y++) {
      const d = y / water.height;
      for (let x = 0; x < W; x++) {
        const off = Math.round(6 * (fbm(n, y / 3 + x / 400, 2) - 0.5) * (1 + 4 * d));
        const sy = Math.floor(hz) - 1 - Math.floor(y * 0.9);
        const sx = Math.min(W - 1, Math.max(0, x + off));
        const si = (Math.max(0, sy) * W + sx) * 4;
        const k = 0.55 - 0.35 * d;
        const i = (y * W + x) * 4;
        for (let ch = 0; ch < 3; ch++) water.data[i + ch] = wc[ch] + (img.data[si + ch] - wc[ch]) * k;
        water.data[i + 3] = 255;
      }
    }
    ctx.putImageData(water, 0, Math.floor(hz));
  },
  // the northern lights over a still lake
  aurora(ctx, W, H, dark) {
    const c = dark
      ? { sky: [[0, '#040a14'], [0.7, '#0c1f2c'], [1, '#173a40']], a1: '#4dffb0', a2: '#2bb7c9', a3: '#9b7bff', hill: '#03070b', star: '#eaf6ff' }
      : { sky: [[0, '#5f7fb8'], [0.55, '#a9c1e0'], [1, '#e9eef5']], a1: '#3fe0a0', a2: '#5fd0e0', a3: '#b6a2ff', hill: '#1f3340', star: null };
    const hz = H * 0.66;
    sky(ctx, W, H, c.sky, hz);
    if (c.star) stars(ctx, W, H, { seed: 101, count: 700, maxY: hz, color: c.star });
    // curtains: vertical streaks along a wavy line, bright at the foot and fading up
    const r = rng(102);
    const n = noise1(103);
    const band = (y0, amp, col, strength, seed) => {
      const nn = noise1(seed);
      ctx.globalCompositeOperation = dark ? 'lighter' : 'source-over';
      for (let x = 0; x < W; x += 2) {
        const foot = y0 + amp * Math.sin(x / 260 + seed) + amp * 0.8 * (fbm(nn, x / 180, 3) - 0.5);
        const h = H * (0.12 + 0.22 * fbm(nn, x / 90 + 50, 3));
        const a = strength * Math.pow(fbm(nn, x / 60 + 9, 3), 2) * 1.6;
        ctx.fillStyle = lin(ctx, 0, foot - h, 0, foot, [[0, alpha(col, 0)], [0.75, alpha(col, a * 0.6)], [1, alpha(col, a)]]);
        ctx.fillRect(x, foot - h, 2.2, h);
      }
      ctx.globalCompositeOperation = 'source-over';
    };
    band(H * 0.38, H * 0.08, c.a3, dark ? 0.3 : 0.25, 104);
    band(H * 0.46, H * 0.1, c.a2, dark ? 0.5 : 0.35, 105);
    band(H * 0.42, H * 0.07, c.a1, dark ? 0.7 : 0.45, 106);
    const hill = (x) => hz - H * 0.07 * Math.pow(fbm(n, x / 380, 5), 1.5) - H * 0.03;
    fillUnder(ctx, W, hz + 2, hill, c.hill);
    treeLine(ctx, W, hill, { seed: 107, minH: H * 0.02, maxH: H * 0.05, gap: 10, color: c.hill });
    ctx.fillStyle = c.hill; ctx.fillRect(0, hz, W, 2);
    // the lake mirrors everything above the shore
    const img = ctx.getImageData(0, 0, W, Math.ceil(hz));
    const water = ctx.createImageData(W, H - Math.floor(hz));
    for (let y = 0; y < water.height; y++) {
      const d = y / water.height;
      for (let x = 0; x < W; x++) {
        const sy = Math.max(0, Math.floor(hz) - 1 - y);
        const si = (sy * W + x) * 4;
        const i = (y * W + x) * 4;
        const k = 0.8 - 0.3 * d;
        for (let ch = 0; ch < 3; ch++) water.data[i + ch] = img.data[si + ch] * k + (dark ? 0 : 255 * 0.12 * (1 - k));
        water.data[i + 3] = 255;
      }
    }
    ctx.putImageData(water, 0, Math.floor(hz));
  },
  // rolling hills and one tree, at the end of the day
  hills(ctx, W, H, dark) {
    const c = dark
      ? { sky: [[0, '#1b2a52'], [0.6, '#5a6d9a'], [0.88, '#e6b88a'], [1, '#f6d9a6']], near: '#0d1a1e', far: '#566e86', tree: '#091216', star: '#f2f2ff' }
      : { sky: [[0, '#5d9fe0'], [0.7, '#b8d8f2'], [1, '#eef6fb']], near: '#3f7d3a', far: '#a6c9a0', tree: '#26452a', star: null };
    sky(ctx, W, H, c.sky, H * 0.7);
    if (c.star) stars(ctx, W, H, { seed: 111, count: 160, maxY: H * 0.35, color: c.star });
    if (!dark) {
      const r = rng(112);
      for (let i = 0; i < 6; i++) { const cx = r() * W, cy = H * (0.1 + 0.25 * r()), s = 40 + 60 * r(); ctx.fillStyle = 'rgba(255,255,255,0.85)'; for (let j = 0; j < 6; j++) { ctx.beginPath(); ctx.ellipse(cx + (j - 2.5) * s * 0.45, cy + Math.sin(j * 2.1) * s * 0.12, s * (0.4 + 0.25 * r()), s * 0.28, 0, 0, Math.PI * 2); ctx.fill(); } }
    }
    let treeAt = null;
    for (let k = 0; k < 5; k++) {
      const t = k / 4;
      const base = H * (0.6 + 0.09 * k);
      const amp = H * (0.06 + 0.015 * k);
      const yAt = (x) => base - amp * (0.5 + 0.5 * Math.sin(x / (W * (0.28 - 0.03 * k)) + k * 2.3)) - H * 0.015 * fbm(noise1(120 + k), x / 150, 3);
      fillUnder(ctx, W, H, yAt, lin(ctx, 0, base - amp, 0, H, [[0, mix(c.far, c.near, t)], [1, mix(c.far, c.near, Math.min(1, t + 0.3))]]));
      if (k === 3) treeAt = yAt;
    }
    // the tree on the rise
    let tx = W * 0.66, best = H;
    for (let x = W * 0.55; x < W * 0.8; x += 4) if (treeAt(x) < best) { best = treeAt(x); tx = x; }
    const ty = treeAt(tx) + 2;
    const th = H * 0.2;
    ctx.fillStyle = c.tree; ctx.fillRect(tx - th * 0.03, ty - th * 0.55, th * 0.06, th * 0.56);
    const r = rng(113);
    for (let i = 0; i < 22; i++) { const a = r() * Math.PI * 2, d = r(); ctx.beginPath(); ctx.ellipse(tx + Math.cos(a) * th * 0.34 * d, ty - th * 0.72 + Math.sin(a) * th * 0.2 * d, th * (0.14 + 0.08 * r()), th * (0.11 + 0.06 * r()), 0, 0, Math.PI * 2); ctx.fill(); }
  },
};
