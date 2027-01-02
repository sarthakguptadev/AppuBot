/**
 * Hey Appu's drawings on the screen (`?view=draw&displayId=<id>`): one see-through page over a whole display, drawn by
 * main's electron/drawLayer.ts while Hey Appu is on. It hears the session's `heyAppu.draw` events for its display,
 * keeps what drawModel.ts lets through, and draws boxes, ellipses, circles, lines, arrows, strokes, step badges,
 * labels, cards, words, ink and answer cards. Clicks go through everywhere but a drawing's line and its words' bodies
 * (`appubot:drawHit`): a click there takes the drawing away, a right-click offers Erase and Erase all, and the session
 * hears both (`heyAppu.drawn`). Every drawn word carries AppuBot's mark.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from 'motion/react';
import { HeyAppuDrawEventSchema, type HeyAppuDrawEvent, type HeyAppuDrawFeedback } from '@appubot/protocol';
import { Logo } from '../../../components/ui';
import { InkEraser, Trash2 } from '../../../components/ui/icons';
import { MenuPanel, type MenuItems } from '../../../components/ui/Menu';
import { placeAt } from '../../../components/ui/contextMenuEvents';
import { useGatewayBoot } from '../../../lib/boot';
import { initGateway, rpc } from '../../../lib/gateway';
import { t, useT } from '../../../lib/i18n';
import { EASE_OUT } from '../../../lib/motion';
import { native } from '../../../lib/native';
import { useThemeSync } from '../../../lib/theme';
import { ChatMarkdown } from '../../chat/Markdown';
import {
  STEP_RADIUS, arrowGeometry, dismiss, drawEvent, hitAt, initialDraw, inkDuration, inkOn, inkPoints, labelPlace, lineWidth, shiftDrawing,
  sideRect, smoothPath, wordsOf, type DrawItem, type DrawState, type Drawable, type LabelSide, type Point, type Rect,
} from './drawModel';
import '../floating.css';
import './draw.css';

/** an outline's draw-in (ms) */
const OUTLINE_MS = 320;
/** an answer with no place: under the top of the screen, in its middle */
const ANSWER_TOP = 56;
const ANSWER_WIDTH = 380;

const MOCK = import.meta.env.DEV || import.meta.env.VITE_APPUBOT_MOCK === '1';

function pageZoom(): number {
  if (import.meta.env.VITE_APPUBOT_MOCK === '1' || !window.innerWidth) return 1;
  const z = window.outerWidth / window.innerWidth;
  return Number.isFinite(z) && z > 0.25 && z < 5 ? z : 1;
}

/** the session's screen points to this page's: the window sits on its display's top-left (the browser preview: at 0, 0) */
const origin = (demo: boolean): Point => (demo ? { x: 0, y: 0 } : { x: window.screenX, y: window.screenY });

const tell = (feedback: HeyAppuDrawFeedback) => { void rpc('heyAppu.drawn', feedback).catch(() => undefined); };

/** A path that draws itself in: `ms` long, after `delay`; ink goes at an even pace. */
function Line({ d, width, ms = OUTLINE_MS, delay = 0, even, halo = true, className, fill }: { d: string; width: number; ms?: number; delay?: number; even?: boolean; halo?: boolean; className?: string; fill?: string }) {
  const style = { '--draw-ms': `${ms}ms`, '--draw-delay': `${delay}ms`, ...(even ? { '--draw-ease': 'linear' } : {}) } as CSSProperties;
  return (
    <>
      {halo ? <path d={d} pathLength={1} className="draw-line draw-halo" style={style} strokeWidth={width + 4} fill="none" /> : null}
      <path d={d} pathLength={1} className={`draw-line ${className ?? ''}`} style={style} strokeWidth={width} fill={fill ?? 'none'} />
    </>
  );
}

