// The drawing tools in the bottom tool bar, each drawn as a small object in the colour it will put down: a pencil (its
// back end, the eraser, while erasing) rising from the bar, a stack of notes and a stack of shapes that fan out while
// hovered or on; then Text, which places a piece of text at once. Over the bar, the tool's options: pen, marker or
// eraser and the ink's colour; a note's tone; a shape's fill and outline.
import { useId, type CSSProperties, type ReactNode } from 'react';
import { WORKFLOW_SHAPES, WORKFLOW_TONES, type WorkflowInk, type WorkflowShapeKind, type WorkflowTone } from '@appubot/protocol';
import { ChevronDown, Highlighter, InkEraser, PenTool, TextType } from '../../components/ui/icons';
import { Icon, Menu } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { Tip } from './Hud';
import type { Tool } from './Board';
import { ShapeGlyph } from './Shape';
import { Swatch } from './MarkBar';
import { INKS, inkColor } from './tones';
import { setToolStyle, useToolStyle } from './toolStyle';

/** a soft light-to-colour fill and a bright rim, shared by the front sheet and the front shape */
function Shine({ id }: { id: string }) {
  return (
    <defs>
      <linearGradient id={`${id}-f`} x1="0.1" y1="0" x2="0.9" y2="1"><stop offset="0" className="wf-art-hi" /><stop offset="0.7" className="wf-art-mid" /></linearGradient>
      <linearGradient id={`${id}-r`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" className="wf-art-rim" /><stop offset="0.55" stopOpacity="0" className="wf-art-rim" /></linearGradient>
    </defs>
  );
}

function PencilArt({ ink, eraser }: { ink: WorkflowInk; eraser: boolean }) {
  return (
    <svg className="wf-art" viewBox="0 0 40 54" data-eraser={eraser ? '' : undefined} style={{ ['--art' as string]: inkColor(ink) }} aria-hidden>
      <g className="wf-art-part" data-part="lead">
        <path className="wf-art-wood" d="M20 6 L26 20.5 V23 H14 V20.5 Z" />
        <path className="wf-art-wood-dim" d="M20 6 L26 20.5 V23 H22.5 Z" />
        <path className="wf-art-tone" d="M20 6 L22.3 11.5 H17.7 Z" />
        <path className="wf-art-body-hi" d="M14 23 V58 H18 V23 Q16 21 14 23 Z" />
        <path className="wf-art-tone" d="M18 23 V58 H22 V23 Q20 21 18 23 Z" />
        <path className="wf-art-body-lo" d="M22 23 V58 H26 V23 Q24 21 22 23 Z" />
        <rect className="wf-art-gloss" x="15" y="25" width="1" height="32" rx="0.5" />
      </g>
      <g className="wf-art-part" data-part="eraser">
        <rect className="wf-art-rubber" x="14" y="6" width="12" height="12" rx="3" />
        <path className="wf-art-rubber-dim" d="M22.5 6 H23 A3 3 0 0 1 26 9 V18 H22.5 Z" />
        <rect className="wf-art-band" x="13.5" y="16" width="13" height="7" rx="1" />
        <rect className="wf-art-band-line" x="13.5" y="18.2" width="13" height="0.8" />
        <rect className="wf-art-band-line" x="13.5" y="20.6" width="13" height="0.8" />
        <rect className="wf-art-body-hi" x="14" y="23" width="4" height="35" />
        <rect className="wf-art-tone" x="18" y="23" width="4" height="35" />
        <rect className="wf-art-body-lo" x="22" y="23" width="4" height="35" />
      </g>
    </svg>
  );
}

const SHEET = 'M13 12 H37 A2 2 0 0 1 39 14 V31 L31 39 H13 A2 2 0 0 1 11 37 V14 A2 2 0 0 1 13 12 Z';
function NotesArt({ tone }: { tone: WorkflowTone }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg className="wf-art" viewBox="0 4 50 50" style={{ ['--art' as string]: inkColor(tone) }} aria-hidden>
      <Shine id={id} />
      <g className="wf-art-part" data-part="back"><rect className="wf-art-back wf-art-cut" x="11" y="13" width="28" height="27" rx="2" /></g>
      <g className="wf-art-part" data-part="middle"><rect className="wf-art-middle wf-art-cut" x="11" y="12.5" width="28" height="27" rx="2" /></g>
      <g className="wf-art-part" data-part="front">
        <path className="wf-art-cut" d={SHEET} fill={`url(#${id}-f)`} />
        <path d={SHEET} fill="none" stroke={`url(#${id}-r)`} strokeWidth="0.8" />
        <path className="wf-art-curl" d="M39 31 L31 39 C31.5 35.6 32.4 33.8 33.7 32.9 C35 32 36.6 31.4 39 31 Z" />
      </g>
    </svg>
  );
}

function front(kind: WorkflowShapeKind): ReactNode {
  switch (kind) {
    case 'rect': return <rect x="14" y="15" width="21" height="21" rx="3.5" />;
    case 'circle': return <circle cx="24.5" cy="25.5" r="11" />;
    case 'oval': return <rect x="11" y="19" width="27" height="14" rx="7" />;
    case 'diamond': return <path d="M24.5 13 L37 25.5 L24.5 38 L12 25.5 Z" />;
    case 'triangle': return <path d="M24.5 13 L37 36 H12 Z" />;
    case 'triangleDown': return <path d="M12 15 H37 L24.5 38 Z" />;
    case 'star': return <path d="M24.5 12 L28 21.2 L37.8 21.6 L30.1 27.7 L32.8 37.2 L24.5 31.6 L16.2 37.2 L18.9 27.7 L11.2 21.6 L21 21.2 Z" />;
  }
}
function ShapesArt({ kind, fill }: { kind: WorkflowShapeKind; fill: WorkflowInk }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg className="wf-art" viewBox="0 6 50 50" style={{ ['--art' as string]: inkColor(fill) }} aria-hidden>
      <Shine id={id} />
      <g className="wf-art-part" data-part="back"><rect className="wf-art-back wf-art-cut" x="7" y="18" width="19" height="19" rx="3" /></g>
      <g className="wf-art-part" data-part="middle"><circle className="wf-art-middle wf-art-cut" cx="36" cy="30" r="8.5" /></g>
      <g className="wf-art-part" data-part="front">
        <g className="wf-art-cut" fill={`url(#${id}-f)`}>{front(kind)}</g>
        <g fill="none" stroke={`url(#${id}-r)`} strokeWidth="0.8">{front(kind)}</g>
      </g>
    </svg>
  );
}

