// The ink over the board: every line drawn with the pen or the marker (see-through), the one being drawn, and the lines
// an eraser is sweeping, faded until it lets go. Drawn above the steps and never in the pointer's way.
import type { WorkflowStroke } from '@appubot/protocol';
import { strokePath } from './annotations';
import { inkColor } from './tones';
import type { Camera } from './geometry';

export type DraftStroke = Omit<WorkflowStroke, 'id'>;

function Line({ s, erasing }: { s: DraftStroke; erasing?: boolean }) {
  return <path className="wf-ink-line" data-pen={s.pen} data-erasing={erasing ? '' : undefined} d={strokePath(s.points)} strokeWidth={s.width} style={{ stroke: inkColor(s.tone) }} />;
}

export function InkLayer({ strokes, draft, erasing, cam }: { strokes: readonly WorkflowStroke[]; draft: DraftStroke | null; erasing: ReadonlySet<string>; cam: Camera }) {
  if (!strokes.length && !draft) return null;
  return (
    <svg className="wf-ink" aria-hidden>
      <g transform={`translate(${cam.x} ${cam.y}) scale(${cam.zoom})`}>
        {strokes.map((s) => <Line key={s.id} s={s} erasing={erasing.has(s.id)} />)}
        {draft ? <Line s={draft} /> : null}
      </g>
    </svg>
  );
}