const rectPath = (r: Rect) => {
  const k = Math.min(10, r.w / 4, r.h / 4);
  return `M${r.x + k} ${r.y} H${r.x + r.w - k} Q${r.x + r.w} ${r.y} ${r.x + r.w} ${r.y + k} V${r.y + r.h - k} Q${r.x + r.w} ${r.y + r.h} ${r.x + r.w - k} ${r.y + r.h} H${r.x + k} Q${r.x} ${r.y + r.h} ${r.x} ${r.y + r.h - k} V${r.y + k} Q${r.x} ${r.y} ${r.x + k} ${r.y} Z`;
};
const ellipsePath = (cx: number, cy: number, rx: number, ry: number) =>
  `M${cx} ${cy - ry} A${rx} ${ry} 0 1 1 ${cx} ${cy + ry} A${rx} ${ry} 0 1 1 ${cx} ${cy - ry} Z`;

/** The lines of one drawing, in an SVG over the whole page. */
function Lines({ d }: { d: Drawable }) {
  const w = lineWidth(d);
  let body: ReactNode = null;
  switch (d.shape) {
    case 'box': body = <Line d={rectPath(d.at as Rect)} width={w} />; break;
    case 'ellipse': { const r = d.at as Rect; body = <Line d={ellipsePath(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2)} width={w} />; break; }
    case 'circle': { const c = d.at as Point & { r: number }; body = <Line d={ellipsePath(c.x, c.y, c.r, c.r)} width={w} />; break; }
    case 'line': body = <Line d={`M${d.from.x} ${d.from.y} L${d.to.x} ${d.to.y}`} width={w} />; break;
    case 'arrow': {
      const a = d.at as { from: Point; to: Point };
      const g = arrowGeometry(a.from, a.to, d.options?.straight, w);
      body = (
        <>
          <Line d={g.path} width={w} />
          <Line d={`M${g.head[0].x} ${g.head[0].y} L${a.to.x} ${a.to.y} L${g.head[1].x} ${g.head[1].y}`} width={w} ms={140} delay={OUTLINE_MS - 40} />
        </>
      );
      break;
    }
    case 'stroke': body = <Line d={smoothPath(d.points)} width={w} ms={Math.max(OUTLINE_MS, d.points.length * 12)} />; break;
    case 'pen': body = <Line d={smoothPath(inkPoints(d.from, d.moves))} width={w} ms={inkDuration(d)} even />; break;
    case 'marker': body = <Line d={smoothPath(inkPoints(d.from, d.moves))} width={w} ms={inkDuration(d)} even halo={false} className="draw-marker" />; break;
    case 'step': {
      const p = d.at as Point;
      body = (
        <g className="draw-pop" style={{ transformOrigin: `${p.x}px ${p.y}px` }}>
          <circle cx={p.x} cy={p.y} r={STEP_RADIUS + 2} className="draw-step-ring" />
          <circle cx={p.x} cy={p.y} r={STEP_RADIUS} className="draw-step" />
          <text x={p.x} y={p.y} dy="0.36em" textAnchor="middle" className="draw-step-n" style={{ fill: d.options?.color ? inkOn(d.options.color) : undefined }}>{d.n}</text>
        </g>
      );
      break;
    }
    default: return null;
  }
  return <svg className="draw-svg" aria-hidden>{body}</svg>;
}

/** Words on the screen: put on their side of a point, kept inside the page, and measured for the hit test. */
function Body({ id, place, kind, children }: { id: string; place: { x: number; y: number; side: LabelSide }; kind: 'pill' | 'card' | 'text' | 'answer'; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const r = sideRect(place, el.offsetWidth, el.offsetHeight);
      const left = Math.max(8, Math.min(r.x, window.innerWidth - r.w - 8));
      const top = Math.max(8, Math.min(r.y, window.innerHeight - r.h - 8));
      setAt((was) => (was && was.left === left && was.top === top ? was : { left, top }));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [place.x, place.y, place.side]);
  return (
    <div ref={ref} data-body={id} className={`draw-body draw-${kind}`} style={at ? { left: at.left, top: at.top } : { left: 0, top: 0, visibility: 'hidden' }}>
      {children}
    </div>
  );
}

