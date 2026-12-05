/**
 * A bot that wears a dot (protocol dots.ts): its body in the bot's colour and a face of parts, acting out one of
 * eight states with CSS alone (dotMotion.css.ts), so a sidebar of them costs no frame loop:
 *   idle       breathes, blinks, its eyes wander
 *   listening  nods along, looking at you
 *   thinking   looks up to one side and squints, sways, three dots rise beside it
 *   writing    looks down and reads from side to side while lines appear
 *   success    happy eyes, hops, sparkles
 *   alert      eyes wide and brows up, a jolt, an orange badge
 *   error      worried brows, shakes its head, a red badge
 *   asleep     eyes shut, slow deep breaths, z's float up
 * The state changes the face too (dotFace): the person's pick is the base, and each state adjusts it. `lively` dots
 * also play a little act now and then while idle (a wink, a glance, a hop...).
 */
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import type { DotBrows, DotEyes, DotLook, DotMouth, DotState } from '@appubot/protocol';
import { DOT_DARK, DOT_LIGHT, dotBody, dotInk, luminance } from './geometry';
import { DOT_MOTION_CSS } from './dotMotion';
import { cn } from '../cn';

if (typeof document !== 'undefined' && !document.getElementById('ab-dot-motion')) {
  const el = document.createElement('style');
  el.id = 'ab-dot-motion';
  el.textContent = DOT_MOTION_CSS;
  document.head.append(el);
}

/** eyes that are shut or squeezed: a state that needs them open shows dots instead */
const CLOSED: readonly DotEyes[] = ['happy', 'dashes', 'slashes', 'squint'];

/** a little act a lively dot plays while idle, and the face it makes */
export type DotAct = 'wink' | 'glance' | 'hop' | 'nod' | 'beam' | 'wiggle';
const ACTS: readonly DotAct[] = ['wink', 'glance', 'hop', 'nod', 'beam', 'wiggle', 'glance'];

/** The face a state makes from the person's pick. */
export function dotFace(look: Pick<DotLook, 'eyes' | 'brows' | 'mouth'>, state: DotState, act?: DotAct | null): { eyes: DotEyes; brows: DotBrows; mouth: DotMouth; lift: number } {
  const { eyes, brows, mouth } = look;
  const open = CLOSED.includes(eyes) ? 'dots' : eyes;
  switch (state) {
    case 'thinking': return { eyes, brows: brows === 'none' ? 'skeptical' : brows, mouth: mouth === 'none' ? 'none' : 'neutral', lift: 0 };
    case 'success': return { eyes: 'happy', brows: brows === 'angry' ? 'straight' : brows, mouth: mouth === 'none' ? 'none' : 'open', lift: -0.03 };
    case 'alert': return { eyes: open, brows: brows === 'none' ? 'none' : 'straight', mouth: mouth === 'none' ? 'none' : 'o', lift: -0.07 };
    case 'error': return { eyes: open === 'toon' || open === 'dots' || open === 'rings' || open === 'pills' ? open : 'dots', brows: 'worried', mouth: mouth === 'none' ? 'none' : 'neutral', lift: 0.02 };
    case 'asleep': return { eyes: 'dashes', brows: 'none', mouth: mouth === 'none' ? 'none' : 'o', lift: 0.04 };
    default:
      if (act === 'wink') return { eyes: 'wink', brows, mouth, lift: 0 };
      if (act === 'beam') return { eyes: 'happy', brows, mouth: mouth === 'none' ? 'none' : 'smile', lift: 0 };
      return { eyes, brows, mouth, lift: 0 };
  }
}

/** where the eyes sit apart, as a share of the face, for each kind */
const GAP: Record<DotEyes, number> = { toon: 0.3, pills: 0.26, dots: 0.3, rings: 0.34, happy: 0.34, plus: 0.36, dashes: 0.3, slashes: 0.32, squint: 0.32, wink: 0.3 };

