// A shape on the board: rectangle, circle, diamond, triangle (either way up), oval or star, filled with a light wash of
// its colour and outlined in it, with text centred inside.
import type { PointerEvent as ReactPointerEvent, MouseEvent as ReactMouseEvent } from 'react';
import type { WorkflowInk, WorkflowShape, WorkflowShapeKind } from '@appubot/protocol';
import { useT } from '../../lib/i18n';
import { roundedPath, shapePath } from './annotations';
import { inkColor } from './tones';
import { MarkText } from './TextBox';

/** a shape's outline and fill in a w × h box */
export function ShapeSurface({ kind, ink, w, h, ghost }: { kind: WorkflowShapeKind; ink: WorkflowInk; w: number; h: number; ghost?: boolean }) {
  return (
    <svg width={w} height={h} className="wf-shape-svg" data-ink={ink} data-ghost={ghost ? '' : undefined} aria-hidden style={{ ['--wf-shape' as string]: inkColor(ink) }}>
      <path d={shapePath(kind, w, h)} />
    </svg>
  );
}

export function Shape({ shape: s, selected, readOnly, onDown, onMenu, onText }: {
  shape: WorkflowShape;
  selected: boolean;
  readOnly: boolean;
  onDown: (e: ReactPointerEvent) => void;
  onMenu: (e: ReactMouseEvent) => void;
  onText: (text: string) => void;
}) {
  const t = useT();
  return (
    <div data-mark={s.id} className="wf-shape" data-kind={s.shape} data-selected={selected} style={{ left: s.x, top: s.y, width: s.w, height: s.h }} onPointerDown={onDown} onContextMenu={onMenu}>
      <ShapeSurface kind={s.shape} ink={s.tone} w={s.w} h={s.h} />
      <MarkText value={s.text} label={t(`workflows.shape.${s.shape}`)} readOnly={readOnly || !!s.locked} className="wf-shape-text" onText={onText} />
    </div>
  );
}

/** a shape's outline as a small line glyph, for menus and the tool bar */
export function ShapeGlyph({ kind, size = 16 }: { kind: WorkflowShapeKind; size?: number }) {
  const [w, h] = GLYPH_BOX[kind];
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinejoin="round">
      <path d={kind === 'rect' ? roundedPath(w, h, 2.5) : shapePath(kind, w, h)} transform={`translate(${(24 - w) / 2} ${(24 - h) / 2})`} />
    </svg>
  );
}
const GLYPH_BOX: Record<WorkflowShapeKind, [number, number]> = { rect: [16, 16], circle: [17, 17], oval: [19, 10], diamond: [17, 17], triangle: [17, 15], triangleDown: [17, 15], star: [18, 16] };