const Mark = ({ size = 14 }: { size?: number }) => <Logo size={size} className="draw-mark" />;

/** One drawing: its lines, and its words with the mark. */
function Drawing({ item, hover }: { item: DrawItem; hover: boolean }) {
  const d = item.drawing;
  const words = wordsOf(d);
  const place = labelPlace(d) ?? (d.shape === 'answer' ? { x: (window.innerWidth - ANSWER_WIDTH) / 2, y: ANSWER_TOP, side: 'corner' as const } : null);
  const ink = d.options?.color;
  const style = (ink ? { '--draw-ink': ink } : {}) as CSSProperties;
  let body: ReactNode = null;
  if (words && place) {
    if (d.shape === 'card') body = <Body id={item.id} place={place} kind="card"><Mark size={16} /><span className="draw-card-text">{words}</span></Body>;
    else if (d.shape === 'text') body = <Body id={item.id} place={place} kind="text"><Mark size={14} /><span>{words}</span></Body>;
    else if (d.shape === 'answer') body = <Body id={item.id} place={place} kind="answer"><Mark size={18} /><ChatMarkdown text={words} className="draw-answer-md" /></Body>;
    else body = <Body id={item.id} place={place} kind="pill"><Mark /><span className="draw-pill-text">{words}</span></Body>;
  }
  return (
    <motion.div
      className="draw-item"
      data-shape={d.shape}
      data-hover={hover || undefined}
      style={style}
      exit={{ opacity: 0, transition: { duration: 0.16, ease: EASE_OUT } }}
    >
      <Lines d={d} />
      {body}
    </motion.div>
  );
}

