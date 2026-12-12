// The Marketplace cards' pictures, the same as each item's card on appu.bot: a grainy gradient in colours picked for the
// item, with its mark in the middle. A bot's and a skill's colours come from its own colour, turned to a hue family
// away from the cards before it in the list's newest-first order (so neighbours differ, and a card looks the same
// whatever is filtered); an app's come from its logo (appLooks.json). Where each colour sits is drawn from the item's
// slug, so a card never changes between runs.
import type { CSSProperties } from 'react';

export interface Look {
  /** three colours, six-digit hex without # */
  colors: [string, string, string];
  /** how an app's logo sits: t fills a square, so its corners round; any other sits as it is */
  mark: string;
}

type Hsl = [number, number, number];

/** FNV-1a, 32 bits */
export function hash(s: string): number {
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

export function toHsl(hex: string): Hsl {
  const n = parseInt(hex.replace('#', '').slice(0, 6), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

export function toHex([h, s, l]: Hsl): string {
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
export function lookFrom(slug: string, colors: string[], mark = 'w'): Look {
  const usable = (c: string) => toHsl(c)[1] > 0.2;
  const picked = colors.filter(usable).map((c) => vivid(toHsl(c)));
  if (!picked.length) picked.push([hash(slug) % 360, 0.78, 0.54]);
  const [h] = picked[0]!;
  const turn = hash(slug) % 2 ? 1 : -1;
  if (picked.length < 2) picked.push([h + 38 * turn, 0.85, 0.56]);
  if (picked.length < 3) picked.push(vivid([picked[1]![0] - 70 * turn, 0.7, 0.74], 0.6, 0.78));
  return { colors: picked.slice(0, 3).map(toHex) as Look['colors'], mark };
}

/** every colour's hue turned by `deg`, at lightness `light` when given */
const turnLook = (l: Look, deg: number, light?: number): Look => ({ ...l, colors: l.colors.map((c) => { const [h, s, v] = toHsl(c); return toHex([h + deg, s, light ?? v]); }) as Look['colors'] });

/** a deep shade of a colour's hue: an app's initial when it has no logo */
export const markOn = (color: string): string => { const [h, s] = toHsl(color); return `#${toHex([h, s < 0.15 ? 0 : clamp(s, 0.55, 0.85), 0.1])}`; };

/** "fc423c378cfeff6099w": three colours, then the mark */
export const unpackLook = (s: string): Look => ({ colors: [s.slice(0, 6), s.slice(6, 12), s.slice(12, 18)], mark: s[18] ?? 'w' });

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

function toLab(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', '').slice(0, 6), 16);
  const f = (v: number) => { v /= 255; return v > 0.04045 ? ((v + 0.055) / 1.055) ** 2.4 : v / 12.92; };
  const [r, g, b] = [f((n >> 16) & 255), f((n >> 8) & 255), f(n & 255)];
  const t = (v: number) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116);
  const [x, y, z] = [t((r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047), t(r * 0.2126 + g * 0.7152 + b * 0.0722), t((r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883)];
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
/** how far a colour stands from the nearest of a look's (CIE76) */
const apart = (color: string, l: Look) => { const a = toLab(color); return Math.min(...l.colors.map((c) => { const b = toLab(c); return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); })); };
const AWAY = [90, 105, 120, 135, 150, 165, 180, 195, 210, 225, 240, 255, 270];
const hueOf = (l: Look) => toHsl(l.colors[0])[0];
/** degrees of hue between a look and the nearest of `near` */
const spread = (l: Look, near: Look[]) => Math.min(180, ...near.map((n) => { const d = Math.abs(hueOf(l) - hueOf(n)) % 360; return Math.min(d, 360 - d); }));

/** of `looks` (best first), the first far enough in hue from `near`'s, the closest neighbours first */
function awayFrom(looks: Look[], near: Look[], least = 50): Look {
  const side = near.filter((_, i) => i === near.length - 1 || i === near.length - 3);
  for (const [n, d] of [[near, least], [near.slice(-3), least], [near.slice(-3), least * 0.7], [side, least]] as const) { const l = looks.find((x) => spread(x, n) >= d); if (l) return l; }
  return looks.reduce((a, b) => (spread(b, side) > spread(a, side) ? b : a));
}

/** a bot's: its face keeps its colour, so the gradient is in a hue well away from it (deep or light for a grey face) */
export function botLook(slug: string, color: string, near: Look[] = []): Look {
  const base = lookFrom(slug, [color]);
  const away = toHsl(color)[1] < 0.15 ? Array.from({ length: 24 }, (_, i) => i * 15) : AWAY;
  const start = hash(slug) % away.length;
  const turns = away.map((_, i) => away[(start + i) % away.length]!);
  const looks = [undefined, 0.28, 0.8].flatMap((light) => turns.map((t) => turnLook(base, t, light))).filter((l) => apart(color, l) >= 60);
  if (!looks.length) return turnLook(base, 180, 0.28);
  return awayFrom(looks, near);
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
export function textLook(slug: string, color: string, near: Look[] = []): Look {
  const base = lookFrom(slug, [color]);
  const looks = [0, 30, -30, 60, -60, 90, -90, 120, -120, 150, -150, 180].map((t) => {
    const l = turnLook(base, t);
    return { ...l, colors: l.colors.map(underWhite) as Look['colors'] };
  });
  const clear = looks.filter((l) => l.colors.every((c) => { const h = toHsl(c)[0]; return h < 38 || h > 80; }));
  return awayFrom(clear.length ? clear : looks, near, 75);
}

/** a list's looks in order, each away from the four before it */
export const spreadLooks = (items: { slug: string; color: string }[], look = botLook): Look[] => items.reduce<Look[]>((out, it) => [...out, look(it.slug, it.color, out.slice(-4))], []);

/** two face colours read as the same: both grey, or hues within 35° */
const alike = (a: string, b: string) => {
  const [h1, s1] = toHsl(a), [h2, s2] = toHsl(b);
  if (s1 < 0.15 || s2 < 0.15) return s1 < 0.15 && s2 < 0.15;
  const d = Math.abs(h1 - h2) % 360;
  return Math.min(d, 360 - d) < 35;
};
const three = (i: number) => [...(i % 3 ? [i - 1] : []), ...(i % 3 === 2 ? [i - 2] : []), i - 3];
const NEAR: ((i: number) => number[])[] = [
  (i) => [...three(i), ...(i % 2 ? [i - 1] : []), i - 2],
  (i) => [...three(i), ...(i % 2 ? [i - 1] : [])],
  three,
];
/** the list moved only as far as it takes for no face to share its colour with one beside or above it (three and two across) */
export function interleave<T>(items: T[], color: (t: T) => string): T[] {
  for (const near of NEAR) {
    const out: T[] = [], left = [...items];
    let budget = 50_000;
    const fits = (t: T) => near(out.length).every((j) => j < 0 || !alike(color(out[j]!), color(t)));
    const place = (): boolean => {
      if (!left.length) return true;
      for (let k = 0; k < left.length; k++) {
        if (--budget < 0) return false;
        const t = left[k]!;
        if (!fits(t)) continue;
        left.splice(k, 1); out.push(t);
        if (place()) return true;
        out.pop(); left.splice(k, 0, t);
      }
      return false;
    };
    if (place()) return out;
  }
  return items;
}

/** every bot's look, by slug: spread over the list newest first */
export function botLooks(bots: readonly { slug: string; publishedAt: string; look: { color: string } }[]): Map<string, Look> {
  const order = interleave([...bots].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)), (b) => b.look.color);
  const looks = spreadLooks(order.map((b) => ({ slug: b.slug, color: b.look.color })));
  return new Map(order.map((b, i) => [b.slug, looks[i]!]));
}

/** a skill's seed: where its colours sit */
export const skillSeed = (slug: string): string => `skill/${slug}`;

/** every skill's look, by slug: spread over the list newest first */
export function skillLooks(skills: readonly { slug: string; added: string; color: string }[]): Map<string, Look> {
  const order = [...skills].sort((a, b) => b.added.localeCompare(a.added));
  const looks = spreadLooks(order.map((s) => ({ slug: skillSeed(s.slug), color: s.color })), textLook);
  return new Map(order.map((s, i) => [s.slug, looks[i]!]));
}

/** an app's look and seed from appLooks.json's entry (three colours, the mark, then its seed when not its slug), else a hue of its own */
export function appLook(slug: string, packed: string | undefined): { look: Look; seed: string } {
  if (!packed) return { look: lookFrom(slug, [], 'i'), seed: slug };
  return { look: unpackLook(packed), seed: packed.slice(19) || slug };
}
