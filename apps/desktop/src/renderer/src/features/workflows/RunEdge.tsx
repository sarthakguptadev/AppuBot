// A connection as drawn on the board, in its run tone (runTone.ts); one into a step that is going carries a comet.
// `focus`: it touches the step in focus, drawn solid in the accent.
import type { EdgeTone } from './runTone';

export function RunEdge({ d, tone, focus }: { d: string; tone: EdgeTone; focus?: boolean }) {
  return (
    <>
      <path className="wf-edge" d={d} data-tone={tone} data-focus={focus || undefined} />
      {tone === 'run' ? <path className="wf-comet" d={d} pathLength={1} /> : null}
    </>
  );
}
