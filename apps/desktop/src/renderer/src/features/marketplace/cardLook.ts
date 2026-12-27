// The Marketplace's pictures of skills, the same as each one's card on appu.bot: a grainy gradient with a book in the
// middle. Its colours come from the skill's own, turned to a hue family away from the skills before it in the list's
// newest-first order (so neighbours differ, and one looks the same whatever is filtered). Where each colour sits is
// drawn from the skill's slug, so its picture never changes between runs.
import type { CSSProperties } from 'react';

export interface Look {
  /** three colours, six-digit hex without # */
  colors: [string, string, string];
}

type Hsl = [number, number, number];

/** FNV-1a, 32 bits */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

function rng(seed: number): () => number {
  let a = seed || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function toHsl(hex: string): Hsl {
  const n = parseInt(hex.replace('#', '').slice(0, 6), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

function toHex([h, s, l]: Hsl): string {
  h = ((h % 360) + 360) % 360;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0');
  };
  return f(0) + f(8) + f(4);
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const vivid = ([h, s, l]: Hsl, lo = 0.46, hi = 0.62): Hsl => [h, clamp(s, 0.62, 0.95), clamp(l, lo, hi)];

/** colours from a few (most area first), else a hue from the slug; fewer than three are filled with neighbouring hues */
export function lookFrom(slug: string, colors: string[]): Look {
  const usable = (c: string) => toHsl(c)[1] > 0.2;
  const picked = colors.filter(usable).map((c) => vivid(toHsl(c)));
  if (!picked.length) picked.push([hash(slug) % 360, 0.78, 0.54]);
  const [h] = picked[0]!;
  const turn = hash(slug) % 2 ? 1 : -1;
  if (picked.length < 2) picked.push([h + 38 * turn, 0.85, 0.56]);
  if (picked.length < 3) picked.push(vivid([picked[1]![0] - 70 * turn, 0.7, 0.74], 0.6, 0.78));
  return { colors: picked.slice(0, 3).map(toHex) as Look['colors'] };
}

/** every colour's hue turned by `deg` */
const turnLook = (l: Look, deg: number): Look => ({ colors: l.colors.map((c) => { const [h, s, v] = toHsl(c); return toHex([h + deg, s, v]); }) as Look['colors'] });

/** the picture's CSS variables (marketplace.css .mk-art): its colours, a deep shade of the first and where each sits */
export function artVars(seed: string, look: Look): CSSProperties {
  const r = rng(hash(seed));
  const at = (x0: number, x1: number, y0: number, y1: number) => `${Math.round(x0 + r() * (x1 - x0))}% ${Math.round(y0 + r() * (y1 - y0))}%`;
  const [h, s] = toHsl(look.colors[0]);
  // a deep yellow or lime turns olive, so it leans to red instead
  const dh = h + 16 >= 35 && h + 16 <= 100 ? h - 20 : h + 16;
  const deep = toHex([dh, clamp(s, 0.45, 0.75), dh === h - 20 ? 0.22 : 0.17]);
  const side = Math.floor(r() * 4);
  const deepAt = [at(18, 40, 20, 80), at(60, 82, 20, 80), at(20, 80, 18, 36), at(20, 80, 64, 82)][side]!;
  const lightAt = [at(60, 82, 25, 80), at(18, 40, 25, 80), at(20, 80, 64, 82), at(20, 80, 18, 36)][side]!;
  return {
    '--m1': `#${look.colors[0]}`, '--m2': `#${look.colors[1]}`, '--m3': `#${look.colors[2]}`, '--m4': `#${deep}`,
    '--p1': at(38, 62, 35, 65), '--p3': lightAt, '--p4': deepAt, '--turn': `${Math.round(r() * 360)}deg`,
  } as CSSProperties;
}

const hueOf = (l: Look) => toHsl(l.colors[0])[0];
/** degrees of hue between a look and the nearest of `near` */
const spread = (l: Look, near: Look[]) => Math.min(180, ...near.map((n) => { const d = Math.abs(hueOf(l) - hueOf(n)) % 360; return Math.min(d, 360 - d); }));

/** of `looks` (best first), the first far enough in hue from `near`'s, the closest neighbours first */
function awayFrom(looks: Look[], near: Look[], least: number): Look {
  const side = near.filter((_, i) => i === near.length - 1 || i === near.length - 3);
  for (const [n, d] of [[near, least], [near.slice(-3), least], [near.slice(-3), least * 0.7], [side, least]] as const) { const l = looks.find((x) => spread(x, n) >= d); if (l) return l; }
  return looks.reduce((a, b) => (spread(b, side) > spread(a, side) ? b : a));
}

const luminance = (hex: string) => {
  const n = parseInt(hex.replace('#', '').slice(0, 6), 16);
  const f = (v: number) => { v /= 255; return v > 0.04045 ? ((v + 0.055) / 1.055) ** 2.4 : v / 12.92; };
  return 0.2126 * f((n >> 16) & 255) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255);
};
/** the colour, darkened until white type on it reads at 4.5:1 */
const underWhite = (c: string) => {
  const [h, s] = toHsl(c);
  let l = toHsl(c)[2];
  while (l > 0.05 && 1.05 / (luminance(toHex([h, s, l])) + 0.05) < 4.5) l -= 0.01;
  return toHex([h, s, l]);
};

/** a skill's: its name in white on it, so in its colour or a hue near it, dark enough, never a darkened yellow */
function textLook(slug: string, color: string, near: Look[] = []): Look {
  const base = lookFrom(slug, [color]);
  const looks = [0, 30, -30, 60, -60, 90, -90, 120, -120, 150, -150, 180].map((t) => {
    const l = turnLook(base, t);
    return { colors: l.colors.map(underWhite) as Look['colors'] };
  });
  const clear = looks.filter((l) => l.colors.every((c) => { const h = toHsl(c)[0]; return h < 38 || h > 80; }));
  return awayFrom(clear.length ? clear : looks, near, 75);
}

/** a skill's seed: where its colours sit */
export const skillSeed = (slug: string): string => `skill/${slug}`;

/** every skill's look, by slug: over the list newest first, each away from the four before it */
export function skillLooks(skills: readonly { slug: string; added: string; color: string }[]): Map<string, Look> {
  const order = [...skills].sort((a, b) => b.added.localeCompare(a.added));
  const looks = order.reduce<Look[]>((out, s) => [...out, textLook(skillSeed(s.slug), s.color, out.slice(-4))], []);
  return new Map(order.map((s, i) => [s.slug, looks[i]!]));
}
