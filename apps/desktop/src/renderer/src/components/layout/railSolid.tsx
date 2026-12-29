/**
 * The rail's icons filled in, as they show while theirs is the one open (rail.css fades between the two): each keeps its
 * outline's place and size, `body` painted solid and `cuts`, the lines inside it, left out so the square shows through.
 * A `body` line that closes nothing (an antenna, an axis) stays a line. Over the cuts the outline is drawn again, so none
 * runs out through the edge; `over` takes its place where one should.
 */
import { createElement, useId } from 'react';
import { Files, LayoutDashboard, Waypoints } from 'lucide';
import { mergeIconParts, type IconNode } from '../ui/iconParts';
import type { RailPage } from './railPages';
import type { RailTab } from './railTabs';

const solid = (icon: IconNode): IconNode => icon.map(([tag, a]) => [tag, { ...a, fill: '#fff' }] as const);
const d = (path: string): IconNode => [['path', { d: path }]];

const SHAPES: Record<RailTab | RailPage, Record<'body', IconNode> & Partial<Record<'cuts' | 'over', IconNode>>> = {
  bots: {
    body: [...solid([['rect', { x: 3, y: 8, width: 18, height: 12.5, rx: 6 }], ['circle', { cx: 12, cy: 3.1, r: .9 }]]), ...d('M12 8V5')],
    cuts: d('M9 13v2.5M15 13v2.5'),
  },
  dashboard: { body: solid(LayoutDashboard) },
  library: {
    body: [...solid(d('M15 2h-4a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V8a2.4 2.4 0 0 0-.706-1.706l-3.588-3.588A2.4 2.4 0 0 0 15 2z')), Files[2]!],
    cuts: d('M15 2v5a1 1 0 0 0 1 1h5'),
  },
  planning: {
    body: [...solid([['circle', { cx: 12, cy: 13, r: 8 }]]), ...d('M5 3 2 6M22 6l-3-3M6.38 18.7 4 21M17.64 18.67 20 21')],
    cuts: d('M12 9v4l2 2'),
  },
  workflows: { body: Waypoints.map(([tag, a]) => (tag === 'circle' ? [tag, { ...a, fill: '#fff' }] : [tag, a]) as IconNode[number]) },
  // the awning clear of the shop under it, and an open door
  marketplace: {
    body: solid(d('M4 10.95V19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8.05')),
    cuts: d('M22 10.81a2.5 2.5 0 0 1-4.226 1a1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.451 0 1.12 1.12 0 0 0-1.548 0 2.5 2.5 0 0 1-3.452 0 1.12 1.12 0 0 0-1.549 0A2.5 2.5 0 0 1 2 10.81M10.5 22v-4.5h3V22M12 22v-4'),
    over: solid(d('M6.225 10.31a2.5 2.5 0 0 1-3.77-3.248l2.889-4.184A2 2 0 0 1 7 2h10a2 2 0 0 1 1.653.873l2.895 4.192a2.5 2.5 0 0 1-3.774 3.244a1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.451 0 1.12 1.12 0 0 0-1.548 0 2.5 2.5 0 0 1-3.452 0 1.12 1.12 0 0 0-1.549 0Z')),
  },
};

const PARTS = new Map(Object.entries(SHAPES).map(([of, { body, cuts = [], over }]) => {
  const parts = mergeIconParts(body);
  return [of, { body: parts, cuts: mergeIconParts(cuts), over: over ? mergeIconParts(over) : cuts.length ? parts.map((p) => ({ d: p.d })) : [] }];
}));

export function RailSolid({ of, size, strokeWidth }: { of: RailTab | RailPage; size: number; strokeWidth: number }) {
  const id = `rs${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const { body, cuts, over } = PARTS.get(of)!;
  return (
    <svg aria-hidden className="rail-solid" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
      <mask id={id} maskUnits="userSpaceOnUse" x={-2} y={-2} width={28} height={28}>
        {body.map((p, i) => createElement('path', { key: i, ...p }))}
        {cuts.map((p, i) => createElement('path', { key: `c${i}`, d: p.d, stroke: '#000' }))}
        {over.map((p, i) => createElement('path', { key: `o${i}`, ...p }))}
      </mask>
      <rect x={-2} y={-2} width={28} height={28} stroke="none" fill="currentColor" mask={`url(#${id})`} />
    </svg>
  );
}
