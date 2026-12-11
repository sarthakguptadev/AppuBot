// The bars over the board: the tools (pick, pan, search, add a step) at the bottom, the zoom bar at the bottom left (zoom, fit,
// tidy, the minimap) and the minimap; and the run controls in the page's top bar (progress, Paused, history, run).
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { isLiveRun, type WorkflowNode, type WorkflowRun } from '@appubot/protocol';
import { ArrowLeft, History, MapIcon, Minus, MousePointer2, Hand, PauseCircle, Play, Plus, FitView, Search, Square, Tidy } from '../../components/ui/icons';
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
  return <div data-hud className={cn('wf-bar absolute z-10', className)}>{children}</div>;
}

function ToolButton({ label, keys, icon, on, onClick, disabled, side = 'top' }: { label: string; keys?: string[]; icon: typeof Play; on?: boolean; onClick: () => void; disabled?: boolean; side?: 'top' | 'bottom' }) {
  return (
    <Tip label={label} keys={keys} side={side}>
      <button type="button" aria-label={label} aria-pressed={on} disabled={disabled} onClick={onClick} className="wf-tool"><Icon icon={icon} size={18} /></button>
    </Tip>
  );
}

/** the tools at the bottom: pick, pan, search, and add a step */
export function ToolBar({ tool, onTool, onSearch, onAdd, compact, readOnly }: { tool: Tool; onTool: (t: Tool) => void; onSearch: () => void; onAdd: () => void; compact: boolean; readOnly: boolean }) {
  const t = useT();
  return (
    <Bar className="bottom-2.5 left-1/2 -translate-x-1/2">
      <ToolButton label={t('workflows.tool.select')} keys={['V']} icon={MousePointer2} on={tool === 'select'} onClick={() => onTool('select')} />
      <ToolButton label={t('workflows.tool.pan')} keys={['H']} icon={Hand} on={tool === 'pan'} onClick={() => onTool('pan')} />
      <ToolButton label={t('workflows.search')} keys={[MOD, 'F']} icon={Search} onClick={onSearch} />
      <span className="wf-sep" />
      <button type="button" aria-label={t('workflows.addStep')} disabled={readOnly} onClick={onAdd} className={cn('wf-cta h-[34px] text-[15px]', compact ? 'w-[34px]' : 'px-3.5')}>
        <Icon icon={Plus} size={16} />{compact ? null : t('workflows.addStep')}
      </button>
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

/**
 * The run controls in the page's top bar: how a run is going (or where the last one failed), Paused and its play
 * when the schedule is off, the history of runs and how many, and Run workflow (Stop while one goes).
 */
export function RunControls({ runs, current, viewing, paused, canRun, onRun, onStop, onView, onResume }: {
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
  const past = runs.filter((r) => !r.dryRun);
  const history: MenuItems = past.slice(0, 20).map((r) => ({
    label: t('workflows.run.n', { n: r.number }),
    hint: `${when(r.startedAt ?? r.createdAt)} · ${r.status === 'done' ? t('workflows.status.done') : isLiveRun(r) ? t(`workflows.status.${r.status}`) : t(r.status === 'failed' ? 'workflows.failedAfter' : 'workflows.stoppedAfter', { time: took((r.endedAt ?? Date.now()) - (r.startedAt ?? r.createdAt)) })}`,
    current: current?.id === r.id,
    onSelect: () => onView(r.id),
  }));
  return (
    <div className="no-drag flex items-center gap-1">
      {viewing ? <button type="button" className="wf-top-btn" onClick={() => onView(null)}><Icon icon={ArrowLeft} size={16} />{t('workflows.backToLatest')}</button> : null}
      {going ? (
        <span className="flex h-7 items-center gap-1.5 px-2 text-[14px] text-[var(--wf-fg-2)]" role="status">
          <ProgressRing done={done} total={total} />
          <span className="max-w-[200px] truncate">{waitingAt ? t('workflows.waitingAt', { step: label(waitingAt) }) : going.status === 'queued' ? t('workflows.status.queued') : t('workflows.status.running')}</span>
          {live.length > 1 ? (
            <Menu
              align="end"
              items={live.map((r) => ({ label: t('workflows.run.n', { n: r.number }), hint: t(`workflows.status.${r.status}`), current: current?.id === r.id, onSelect: () => onView(r.id) }))}
              trigger={(p) => <button {...p} type="button" aria-label={t('workflows.openRuns', { n: live.length })} className="rounded-full px-1.5 tabular-nums text-[var(--wf-muted)] hover:bg-[var(--wf-hover)] hover:text-[var(--wf-fg)]">+{live.length - 1}</button>}
            />
          ) : null}
        </span>
      ) : current?.status === 'failed' && !viewing ? (
        <span className="flex h-7 items-center px-2 text-[14px] text-[var(--wf-danger)]">{t('workflows.failedAt', { step: label(current.nodes[current.stepRuns.findIndex((s) => s.status === 'failed')]) })}</span>
      ) : null}
      {paused ? (
        <>
          <span className="flex h-7 items-center gap-1.5 px-2 text-[14px] text-[var(--wf-fg)]"><Icon icon={PauseCircle} size={16} className="text-[var(--wf-muted)]" />{t('workflows.paused')}</span>
          <Tip label={t('workflows.resume')} side="bottom"><button type="button" aria-label={t('workflows.resume')} onClick={onResume} className="wf-top-icon"><Icon icon={Play} size={17} /></button></Tip>
        </>
      ) : null}
      <Menu
        align="end"
        items={history.length ? history : [{ label: t('workflows.runs.empty'), disabled: true, onSelect: () => undefined }]}
        trigger={(p) => (
          <button {...p} type="button" aria-label={t('workflows.history')} className="wf-top-btn ms-2">
            <Icon icon={History} size={16} />{t('workflows.historyShort')}
            {past.length ? <span className="wf-count">{past.length}</span> : null}
          </button>
        )}
      />
      <span className="mx-1.5 h-5 w-px bg-[var(--wf-line)]" />
      {going ? (
        <button type="button" onClick={() => onStop(going.id)} className="wf-cta h-[26px] px-3 text-[14px]"><Icon icon={Square} size={13} />{t('workflows.stop')}</button>
      ) : (
        <Tip label={t('workflows.runWorkflow')} keys={[MOD, '↵']} side="bottom">
          <button type="button" disabled={!canRun || viewing} onClick={onRun} className="wf-cta h-[26px] px-3 text-[14px]">
            <Icon icon={Play} size={14} />{t('workflows.runWorkflow')}
          </button>
        </Tip>
      )}
    </div>
  );
}

/** the zoom bar at the bottom left: out, the zoom (a menu of steps), in; then fit, tidy and the minimap */
export function ZoomBar({ cam, onZoomBy, onZoomTo, onFit, onTidy, canTidy, minimap, onMinimap }: { cam: Camera; onZoomBy: (f: number) => void; onZoomTo: (z: number) => void; onFit: () => void; onTidy: () => void; canTidy: boolean; minimap: boolean; onMinimap: () => void }) {
  const t = useT();
  const items: MenuItems = [
    ...ZOOM_PRESETS.map((z) => ({ label: `${Math.round(z * 100)}%`, current: Math.abs(cam.zoom - z) < 0.001, onSelect: () => onZoomTo(z) })),
    'separator',
    { label: t('workflows.zoomIn'), shortcut: shortcut('+'), onSelect: () => onZoomBy(1.2) },
    { label: t('workflows.zoomOut'), shortcut: shortcut('−'), onSelect: () => onZoomBy(1 / 1.2) },
    { label: t('workflows.zoomReset'), shortcut: shortcut('0'), onSelect: () => onZoomTo(1) },
  ];
  return (
    <Bar className="bottom-2.5 left-2">
      <ToolButton label={t('workflows.zoomOut')} keys={[MOD, '−']} icon={Minus} disabled={cam.zoom <= ZOOM_MIN + 0.001} onClick={() => onZoomBy(1 / 1.2)} />
      <Menu align="start" side="bottom" items={items} trigger={(p) => (
        <button {...p} type="button" aria-label={t('workflows.zoom')} className="wf-tool min-w-[7ch] px-1 text-[15px] tabular-nums">{Math.round(cam.zoom * 100)}%</button>
      )} />
      <ToolButton label={t('workflows.zoomIn')} keys={[MOD, '+']} icon={Plus} disabled={cam.zoom >= ZOOM_MAX - 0.001} onClick={() => onZoomBy(1.2)} />
      <span className="wf-sep" />
      <ToolButton label={t('workflows.zoomFit')} keys={['⇧', '1']} icon={FitView} onClick={onFit} />
      <ToolButton label={t('workflows.tidy')} icon={Tidy} disabled={!canTidy} onClick={onTidy} />
      <ToolButton label={t('workflows.minimap')} icon={MapIcon} on={minimap} onClick={onMinimap} />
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
    <div data-hud className="wf-glass absolute bottom-2.5 right-2.5 z-10 overflow-hidden rounded-[12px]" style={{ width: W, height: H }}>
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