function Eye({ kind, side, e, ink, light }: { kind: DotEyes; side: -1 | 1; e: number; ink: string; light: boolean }) {
  const w = Math.max(e * 0.07, 1.4);
  const stroke = { stroke: ink, strokeWidth: w, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, fill: 'none' };
  switch (kind) {
    case 'toon':
      return (
        <>
          <ellipse rx={e * 0.2} ry={e * 0.25} fill={DOT_LIGHT} stroke={light ? DOT_DARK : 'none'} strokeOpacity={0.18} strokeWidth={w * 0.6} />
          <circle cx={e * 0.035} cy={e * 0.04} r={e * 0.115} fill={DOT_DARK} />
        </>
      );
    case 'pills': return <rect x={-e * 0.075} y={-e * 0.17} width={e * 0.15} height={e * 0.34} rx={e * 0.075} fill={ink} />;
    case 'dots': return <circle r={e * 0.1} fill={ink} />;
    case 'rings': return <circle r={e * 0.12} {...stroke} />;
    case 'happy': return <path d={`M${-e * 0.13} ${e * 0.05}Q0 ${-e * 0.16} ${e * 0.13} ${e * 0.05}`} {...stroke} />;
    case 'plus': return <path d={`M${-e * 0.11} 0H${e * 0.11}M0 ${-e * 0.11}V${e * 0.11}`} {...stroke} />;
    case 'dashes': return <path d={`M${-e * 0.13} 0H${e * 0.13}`} {...stroke} strokeWidth={w * 1.1} />;
    case 'slashes': return <path d={`M${-e * 0.08} ${e * 0.12}L${e * 0.08} ${-e * 0.12}`} {...stroke} />;
    case 'squint': return <path d={`M${-side * e * 0.09} ${-e * 0.1}L${side * e * 0.08} 0L${-side * e * 0.09} ${e * 0.1}`} {...stroke} />;
    case 'wink': return side < 0 ? <circle r={e * 0.1} fill={ink} /> : <path d={`M${-e * 0.13} ${e * 0.04}Q0 ${-e * 0.14} ${e * 0.13} ${e * 0.04}`} {...stroke} />;
  }
}

function Brow({ kind, side, e, ink, y }: { kind: DotBrows; side: -1 | 1; e: number; ink: string; y: number }) {
  if (kind === 'none') return null;
  const L = e * 0.13, w = Math.max(e * 0.065, 1.3);
  // `inner` is the end toward the other eye; up is negative
  let outer = 0, inner = 0;
  if (kind === 'angry') { outer = -e * 0.05; inner = e * 0.045; }
  if (kind === 'worried') { outer = e * 0.04; inner = -e * 0.05; }
  if (kind === 'skeptical') { if (side > 0) { outer = -e * 0.09; inner = -e * 0.03; } else { outer = e * 0.02; inner = e * 0.02; } }
  const xo = -side * L, xi = side * L;
  return <path d={`M${xo} ${y + outer}L${xi} ${y + inner}`} stroke={ink} strokeWidth={w} strokeLinecap="round" fill="none" />;
}

function Mouth({ kind, F, ink }: { kind: DotMouth; F: number; ink: string }) {
  const W = F * 0.15, y = F * 0.34, w = Math.max(F * 0.06, 1.3);
  const stroke = { stroke: ink, strokeWidth: w, strokeLinecap: 'round' as const, fill: 'none' };
  switch (kind) {
    case 'none': return null;
    case 'smile': return <path d={`M${-W} ${y}Q0 ${y + W * 0.95} ${W} ${y}`} {...stroke} />;
    case 'open': return <path d={`M${-W * 0.9} ${y}Q0 ${y + W * 1.7} ${W * 0.9} ${y}Z`} fill={ink} stroke={ink} strokeWidth={w * 0.6} strokeLinejoin="round" />;
    case 'o': return <ellipse cy={y + F * 0.02} rx={F * 0.055} ry={F * 0.065} {...stroke} />;
    case 'neutral': return <path d={`M${-W * 0.75} ${y + F * 0.02}H${W * 0.75}`} {...stroke} />;
  }
}

/** A small four-pointed sparkle. */
const sparkle = (x: number, y: number, r: number) => `M${x} ${y - r}Q${x + r * 0.22} ${y - r * 0.22} ${x + r} ${y}Q${x + r * 0.22} ${y + r * 0.22} ${x} ${y + r}Q${x - r * 0.22} ${y + r * 0.22} ${x - r} ${y}Q${x - r * 0.22} ${y - r * 0.22} ${x} ${y - r}Z`;

/** A stable small number from a string, to offset each dot's loops. */
const seedOf = (s: string) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); };

