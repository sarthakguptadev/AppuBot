/**
 * An icon's shapes as few paths as its fills allow (`icons.tsx` draws them).
 *
 * Lucide draws an icon as several shapes that meet and cross (a globe's circle, meridian and equator; a copy icon's
 * two squares). In a see-through colour (muted text is 58% white, the work trail's icons 45%) every shape paints its
 * share again where two overlap, so crossings and joints came out lighter or darker than the line. A browser strokes
 * one path as one shape, so the colour lands once: all outlines are joined into one path, and so are the filled parts.
 * Every part has the same round caps and joins, set on the `<svg>`.
 */
export type IconNode = readonly (readonly [tag: string, attrs: Readonly<Record<string, string | number | undefined>>])[];
export interface MergedPart { d: string; fill?: string }

/**
 * A small circle is a dot (a drag handle's six, the three of a menu): Lucide's own 2-unit line fills it. Our line is
 * thinner on larger icons and leaves its middle open, so a point drawn at its centre closes it.
 */
const DOT_R = 1;
const middle = (x: number, y: number): string => `M${x} ${y}h.01`;

/** One shape as path data. */
function shapeD(tag: string, a: Readonly<Record<string, string | number | undefined>>): string {
  const n = (k: string) => Number(a[k] ?? 0);
  switch (tag) {
    case 'path': {
      // a path's first move is absolute even written `m`; joined after another path it has to say so
      const d = String(a.d);
      return d.startsWith('m') ? `M0 0${d}` : d;
    }
    case 'circle':
    case 'ellipse': {
      const rx = tag === 'circle' ? n('r') : n('rx'), ry = tag === 'circle' ? n('r') : n('ry');
      const round = `M${n('cx') - rx} ${n('cy')}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`;
      return Math.max(rx, ry) <= DOT_R ? `${round} ${middle(n('cx'), n('cy'))}` : round;
    }
    case 'line': return `M${n('x1')} ${n('y1')}L${n('x2')} ${n('y2')}`;
    case 'polyline': return `M${String(a.points)}`;
    case 'polygon': return `M${String(a.points)}Z`;
    case 'rect': {
      const w = n('width'), h = n('height');
      const rx = Math.min(Number(a.rx ?? a.ry ?? 0), w / 2), ry = Math.min(Number(a.ry ?? a.rx ?? 0), h / 2);
      if (!rx || !ry) return `M${n('x')} ${n('y')}h${w}v${h}h${-w}Z`;
      const arc = (x: number, y: number) => `a${rx} ${ry} 0 0 1 ${x} ${y}`;
      return `M${n('x') + rx} ${n('y')}h${w - 2 * rx}${arc(rx, ry)}v${h - 2 * ry}${arc(-rx, ry)}h${2 * rx - w}${arc(-rx, -ry)}v${2 * ry - h}${arc(rx, -ry)}Z`;
    }
    default: throw new Error(`No path for <${tag}>`);
  }
}

export function mergeIconParts(icon: IconNode): MergedPart[] {
  const byFill = new Map<string, string[]>();
  for (const [tag, attrs] of icon) {
    const fill = attrs.fill && attrs.fill !== 'none' ? String(attrs.fill) : '';
    byFill.set(fill, [...(byFill.get(fill) ?? []), shapeD(tag, attrs)]);
  }
  return [...byFill].map(([fill, d]) => ({ d: d.join(' '), ...(fill ? { fill } : {}) }));
}
