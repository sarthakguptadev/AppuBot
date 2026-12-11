// The floating bars over the board: the tools (pick, pan, add a step) at the bottom, the run cluster at the top right
// (run, progress, stop, the history of runs), the zoom bar at the bottom left with its menu, and the minimap.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { isLiveRun, type WorkflowNode, type WorkflowRun } from '@appubot/protocol';
import { ArrowLeft, History, MapIcon, Minus, MousePointer2, Hand, Play, Plus, Scan, Square } from '../../components/ui/icons';
import { Icon, Kbd, Menu, Tooltip, cn, type MenuItems } from '../../components/ui';
import { IS_MAC, shortcut } from '../../lib/platform';
import { useT } from '../../lib/i18n';
import { ZOOM_MAX, ZOOM_MIN, ZOOM_PRESETS, boundsOf, boxOf, type Camera } from './geometry';
import type { Tool } from './Board';

const MOD = IS_MAC ? '⌘' : 'Ctrl';

/** a tooltip with the control's name and its keys */
export function Tip({ label, keys, side, children }: { label: string; keys?: string[]; side?: 'top' | 'bottom'; children: React.ReactElement<Parameters<typeof Tooltip>[0]['children']['props']> }) {
  return (
    <Tooltip side={side} label={keys?.length ? <span className="flex items-center gap-1.5">{label}{keys.map((k) => <Kbd key={k}>{k}</Kbd>)}</span> : label}>
      {children}
    </Tooltip>
  );
}

function Bar({ children, className }: { children: ReactNode; className?: string }) {
  return <div data-hud className={cn('wf-glass wf-bar absolute z-10', className)}>{children}</div>;
}

function ToolButton({ label, keys, icon, on, onClick, disabled, children, side = 'top' }: { label: string; keys?: string[]; icon: typeof Play; on?: boolean; onClick: () => void; disabled?: boolean; children?: ReactNode; side?: 'top' | 'bottom' }) {
  return (
    <Tip label={label} keys={keys} side={side}>
      <button type="button" aria-label={label} aria-pressed={on} disabled={disabled} onClick={onClick} className={cn('wf-tool', children ? 'gap-1.5 px-3' : '')}>
        <span className="flex items-center gap-1.5"><Icon icon={icon} size={16} />{children}</span>
      </button>
    </Tip>
  );
}

export function ToolBar({ tool, onTool, onAdd, compact, readOnly }: { tool: Tool; onTool: (t: Tool) => void; onAdd: () => void; compact: boolean; readOnly: boolean }) {
  const t = useT();
  return (
    <Bar className="bottom-2 left-1/2 -translate-x-1/2">
      <ToolButton label={t('workflows.tool.select')} keys={['V']} icon={MousePointer2} on={tool === 'select'} onClick={() => onTool('select')} />
      <ToolButton label={t('workflows.tool.pan')} keys={['H']} icon={Hand} on={tool === 'pan'} onClick={() => onTool('pan')} />
      <span className="mx-1 h-4 w-px bg-[var(--wf-ring-strong)]" />
      {compact
        ? <ToolButton label={t('workflows.addStep')} icon={Plus} onClick={onAdd} disabled={readOnly} />
        : <ToolButton label={t('workflows.addStep')} icon={Plus} onClick={onAdd} disabled={readOnly}><span className="text-[13px]">{t('workflows.addStep')}</span></ToolButton>}
    </Bar>
  );
}

/** a small ring filling as a run's steps finish */
function ProgressRing({ done, total }: { done: number; total: number }) {
  const r = 7;
  const c = 2 * Math.PI * r;
  const f = total ? done / total : 0;
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
      <circle cx="8" cy="8" r={r} fill="none" stroke="color-mix(in srgb, var(--wf-fg) 14%, transparent)" strokeWidth="2" />
      <circle cx="8" cy="8" r={r} fill="none" stroke="var(--wf-accent)" strokeWidth="2" strokeDasharray={c} strokeDashoffset={c * (1 - f)} strokeLinecap="round" transform="rotate(-90 8 8)" style={{ transition: 'stroke-dashoffset 200ms' }} />
    </svg>
  );
}

