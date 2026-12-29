// The bars over the board: the tools (pick, pan, search, add a step) at the bottom, the zoom bar at the bottom left (zoom, fit,
// tidy, the minimap) and the minimap; and the run controls in the page's top bar (progress, Paused, history, run).
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { isLiveRun, type WorkflowRun, type WorkflowText } from '@appubot/protocol';
import { AlertCircle, History, MapIcon, Minus, MousePointer2, OpenHand, PauseCircle, Play, Plus, FitView, Search, Square, Tidy, X } from '../../components/ui/icons';
import { Icon, Kbd, Menu, Spinner, StatusOrb, Tooltip, cn, type MenuItems } from '../../components/ui';
import { IS_MAC, shortcut } from '../../lib/platform';
import { useT } from '../../lib/i18n';
import { DRAG_SLOP, ZOOM_MAX, ZOOM_MIN, ZOOM_PRESETS, type Box, type Camera, type Point } from './geometry';
import type { BoardDoc } from './boardOps';
import { MINIMAP, minimapLayout } from './minimap';
import { inkColor } from './tones';
import type { Tool } from './Board';
import { RunLog } from './RunLog';
import { runFocus, runProgress } from './runTone';
import { DrawToolButtons, ToolOptions } from './DrawTools';

const MOD = IS_MAC ? '⌘' : 'Ctrl';

/** a tooltip with the control's name and its keys */
export function Tip({ label, keys, side, children }: { label: string; keys?: string[]; side?: 'top' | 'bottom'; children: React.ReactElement<Parameters<typeof Tooltip>[0]['children']['props']> }) {
  return (
    <Tooltip side={side} label={keys?.length ? <span className="flex items-center gap-1.5">{label}{keys.map((k) => <Kbd key={k}>{k}</Kbd>)}</span> : label}>
      {children}
    </Tooltip>
  );
}

function Bar({ children, className, style, mark }: { children: ReactNode; className?: string; style?: CSSProperties; mark?: 'tools' | 'zoom' }) {
  return <div data-hud data-wf-tools={mark === 'tools' ? '' : undefined} data-wf-zoom={mark === 'zoom' ? '' : undefined} style={style} className={cn('wf-bar absolute z-10', className)}>{children}</div>;
}

function ToolButton({ label, keys, icon, on, onClick, disabled, side = 'top' }: { label: string; keys?: string[]; icon: typeof Play; on?: boolean; onClick: () => void; disabled?: boolean; side?: 'top' | 'bottom' }) {
  return (
    <Tip label={label} keys={keys} side={side}>
      <button type="button" aria-label={label} aria-pressed={on} disabled={disabled} onClick={onClick} className="wf-tool"><Icon icon={icon} size={18} /></button>
    </Tip>
  );
}

/** the tools at the bottom: pick, pan, the drawing tools, search, and add a step; over them, the drawing tool's options */
export function ToolBar({ tool, onTool, onSearch, onAdd, compact, readOnly, shift = 0 }: { tool: Tool; onTool: (t: Tool) => void; onSearch: () => void; onAdd: () => void; compact: boolean; readOnly: boolean; /** moved sideways to make room (the workflow chat) */ shift?: number }) {
  const t = useT();
  const moved = shift ? { translate: `calc(-50% + ${shift}px) 0` } : undefined;
  return (
    <>
    {!readOnly ? <ToolOptions tool={tool} onTool={onTool} style={moved} /> : null}
    <Bar mark="tools" style={moved} className="wf-tools bottom-2.5 left-1/2 -translate-x-1/2">
      <ToolButton label={t('workflows.tool.select')} keys={['V']} icon={MousePointer2} on={tool === 'select'} onClick={() => onTool('select')} />
      <ToolButton label={t('workflows.tool.pan')} keys={['H']} icon={OpenHand} on={tool === 'pan'} onClick={() => onTool('pan')} />
      <span className="wf-sep" />
      <DrawToolButtons tool={tool} onTool={onTool} disabled={readOnly} />
      <span className="wf-sep" />
      <ToolButton label={t('workflows.search')} keys={[MOD, 'F']} icon={Search} onClick={onSearch} />
      <span className="wf-sep" />
      <button type="button" aria-label={t('workflows.addStep')} disabled={readOnly} onClick={onAdd} className={cn('wf-cta h-control text-copy', compact ? 'w-control' : 'px-3.5')}>
        <Icon icon={Plus} size={16} />{compact ? null : t('workflows.addStep')}
      </button>
    </Bar>
    </>
  );
}