/** pencil, notes, shapes and text, for the tool bar */
export function DrawToolButtons({ tool, onTool, disabled }: { tool: Tool; onTool: (t: Tool) => void; disabled: boolean }) {
  const t = useT();
  const style = useToolStyle();
  const art = (label: string, keys: string[], kind: 'draw' | 'note' | 'shape', face: ReactNode) => (
    <Tip label={label} keys={keys}>
      <button type="button" aria-label={label} aria-pressed={tool === kind} disabled={disabled} data-art={kind} onClick={() => onTool(kind)} className="wf-tool wf-art-tool">{face}</button>
    </Tip>
  );
  return (
    <>
      {art(t('workflows.tool.draw'), ['P'], 'draw', <PencilArt ink={style.ink} eraser={style.draw === 'eraser'} />)}
      {art(t('workflows.tool.note'), ['N'], 'note', <NotesArt tone={style.note} />)}
      {art(t('workflows.tool.shape'), ['R'], 'shape', <ShapesArt kind={style.shape} fill={style.fill} />)}
      <Tip label={t('workflows.tool.text')}>
        <button type="button" aria-label={t('workflows.tool.text')} disabled={disabled} onClick={() => onTool('text')} className="wf-tool"><Icon icon={TextType} size={18} /></button>
      </Tip>
    </>
  );
}

function Dot({ ink, on, label, onPick }: { ink: WorkflowInk; on: boolean; label: string; onPick: () => void }) {
  return (
    <Tip label={label}>
      <button type="button" aria-label={label} aria-pressed={on} onClick={onPick} className="wf-tool wf-dot-btn"><Swatch color={inkColor(ink)} /></button>
    </Tip>
  );
}

/** the picked tool's options, over the tool bar */
export function ToolOptions({ tool, onTool, style: at }: { tool: Tool; onTool: (t: Tool) => void; style?: CSSProperties }) {
  const t = useT();
  const style = useToolStyle();
  if (tool !== 'draw' && tool !== 'note' && tool !== 'shape') return null;
  const modes = [
    { mode: 'pen' as const, icon: PenTool, key: 'P' },
    { mode: 'marker' as const, icon: Highlighter, key: 'M' },
    { mode: 'eraser' as const, icon: InkEraser, key: 'E' },
  ];
  const name = (k: WorkflowInk) => t(`workflows.tone.${k}`);
  return (
    <div data-hud role="toolbar" aria-label={t(`workflows.tool.${tool}`)} style={at} className="wf-bar wf-options absolute left-1/2 z-10 -translate-x-1/2">
      {tool === 'draw' ? (
        <>
          {modes.map((m) => (
            <Tip key={m.mode} label={t(`workflows.tool.${m.mode}`)} keys={[m.key]}>
              <button type="button" aria-label={t(`workflows.tool.${m.mode}`)} aria-pressed={style.draw === m.mode} onClick={() => { setToolStyle({ draw: m.mode }); onTool('draw'); }} className="wf-tool wf-opt"><Icon icon={m.icon} size={17} /></button>
            </Tip>
          ))}
          <span className="wf-sep" />
          {INKS.map((k) => <Dot key={k} ink={k} on={style.ink === k} label={t('workflows.tool.inkNamed', { name: name(k) })} onPick={() => { setToolStyle({ ink: k, ...(style.draw === 'eraser' ? { draw: 'pen' as const } : {}) }); }} />)}
        </>
      ) : null}
      {tool === 'note' ? WORKFLOW_TONES.map((k) => <Dot key={k} ink={k} on={style.note === k} label={t('workflows.tool.noteNamed', { name: name(k) })} onPick={() => setToolStyle({ note: k })} />) : null}
      {tool === 'shape' ? (
        <>
          <Menu
            align="start"
            label={t('workflows.tool.fill')}
            items={INKS.map((k) => ({ label: name(k), leading: <Swatch color={inkColor(k)} size={14} />, checked: style.fill === k, radio: true, onSelect: () => setToolStyle({ fill: k }) }))}
            trigger={(p) => (
              <Tip label={t('workflows.tool.fill')}>
                <button {...p} type="button" aria-label={t('workflows.tool.fillNamed', { name: name(style.fill) })} className="wf-tool wf-tool-wide"><Swatch color={inkColor(style.fill)} /><Icon icon={ChevronDown} size={12} className="text-[var(--wf-muted)]" /></button>
              </Tip>
            )}
          />
          <span className="wf-sep" />
          {WORKFLOW_SHAPES.map((k) => (
            <Tip key={k} label={t(`workflows.shape.${k}`)}>
              <button type="button" aria-label={t(`workflows.shape.${k}`)} aria-pressed={style.shape === k} onClick={() => setToolStyle({ shape: k })} className="wf-tool wf-opt"><ShapeGlyph kind={k} size={18} /></button>
            </Tip>
          ))}
        </>
      ) : null}
    </div>
  );
}