export function DrawApp() {
  useT();
  useGatewayBoot();
  useThemeSync();
  const query = useMemo(() => new URLSearchParams(location.search), []);
  const displayId = Number(query.get('displayId') ?? 0);
  const demo = MOCK ? query.get('drawdemo') : null;
  useEffect(() => { document.documentElement.dataset.view = 'draw'; document.title = t('floating.draw.title'); }, []);
  const [zoom, setZoom] = useState(pageZoom);
  useEffect(() => {
    const on = () => setZoom(pageZoom());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const reduced = useReducedMotion() ?? false;

  const [draw, setDraw] = useState<DrawState>(initialDraw);
  const drawRef = useRef(draw);
  const commit = useCallback((next: DrawState) => { drawRef.current = next; setDraw(next); }, []);

  const onEvent = useCallback((raw: unknown) => {
    const parsed = HeyAppuDrawEventSchema.safeParse(raw);
    if (!parsed.success) return;
    let ev: HeyAppuDrawEvent = parsed.data;
    if (ev.op === 'add') {
      if (ev.displayId !== displayId) return;
      const o = origin(!!demo);
      ev = { ...ev, drawing: shiftDrawing(ev.drawing, -o.x, -o.y), secure: ev.secure?.map((r) => ({ ...r, x: r.x - o.x, y: r.y - o.y })) };
    }
    const r = drawEvent(drawRef.current, ev, { now: Date.now() });
    if (r.refused && ev.op === 'add') {
      if (MOCK) console.info('[draw] refused', ev.id, r.refused);
      tell({ kind: 'refused', ids: [ev.id] });
    }
    commit(r.state);
  }, [displayId, demo, commit]);

  useEffect(() => {
    let off: (() => void) | undefined;
    let alive = true;
    void initGateway().then((g) => {
      if (!alive) return;
      off = g.onAny((event, payload) => { if (event === 'heyAppu.draw') onEvent(payload); });
      if (demo) void import('../../../dev/drawDemo').then((m) => { if (alive) m.playDrawDemo(demo, displayId); });
    });
    return () => { alive = false; off?.(); };
  }, [onEvent, demo, displayId]);

  const items = draw.items;
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const shown = items.length > 0 || !!menu;
  useEffect(() => { native().floatShow(shown); }, [shown]);

  /** the measured bodies (labels, cards, answers), in screen points */
  const bodies = useCallback((): Map<string, Rect[]> => {
    const z = zoomRef.current;
    const out = new Map<string, Rect[]>();
    document.querySelectorAll<HTMLElement>('[data-body]').forEach((el) => {
      const r = el.getBoundingClientRect();
      const id = el.dataset.body!;
      out.set(id, [...(out.get(id) ?? []), { x: r.left * z, y: r.top * z, w: r.width * z, h: r.height * z }]);
    });
    return out;
  }, []);
  const under = useCallback((p: Point) => hitAt(drawRef.current.items, p, bodies()), [bodies]);

  const hit = useRef(false);
  const [hover, setHover] = useState<string | undefined>();
  const menuOpen = useRef(false);
  menuOpen.current = !!menu;
  const pointer = useCallback((p: Point) => {
    const id = under(p);
    setHover(id);
    const on = menuOpen.current || (!!id && drawRef.current.items.length > 0);
    if (on !== hit.current) { hit.current = on; native().drawHit(on); }
  }, [under]);

  const take = useCallback((ids: string[], kind: 'dismissed' | 'cleared') => {
    if (!ids.length) return;
    commit(dismiss(drawRef.current, ids).state);
    tell({ kind, ids });
  }, [commit]);

  useEffect(() => {
    const at = (e: MouseEvent): Point => ({ x: e.clientX * zoomRef.current, y: e.clientY * zoomRef.current });
    const move = (e: MouseEvent) => pointer(at(e));
    const leave = () => pointer({ x: -1e4, y: -1e4 });
    const click = (e: MouseEvent) => {
      if (e.button !== 0 || menuOpen.current) return;
      if (e.target instanceof Element && e.target.closest('button, [role="menu"]')) return;
      if (!window.getSelection()?.isCollapsed) return;
      const id = under(at(e));
      if (id) take([id], 'dismissed');
    };
    const context = (e: MouseEvent) => {
      e.preventDefault();
      const id = under(at(e));
      if (id) setMenu({ x: e.clientX, y: e.clientY, id });
    };
    document.addEventListener('mousemove', move);
    document.documentElement.addEventListener('mouseleave', leave);
    document.addEventListener('click', click);
    document.addEventListener('contextmenu', context);
    const off = native().onDrawPointer(pointer);
    return () => {
      document.removeEventListener('mousemove', move);
      document.documentElement.removeEventListener('mouseleave', leave);
      document.removeEventListener('click', click);
      document.removeEventListener('contextmenu', context);
      off();
    };
  }, [pointer, under, take]);

  // a drawing that leaves (erased, replaced, timed out) takes its hover and the window's clicks with it
  useEffect(() => {
    if (hover && !items.some((i) => i.id === hover)) setHover(undefined);
    if (!items.length && !menu && hit.current) { hit.current = false; native().drawHit(false); }
  }, [items, hover, menu]);

  const closeMenu = useCallback(() => { setMenu(null); }, []);
  const menuItems = useMemo((): MenuItems => (menu ? [
    { label: t('floating.draw.erase'), icon: InkEraser, onSelect: () => take([menu.id], 'dismissed') },
    { label: t('floating.draw.eraseAll'), icon: Trash2, onSelect: () => take(drawRef.current.items.map((i) => i.id), 'cleared') },
  ] : []), [menu, take]);
  const place = useCallback((w: number, h: number) => placeAt(menu?.x ?? 0, menu?.y ?? 0, w, h, window.innerWidth, window.innerHeight), [menu]);

  return (
    <MotionConfig reducedMotion="user">
      <div className="draw-layer" data-still={reduced || undefined} style={{ zoom: 1 / zoom }}>
        <AnimatePresence>
          {items.map((item) => <Drawing key={`${item.id}:${item.seq}`} item={item} hover={hover === item.id} />)}
        </AnimatePresence>
      </div>
      {menu ? <MenuPanel items={menuItems} place={place} onClose={closeMenu} /> : null}
    </MotionConfig>
  );
}