const when = (ms: number) => {
  const d = new Date(ms);
  const today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : d.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
};
const took = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))}s` : `${Math.round(ms / 60_000)}m`);

export function RunCluster({ runs, current, viewing, paused, canRun, onRun, onStop, onView, onResume }: {
  runs: WorkflowRun[];
  /** the run the board shows */
  current?: WorkflowRun;
  /** a past run is on screen */
  viewing: boolean;
  paused: boolean;
  canRun: boolean;
  onRun: () => void;
  onStop: (runId: string) => void;
  onView: (runId: string | null) => void;
  onResume: () => void;
}) {
  const t = useT();
  const live = runs.filter((r) => isLiveRun(r) && !r.dryRun);
  const going = live.find((r) => r.status !== 'queued') ?? live[0];
  const scoped = (r: WorkflowRun) => r.stepRuns.filter((s) => s.status !== 'skipped' || isLiveRun(r));
  const done = going ? scoped(going).filter((s) => s.status === 'done').length : 0;
  const total = going ? scoped(going).filter((s) => !s.reused).length : 0;
  const waitingAt = going?.status === 'waiting' ? going.nodes[going.stepRuns.findIndex((s) => s.status === 'waiting')] : undefined;
  const label = (n?: WorkflowNode) => n?.name?.trim() || (n ? t(`workflows.kind.${n.kind}`) : '');
  const history: MenuItems = runs.filter((r) => !r.dryRun).slice(0, 20).map((r) => ({
    label: t('workflows.run.n', { n: r.number }),
    hint: `${when(r.startedAt ?? r.createdAt)} · ${r.status === 'done' ? t('workflows.status.done') : isLiveRun(r) ? t(`workflows.status.${r.status}`) : t(r.status === 'failed' ? 'workflows.failedAfter' : 'workflows.stoppedAfter', { time: took((r.endedAt ?? Date.now()) - (r.startedAt ?? r.createdAt)) })}`,
    current: current?.id === r.id,
    onSelect: () => onView(r.id),
  }));
  return (
    <Bar className="right-2 top-2">
      {viewing ? <ToolButton side="bottom" label={t('workflows.backToLatest')} icon={ArrowLeft} onClick={() => onView(null)}><span className="text-[13px]">{t('workflows.backToLatest')}</span></ToolButton> : null}
      {going ? (
        <span className="flex h-8 items-center gap-1.5 px-2 text-[12px] text-[var(--wf-fg-2)]" role="status">
          <ProgressRing done={done} total={total} />
          <span className="max-w-[180px] truncate">{waitingAt ? t('workflows.waitingAt', { step: label(waitingAt) }) : going.status === 'queued' ? t('workflows.status.queued') : t('workflows.status.running')}</span>
          {live.length > 1 ? <span className="tabular-nums text-[var(--wf-muted)]">+{live.length - 1}</span> : null}
        </span>
      ) : current?.status === 'failed' && !viewing ? (
        <span className="flex h-8 items-center px-2 text-[12px] text-[var(--wf-danger)]">{t('workflows.failedAt', { step: label(current.nodes[current.stepRuns.findIndex((s) => s.status === 'failed')]) })}</span>
      ) : null}
      {going ? <ToolButton side="bottom" label={t('workflows.stop')} icon={Square} onClick={() => onStop(going.id)} /> : null}
      <Menu
        align="end"
        items={history.length ? history : [{ label: t('workflows.runs.empty'), disabled: true, onSelect: () => undefined }]}
        trigger={(p) => <Tip label={t('workflows.history')}><button {...p} type="button" aria-label={t('workflows.history')} className="wf-tool"><Icon icon={History} size={16} /></button></Tip>}
      />
      {paused ? (
        <Tip label={t('workflows.resume')}><button type="button" onClick={onResume} className="wf-tool gap-1.5 px-3 text-[13px]"><Icon icon={Play} size={14} />{t('workflows.resume')}</button></Tip>
      ) : null}
      <Tip label={t('workflows.runWorkflow')} keys={[MOD, '↵']}>
        <button type="button" aria-label={t('workflows.runWorkflow')} disabled={!canRun || viewing} onClick={onRun} className="flex h-8 items-center gap-1.5 rounded-full bg-[var(--wf-fg)] px-3 text-[13px] font-medium text-[var(--wf-canvas)] hover:opacity-90 disabled:opacity-40">
          <Icon icon={Play} size={14} />{t('workflows.run')}
        </button>
      </Tip>
    </Bar>
  );
}

export function ZoomBar({ cam, onZoomBy, onZoomTo, onFit, minimap, onMinimap }: { cam: Camera; onZoomBy: (f: number) => void; onZoomTo: (z: number) => void; onFit: () => void; minimap: boolean; onMinimap: () => void }) {
  const t = useT();
  const items: MenuItems = [
    ...ZOOM_PRESETS.map((z) => ({ label: `${Math.round(z * 100)}%`, current: Math.abs(cam.zoom - z) < 0.001, onSelect: () => onZoomTo(z) })),
    'separator',
    { label: t('workflows.zoomIn'), shortcut: shortcut('+'), onSelect: () => onZoomBy(1.2) },
    { label: t('workflows.zoomOut'), shortcut: shortcut('−'), onSelect: () => onZoomBy(1 / 1.2) },
    { label: t('workflows.zoomReset'), shortcut: shortcut('0'), onSelect: () => onZoomTo(1) },
    { label: t('workflows.zoomFit'), icon: Scan, shortcut: '⇧1', onSelect: onFit },
    'separator',
    { label: t('workflows.minimap'), icon: MapIcon, checked: minimap, onSelect: onMinimap },
  ];
  return (
    <Bar className="bottom-2 left-2">
      <ToolButton label={t('workflows.zoomOut')} keys={[MOD, '−']} icon={Minus} disabled={cam.zoom <= ZOOM_MIN + 0.001} onClick={() => onZoomBy(1 / 1.2)} />
      <Menu align="start" items={items} trigger={(p) => (
        <button {...p} type="button" aria-label={t('workflows.zoom')} className="wf-tool min-w-[6ch] px-1.5 text-[12px] tabular-nums">{Math.round(cam.zoom * 100)}%</button>
      )} />
      <ToolButton label={t('workflows.zoomIn')} keys={[MOD, '+']} icon={Plus} disabled={cam.zoom >= ZOOM_MAX - 0.001} onClick={() => onZoomBy(1.2)} />
    </Bar>
  );
}

/** the whole board small, the view as a box on it; a click or a drag moves the camera there */
export function Minimap({ nodes, cam, view, onMove }: { nodes: WorkflowNode[]; cam: Camera; view: { w: number; h: number }; onMove: (c: Camera) => void }) {
  const W = 200;
  const H = 128;
  const viewBox = { x: -cam.x / cam.zoom, y: -cam.y / cam.zoom, w: view.w / cam.zoom, h: view.h / cam.zoom };
  const b = boundsOf(nodes);
  const all = b ? { x: Math.min(b.x, viewBox.x), y: Math.min(b.y, viewBox.y), w: 0, h: 0 } : viewBox;
  if (b) { all.w = Math.max(b.x + b.w, viewBox.x + viewBox.w) - all.x; all.h = Math.max(b.y + b.h, viewBox.y + viewBox.h) - all.y; }
  const s = Math.min((W - 16) / Math.max(1, all.w), (H - 16) / Math.max(1, all.h));
  const ox = (W - all.w * s) / 2 - all.x * s;
  const oy = (H - all.h * s) / 2 - all.y * s;
  const dragging = useRef(false);
  const go = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const bx = (e.clientX - r.left - ox) / s;
    const by = (e.clientY - r.top - oy) / s;
    onMove({ ...cam, x: view.w / 2 - bx * cam.zoom, y: view.h / 2 - by * cam.zoom });
  };
  return (
    <div data-hud className="wf-glass absolute bottom-2 right-2 z-10 overflow-hidden rounded-[12px]" style={{ width: W, height: H }}>
      <svg width={W} height={H} className="cursor-pointer" onPointerDown={(e) => { dragging.current = true; e.currentTarget.setPointerCapture(e.pointerId); go(e); }} onPointerMove={(e) => { if (dragging.current) go(e); }} onPointerUp={() => { dragging.current = false; }}>
        {nodes.map((n) => { const x = boxOf(n); return <rect key={n.id} x={ox + x.x * s} y={oy + x.y * s} width={Math.max(2, x.w * s)} height={Math.max(2, x.h * s)} rx={2} fill="color-mix(in srgb, var(--wf-fg) 22%, transparent)" />; })}
        <rect x={ox + viewBox.x * s} y={oy + viewBox.y * s} width={viewBox.w * s} height={viewBox.h * s} rx={3} fill="color-mix(in srgb, var(--wf-accent) 8%, transparent)" stroke="var(--wf-accent)" strokeWidth={1} />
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