export function DotAvatar({ look, color, size = 32, state = 'idle', still, seed = '', className, style }: {
  look: DotLook;
  color: string;
  /** px */
  size?: number;
  state?: DotState;
  /** no motion at all */
  still?: boolean;
  /** offsets its loops, so dots side by side don't blink together */
  seed?: string;
  className?: string;
  style?: CSSProperties;
}) {
  const [act, setAct] = useState<DotAct | null>(null);
  const lively = look.moves === 'lively' && state === 'idle' && !still && size >= 20;
  // a lively dot plays a little act every 5 to 13 s while idle
  useEffect(() => {
    if (!lively) { setAct(null); return; }
    let t = 0;
    let end = 0;
    const next = () => {
      t = window.setTimeout(() => {
        if (document.visibilityState === 'visible') {
          setAct(ACTS[Math.floor(Math.random() * ACTS.length)]!);
          end = window.setTimeout(() => setAct(null), 1700);
        }
        next();
      }, 5000 + Math.random() * 8000);
    };
    next();
    return () => { clearTimeout(t); clearTimeout(end); };
  }, [lively]);

  const body = dotBody(look.shape);
  const ink = dotInk(look.ink, color);
  const light = luminance(color) > 0.72;
  const face = dotFace(look, state, act);
  const F = 40 * body.face.s;
  const e = F * (look.size / 100);
  const ex = F * GAP[face.eyes] * (look.gap / 100);
  const fy = body.face.y + (look.height / 100) * 40 + face.lift * F;
  const browY = -e * (face.eyes === 'toon' ? 0.4 : 0.3);
  const s = useMemo(() => seedOf(seed), [seed]);
  const extras = size >= 22;
  const vars = { '--dd': `${-(s % 4000)}ms`, ...style } as CSSProperties;
  return (
    <svg
      viewBox="-60 -60 120 120"
      width={size}
      height={size}
      className={cn('ab-dot shrink-0', className)}
      data-state={state}
      data-act={act ?? undefined}
      data-still={still || undefined}
      style={vars}
      aria-hidden
    >
      <g className="d-hop">
        <g className="d-sway">
          <g className="d-breathe">
            <g transform={look.scale && look.scale !== 100 ? `scale(${(look.scale / 100).toFixed(3)})` : undefined}>
            {body.handle ? <path d={body.handle} fill="none" stroke={color} strokeWidth={6} strokeLinecap="round" /> : null}
            <path d={body.d} fill={color} />
            <g transform={`translate(0 ${fy.toFixed(2)}) rotate(${look.tilt})`}>
              <g className="d-look">
                {([-1, 1] as const).map((side) => (
                  <g key={side} transform={`translate(${(side * ex).toFixed(2)} 0)`}>
                    <g className="d-eye"><Eye kind={face.eyes} side={side} e={e} ink={ink} light={light} /></g>
                    <g className="d-brow"><Brow kind={face.brows} side={side} e={e} ink={ink} y={browY} /></g>
                  </g>
                ))}
                <Mouth kind={face.mouth} F={F} ink={ink} />
              </g>
            </g>
            </g>
          </g>
        </g>
        {extras && state === 'thinking' ? (
          <g className="d-bubble" fill="currentColor">
            <circle cx={30} cy={-40} r={3} /><circle cx={39} cy={-47} r={3.6} /><circle cx={49} cy={-53} r={4.3} />
          </g>
        ) : null}
        {extras && state === 'writing' ? (
          <g className="d-lines" fill="currentColor">
            <rect x={36} y={30} width={18} height={3.4} rx={1.7} /><rect x={36} y={37} width={14} height={3.4} rx={1.7} /><rect x={36} y={44} width={16} height={3.4} rx={1.7} />
          </g>
        ) : null}
        {extras && (state === 'success' || act === 'beam') ? (
          <g className="d-sparks" fill="#FFC20E">
            <path d={sparkle(-40, -36, 6)} /><path d={sparkle(42, -30, 5)} /><path d={sparkle(46, 12, 4)} />
          </g>
        ) : null}
        {extras && state === 'asleep' ? (
          <g className="d-zzz" fill="currentColor" fontWeight={800} fontFamily="ui-rounded, system-ui, sans-serif">
            <text x={30} y={-30} fontSize={11}>z</text><text x={38} y={-40} fontSize={14}>z</text><text x={47} y={-51} fontSize={17}>z</text>
          </g>
        ) : null}
      </g>
      {state === 'alert' || state === 'error' ? (
        <g className="d-badge" transform={`translate(34 ${Math.max(body.top + 6, -44)})`}>
          <circle r={10} fill="var(--ab-coat-solid,var(--ab-bg))" />
          <circle r={7.5} fill={state === 'alert' ? '#FFA42B' : '#F2545B'} />
          {state === 'alert'
            ? <path d="M0 -3.6V0.6M0 3.4V3.5" stroke="#fff" strokeWidth={2.2} strokeLinecap="round" />
            : <path d="M-2.6 -2.6L2.6 2.6M2.6 -2.6L-2.6 2.6" stroke="#fff" strokeWidth={2} strokeLinecap="round" />}
        </g>
      ) : null}
    </svg>
  );
}