/** a small ring filling as a run's steps settle */
function ProgressRing({ done, total, label }: { done: number; total: number; label: string }) {
  const r = 7;
  const c = 2 * Math.PI * r;
  const f = total ? done / total : 0;
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
      <circle cx="8" cy="8" r={r} fill="none" stroke="color-mix(in srgb, var(--wf-fg) 14%, transparent)" strokeWidth="2" />
      <circle className="wf-ring-fill" cx="8" cy="8" r={r} fill="none" stroke="var(--wf-fg)" strokeWidth="2" strokeDasharray={c} strokeDashoffset={c * (1 - f)} strokeLinecap="round" transform="rotate(-90 8 8)" />
    </svg>
  );
}

/** when a run started: today and the time, else the day and the time */
export function runTime(t: ReturnType<typeof useT>, ms: number, now = Date.now()): string {
  const d = new Date(ms);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (new Date(now).toDateString() === d.toDateString()) return t('workflows.todayAt', { time });
  return t('workflows.dayAt', { day: d.toLocaleDateString([], { day: 'numeric', month: 'short' }), time });
}
const took = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))}s` : `${Math.round(ms / 60_000)}m`);

/**
 * The run controls in the page's top bar: the past run on screen (with a way back to the latest results), Paused and
 * its play, the step the run is at (where it waits on someone, failed, or is going; a click shows it on the board),
 * then the history of runs, and Run workflow; while a run goes, the runs open, its progress and Stop instead.
 */
export function RunControls({ runs, current, viewing, paused, canRun, older, onRun, onStop, onStopAll, onView, onResume, onOlder, onShowStep }: {
  runs: WorkflowRun[];
  /** the run the board shows */
  current?: WorkflowRun;
  /** a run other than the latest is on screen */
  viewing: boolean;
  paused: boolean;
  canRun: boolean;
  /** older runs are still to load */
  older: boolean;
  onRun: () => void;
  onStop: (runId: string) => void;
  /** every open run stopped, the queued ones too */
  onStopAll: (runIds: string[]) => void;
  onView: (runId: string | null) => void;
  /** absent: the workflow can't be changed here, so it shows paused without Resume */
  onResume?: () => void;
  onOlder: () => void;
  onShowStep: (nodeId: string) => void;
}) {
  const t = useT();
  const real = runs.filter((r) => !r.dryRun);
  const open = real.filter(isLiveRun);
  const past = real.filter((r) => !isLiveRun(r));
  const going = viewing && current && isLiveRun(current) ? current : (open.find((r) => r.status !== 'queued') ?? open[0]);
  // Run and Stop morph into each other when a run starts or ends, never when the page (another tab's) first shows them
  const mode = going ? 'stop' : canRun ? 'run' : 'none';
  const was = useRef(mode);
  const [morphed, setMorphed] = useState<string | null>(null);
  useLayoutEffect(() => { if (was.current !== mode) { was.current = mode; setMorphed(mode); } }, [mode]);
  const morph = (m: string) => (morphed === m ? 'wf-morph' : undefined);
  const focusRun = going ?? (viewing ? undefined : current && !current.dryRun ? current : real[0]);
  const focus = focusRun ? runFocus(focusRun) : undefined;
  const progress = going ? runProgress(going) : { done: 0, total: 0 };
  const name = (i: number) => { const n = focusRun?.nodes[i]; return n?.name?.trim() || (n ? t(`workflows.kind.${n.kind}`) : ''); };
  const outcome = (r: WorkflowRun) => {
    const time = took((r.endedAt ?? Date.now()) - (r.startedAt ?? r.createdAt));
    return r.status === 'failed' ? t('workflows.failedAfter', { time }) : r.status === 'stopped' || r.status === 'declined' ? t('workflows.stoppedAfter', { time }) : time;
  };
  const history: MenuItems = [
    { label: t('workflows.latestResults'), checked: !viewing, onSelect: () => onView(null) },
    'separator',
    ...past.map((r) => ({ label: t('workflows.run.n', { n: r.number }), hint: `${runTime(t, r.startedAt ?? r.createdAt)} · ${outcome(r)}`, checked: viewing && current?.id === r.id, current: viewing && current?.id === r.id, onSelect: () => onView(r.id) })),
    ...(older ? ['separator' as const, { label: t('workflows.olderRuns'), stay: true, onSelect: onOlder }] : []),
  ];
  return (
    <div className="wf-controls no-drag flex items-center gap-1">
      {viewing && current ? (
        <span className="wf-status">
          <Icon icon={History} size={16} className="text-[var(--wf-muted)]" />
          <span className="text-[var(--wf-fg)]">{t('workflows.run.n', { n: current.number })}</span>
          <span className="text-[var(--wf-muted)]">{runTime(t, current.startedAt ?? current.createdAt)}</span>
          <Tip label={t('workflows.backToLatest')} side="bottom"><button type="button" aria-label={t('workflows.backToLatest')} onClick={() => onView(null)} className="wf-top-icon -me-1.5"><Icon icon={X} size={15} /></button></Tip>
        </span>
      ) : null}
      {paused ? (
        <span className="wf-paused flex items-center gap-1">
          <span className="wf-paused-label flex h-control-sm items-center gap-1.5 px-2 text-copy text-[var(--wf-fg)]"><Icon icon={PauseCircle} size={16} className="text-[var(--wf-muted)]" /><span>{t('workflows.paused')}</span></span>
          {onResume ? <Tip label={t('workflows.resume')} side="bottom"><button type="button" aria-label={t('workflows.resume')} onClick={onResume} className="wf-top-icon"><Icon icon={Play} size={17} /></button></Tip> : null}
        </span>
      ) : null}
      {focus && focusRun ? (
        <button type="button" className="wf-status wf-step" data-tone={focus.status} onClick={() => onShowStep(focusRun.nodes[focus.index]!.id)}>
          {focus.status === 'failed' ? <Icon icon={AlertCircle} size={16} /> : <StatusOrb state={focus.status === 'running' ? 'working' : 'waiting'} size={14} />}
          <span className="min-w-0 truncate">
            {focus.status === 'approval' ? t('workflows.waitingAt', { step: name(focus.index) }) : focus.status === 'failed' ? t('workflows.failedAt', { step: name(focus.index) }) : <>{t('workflows.status.running')} <span className="text-[var(--wf-fg)]">{name(focus.index)}</span></>}
          </span>
          {focus.more > 0 ? <span className="wf-count">+{focus.more}</span> : null}
        </button>
      ) : going?.status === 'queued' ? (
        <span className="wf-status"><Spinner size={15} />{t('workflows.status.queued')}</span>
      ) : null}
      {past.length ? (
        <Menu
          align="end"
          scrollAfter={12}
          items={history}
          trigger={(p) => (
            <button {...p} type="button" aria-label={t('workflows.history')} className="wf-top-btn ms-1">
              <Icon icon={History} size={16} />{t('workflows.historyShort')}
              <span className="wf-count">{past.length}{older ? '+' : ''}</span>
            </button>
          )}
        />
      ) : null}
      {past.length && (canRun || going) ? <span className="wf-run-sep mx-1.5 h-5 w-px bg-[var(--wf-line)]" /> : null}
      {going ? (
        <>
          {open.length > 1 ? (
            <>
              <Menu
                align="end"
                items={[
                  ...open.map((r) => ({ label: t('workflows.run.n', { n: r.number }), hint: r.status === 'queued' ? t('workflows.status.queued') : runTime(t, r.startedAt ?? r.createdAt), checked: going.id === r.id, onSelect: () => onView(r.id) })),
                  'separator' as const,
                  { label: t('workflows.stopAll'), onSelect: () => onStopAll(open.map((r) => r.id)) },
                ]}
                trigger={(p) => <button {...p} type="button" className="wf-top-btn"><StatusOrb state="working" size={14} />{t('workflows.openRuns', { n: open.length })}</button>}
              />
              <span className="wf-run-sep mx-1.5 h-5 w-px bg-[var(--wf-line)]" />
            </>
          ) : null}
          <span className="wf-status tabular-nums">
            <ProgressRing done={progress.done} total={progress.total} label={t('workflows.progress')} />
            {progress.done}/{progress.total}
          </span>
          <button key="stop" type="button" onClick={() => onStop(going.id)} className={cn('wf-stop', morph('stop'))}><Icon icon={Square} size={13} />{t('workflows.stop')}</button>
        </>
      ) : canRun ? (
        <Tip label={t('workflows.runWorkflow')} keys={[MOD, '↵']} side="bottom">
          <button key="run" type="button" onClick={onRun} className={cn('wf-cta h-control-xs px-3 text-copy', morph('run'))}>
            <Icon icon={Play} size={14} /><span className="wf-run-label">{t('workflows.runWorkflow')}</span>
          </button>
        </Tip>
      ) : null}
      <RunLog runs={real} />
    </div>
  );
}

/** the zoom bar at the bottom left: out, the zoom (a menu of steps, in, out, 100% and fit), in; then fit, tidy (when it would move anything) and the minimap */
export function ZoomBar({ cam, onZoomBy, onZoomTo, onFit, onTidy, canTidy, minimap, onMinimap }: { cam: Camera; onZoomBy: (f: number) => void; onZoomTo: (z: number) => void; onFit: () => void; onTidy: () => void; canTidy: boolean; minimap: boolean; onMinimap: () => void }) {
  const t = useT();
  const items: MenuItems = [
    ...ZOOM_PRESETS.map((z) => ({ label: `${Math.round(z * 100)}%`, current: Math.abs(cam.zoom - z) < 0.001, onSelect: () => onZoomTo(z) })),
    'separator',
    { label: t('workflows.zoomIn'), shortcut: shortcut('+'), onSelect: () => onZoomBy(1.2) },
    { label: t('workflows.zoomOut'), shortcut: shortcut('−'), onSelect: () => onZoomBy(1 / 1.2) },
    { label: t('workflows.zoomReset'), shortcut: shortcut('0'), onSelect: () => onZoomTo(1) },
    { label: t('workflows.zoomFit'), shortcut: '⇧1', onSelect: onFit },
  ];
  return (
    <Bar mark="zoom" className="bottom-2.5 left-2">
      <ToolButton label={t('workflows.zoomOut')} keys={[MOD, '−']} icon={Minus} disabled={cam.zoom <= ZOOM_MIN + 0.001} onClick={() => onZoomBy(1 / 1.2)} />
      <Menu align="start" side="bottom" items={items} scrollAfter={items.length} trigger={(p) => (
        <button {...p} type="button" aria-label={t('workflows.zoom')} className="wf-tool min-w-[7ch] px-1 text-copy tabular-nums">{Math.round(cam.zoom * 100)}%</button>
      )} />
      <ToolButton label={t('workflows.zoomIn')} keys={[MOD, '+']} icon={Plus} disabled={cam.zoom >= ZOOM_MAX - 0.001} onClick={() => onZoomBy(1.2)} />
      <span className="wf-sep" />
      <ToolButton label={t('workflows.zoomFit')} keys={['⇧', '1']} icon={FitView} onClick={onFit} />
      {canTidy ? <ToolButton label={t('workflows.tidy')} keys={['⇧', 'T']} icon={Tidy} onClick={onTidy} /> : null}
      <ToolButton label={t('workflows.minimap')} icon={MapIcon} on={minimap} onClick={onMinimap} />
    </Bar>
  );
}

/** the whole board small, over the zoom bar: steps by kind, notes, text and ink, and the view as a box; a press glides
 * the view there, a drag carries it along */
export function Minimap({ doc, selected, cam, view, textSize, onMove, onGlide }: {
  doc: Pick<BoardDoc, 'nodes' | 'annotations' | 'strokes'>; selected: ReadonlySet<string>; cam: Camera; view: { w: number; h: number };
  textSize: (a: WorkflowText) => { w: number; h: number }; onMove: (c: Camera) => void; onGlide: (c: Camera) => void;
}) {
  const map = minimapLayout(doc, cam, view, textSize);
  const press = useRef<Point | 'drag' | null>(null);
  const at = (e: React.PointerEvent<SVGSVGElement>): Point => { const r = e.currentTarget.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const go = (p: Point, glide: boolean) => {
    const b = map.toBoard(p);
    (glide ? onGlide : onMove)({ ...cam, x: view.w / 2 - b.x * cam.zoom, y: view.h / 2 - b.y * cam.zoom });
  };
  const round = (b: Box) => ({ x: b.x, y: b.y, width: Math.max(2, b.w), height: Math.max(2, b.h) });
  return (
    <div data-hud aria-hidden className="wf-glass wf-minimap absolute left-2 z-10 overflow-hidden rounded-[12px]" style={{ width: MINIMAP.w, height: MINIMAP.h }}>
      <svg
        width={MINIMAP.w}
        height={MINIMAP.h}
        className="block cursor-pointer touch-none"
        onPointerDown={(e) => { if (e.button !== 0) return; e.currentTarget.setPointerCapture(e.pointerId); const p = at(e); press.current = p; go(p, true); }}
        onPointerMove={(e) => {
          const from = press.current;
          if (!from || !(e.buttons & 1)) return;
          const p = at(e);
          if (from !== 'drag' && Math.hypot(p.x - from.x, p.y - from.y) < DRAG_SLOP) return;
          press.current = 'drag';
          go(p, false);
        }}
        onPointerUp={() => { press.current = null; }}
        onPointerCancel={() => { press.current = null; }}
      >
        {map.marks.map((m) => <rect key={m.id} className="wf-mini-mark" data-kind={m.kind} style={{ ['--wf-mini' as string]: inkColor(m.tone) }} {...round(m.box)} rx={2} />)}
        {map.steps.map((n) => <rect key={n.id} className="wf-mini-step" data-kind={n.kind} data-selected={selected.has(n.id) ? '' : undefined} {...round(n.box)} rx={2} />)}
        {map.lines.map((l) => <path key={l.id} className="wf-mini-line" data-pen={l.pen} d={l.d} style={{ stroke: inkColor(l.tone) }} />)}
        <rect className="wf-mini-view" x={map.view.x} y={map.view.y} width={map.view.w} height={map.view.h} rx={4} />
      </svg>
    </div>
  );
}

/** below this width the add button keeps only its icon */
export function useCompact(width: number): boolean { return width < 720; }
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(id); }, [ms]);
  return now;
}
