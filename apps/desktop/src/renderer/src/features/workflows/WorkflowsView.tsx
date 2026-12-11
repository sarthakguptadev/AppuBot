// Workflows: each one a board of steps joined by connections (protocol workflows.ts), filling the chat's place. The
// board fills the page; over it float the workflow's name (a menu to switch, make, rename, pause or delete), the tools,
// the run cluster with its history, and the zoom bar with the minimap. Picking a past run shows it on the board,
// read-only, until Back to latest.
import { Component, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { WorkflowNodeSchema, newId, type Workflow, type WorkflowRun } from '@appubot/protocol';
import { ChevronDown, Copy, FlaskConical, Pause, Pencil, Play, Plus, Trash2, Waypoints } from '../../components/ui/icons';
import { Button, EmptyState, Icon, Menu, StatusDot, cn, type MenuItems } from '../../components/ui';
import { PageStrip } from '../../components/layout/PageHeader';
import { useRemembered } from '../../lib/remembered';
import { confirm } from '../../lib/actions';
import { useStore } from '../../lib/store';
import { useT } from '../../lib/i18n';
import { useBoard } from './useBoard';
import { BoardCanvas, type BoardHandle, type Tool } from './Board';
import { Minimap, RunCluster, ToolBar, ZoomBar, useCompact } from './Hud';
import type { Camera } from './geometry';
import { WORKFLOWS_KEY, answerRun, asWorkflows, createWorkflow, deleteWorkflow, loadRuns, loadWorkflows, retryRun, runWorkflow, saveWorkflow, stopRun, useRuns } from './workflowsClient';
import './workflows.css';

/** the workflow on screen and the HUD's choices, kept while the app runs */
let kept: { id: string | null; minimap: boolean; hud: boolean } = { id: null, minimap: false, hud: true };

/** a run's outcome as a status dot's tone */
export const RUN_TONE: Record<WorkflowRun['status'], 'online' | 'busy' | 'idle' | 'error' | 'warn'> = {
  queued: 'idle', running: 'busy', waiting: 'warn', done: 'online', failed: 'error', stopped: 'idle', declined: 'idle',
};

export function WorkflowsView() {
  const t = useT();
  const { data, failed } = useRemembered<unknown>(WORKFLOWS_KEY, loadWorkflows);
  const list = useMemo(() => asWorkflows(data).sort((a, b) => a.createdAt - b.createdAt), [data]);
  const [picked, setPicked] = useState<string | null>(kept.id);
  const current = list.find((w) => w.id === picked) ?? list[0];
  const pick = (id: string) => { kept = { ...kept, id }; setPicked(id); };

  const make = async () => {
    const trigger = WorkflowNodeSchema.parse({ id: newId('wfn'), kind: 'trigger', x: 0, y: 0, trigger: { type: 'manual' } });
    const w = await createWorkflow({ nodes: [trigger] });
    if (w) pick(w.id);
  };

  return (
    <div className={cn('flex min-w-0 flex-1 flex-col', current && 'wf-root')}>
      <PageStrip title={t('workflows.title')} />
      {current ? (
        <BoardGuard key={current.id}><Page workflow={current} list={list} onPick={pick} onNew={() => void make()} /></BoardGuard>
      ) : data || failed ? (
        <EmptyState icon={Waypoints} title={t('workflows.empty')} className="py-28" action={<Button variant="primary" icon={Plus} onClick={() => void make()}>{t('workflows.new')}</Button>} />
      ) : null}
    </div>
  );
}

function Page({ workflow: w, list, onPick, onNew }: { workflow: Workflow; list: Workflow[]; onPick: (id: string) => void; onNew: () => void }) {
  const bots = useStore((s) => s.bots);
  const board = useBoard(w);
  const runs = useRuns((s) => s.byWorkflow[w.id]) ?? [];
  const handle = useRef<BoardHandle>(null);
  const root = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [cam, setCam] = useState<Camera>({ x: 0, y: 0, zoom: 1 });
  const [tool, setTool] = useState<Tool>('select');
  const [viewing, setViewing] = useState<string | null>(null);
  const [minimap, setMinimapState] = useState(kept.minimap);
  const [hud, setHudState] = useState(kept.hud);
  const setMinimap = (on: boolean) => { kept = { ...kept, minimap: on }; setMinimapState(on); };
  const setHud = (on: boolean) => { kept = { ...kept, hud: on }; setHudState(on); };
  const compact = useCompact(size.w);

  useEffect(() => { void loadRuns(w.id); }, [w.id]);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const past = viewing ? runs.find((r) => r.id === viewing) : undefined;
  const run = past ?? runs[0];
  const viewingPast = !!past && past.id !== runs[0]?.id;
  const hasSchedule = board.doc.nodes.some((n) => n.kind === 'trigger' && n.trigger.type === 'schedule');
  const paused = !w.enabled && hasSchedule;

  const start = async (o: { from?: string; only?: boolean; dryRun?: boolean } = {}) => {
    board.flush();
    setViewing(null);
    await runWorkflow(w.id, o);
  };
  const onCamera = useCallback((c: Camera) => setCam(c), []);

  return (
    <div
      ref={root}
      className="relative min-h-0 flex-1 overflow-hidden"
      aria-label={w.name}
      onKeyDown={(e) => {
        if (!root.current?.contains(e.target as Node) || (e.target as HTMLElement).closest('input,textarea,select,[contenteditable="true"]')) return;
        const mod = e.metaKey || e.ctrlKey;
        if (mod && e.key === '/') { e.preventDefault(); setHud(!hud); return; }
        if (mod || e.altKey) return;
        if (e.key === 'v' || e.key === 'V') setTool('select');
        if (e.key === 'h' || e.key === 'H') setTool('pan');
      }}
    >
      <BoardCanvas
        ref={handle}
        board={board}
        bots={bots}
        tool={tool}
        run={run}
        viewingPast={viewingPast}
        onCamera={onCamera}
        onRunStep={(id, only) => void start({ from: id, only })}
        onRunAll={() => { if (board.doc.nodes.length && !viewingPast) void start(); }}
        onStop={() => { if (run) void stopRun(run.id); }}
        onRetry={() => { if (run) void retryRun(run.id); }}
        onAnswer={(nodeId, approve, note) => { if (run) void answerRun(run.id, approve, note, nodeId); }}
      />
      {hud ? (
        <>
          <TitleMenu workflow={w} list={list} onPick={onPick} onNew={onNew} onDryRun={() => void start({ dryRun: true })} canRun={board.doc.nodes.length > 0} hasSchedule={hasSchedule} />
          <RunCluster
            runs={runs}
            current={run}
            viewing={viewingPast}
            paused={paused}
            canRun={board.doc.nodes.length > 0}
            onRun={() => void start()}
            onStop={(id) => void stopRun(id)}
            onView={setViewing}
            onResume={() => void saveWorkflow(w.id, { enabled: true })}
          />
          <ToolBar tool={tool} onTool={setTool} onAdd={() => handle.current?.openAdd()} compact={compact} readOnly={viewingPast} />
          <ZoomBar
            cam={cam}
            onZoomBy={(f) => handle.current?.zoomBy(f)}
            onZoomTo={(z) => handle.current?.zoomTo(z)}
            onFit={() => handle.current?.fit()}
            minimap={minimap}
            onMinimap={() => setMinimap(!minimap)}
          />
          {minimap && !compact ? <Minimap nodes={board.doc.nodes} cam={cam} view={size} onMove={(c) => handle.current?.setCamera(c)} /> : null}
        </>
      ) : null}
    </div>
  );
}

/** the workflow's name over the board: a menu of every workflow and this one's actions; Rename edits it in place */
function TitleMenu({ workflow: w, list, onPick, onNew, onDryRun, canRun, hasSchedule }: {
  workflow: Workflow; list: Workflow[]; onPick: (id: string) => void; onNew: () => void; onDryRun: () => void; canRun: boolean; hasSchedule: boolean;
}) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(w.name);
  useEffect(() => { if (!editing) setName(w.name); }, [w.name, editing]);
  const commit = () => {
    setEditing(false);
    const v = name.trim();
    if (v && v !== w.name) void saveWorkflow(w.id, { name: v });
    else setName(w.name);
  };
  const duplicate = async () => {
    const copy = await createWorkflow({ name: t('workflows.copyOf', { name: w.name }), enabled: false, nodes: w.nodes, edges: w.edges });
    if (copy) onPick(copy.id);
  };
  const remove = () => confirm({ title: t('workflows.deleteTitle', { name: w.name }), body: '', confirmLabel: t('common.delete'), danger: true, onConfirm: () => deleteWorkflow(w.id) });
  const items: MenuItems = [
    ...list.map((x) => ({
      label: x.name,
      current: x.id === w.id,
      checked: x.id === w.id,
      leading: <StatusDot tone={x.lastRun ? RUN_TONE[x.lastRun.status] : 'idle'} />,
      onSelect: () => onPick(x.id),
    })),
    'separator',
    { label: t('workflows.new'), icon: Plus, onSelect: onNew },
    { label: t('workflows.rename'), icon: Pencil, onSelect: () => setEditing(true) },
    { label: t('workflows.duplicate'), icon: Copy, onSelect: () => void duplicate() },
    { label: t('workflows.dryRun'), icon: FlaskConical, disabled: !canRun, onSelect: onDryRun },
    ...(hasSchedule ? [{ label: w.enabled ? t('workflows.pause') : t('workflows.resume'), icon: w.enabled ? Pause : Play, onSelect: () => void saveWorkflow(w.id, { enabled: !w.enabled }) }] : []),
    'separator',
    { label: t('common.delete'), icon: Trash2, danger: true, onSelect: remove },
  ];
  return (
    <div data-hud className="wf-glass wf-bar absolute left-2 top-2 z-10 max-w-[min(360px,calc(100%-16px))]">
      {editing ? (
        <input
          autoFocus
          aria-label={t('workflows.name')}
          value={name}
          maxLength={160}
          onChange={(e) => setName(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={commit}
          onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') { setName(w.name); setEditing(false); } e.stopPropagation(); }}
          className="wf-input h-8 min-w-[160px] text-[13px] font-medium"
        />
      ) : (
        <Menu
          align="start"
          scrollAfter={10}
          items={items}
          trigger={(p) => (
            <button {...p} type="button" aria-label={t('workflows.switch')} className="wf-tool min-w-0 gap-1.5 px-3" onDoubleClick={() => setEditing(true)}>
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="truncate text-[13px] font-medium text-[var(--wf-fg)]">{w.name}</span>
                {!w.enabled && hasSchedule ? <span className={cn('rounded-full bg-[var(--wf-hover)] px-1.5 text-[11px] text-[var(--wf-muted)]')}>{t('workflows.paused')}</span> : null}
                <Icon icon={ChevronDown} size={14} className="shrink-0 text-[var(--wf-muted)]" />
              </span>
            </button>
          )}
        />
      )}
    </div>
  );
}

/** a workflow that fails to draw shows one line and Try again instead of taking the page (and the window) down */
class BoardGuard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } { return { failed: true }; }
  componentDidCatch(e: unknown): void { console.error('workflow board', e); }
  render(): ReactNode {
    return this.state.failed ? <BoardFailed onRetry={() => this.setState({ failed: false })} /> : this.props.children;
  }
}
function BoardFailed({ onRetry }: { onRetry: () => void }) {
  const t = useT();
  return (
    <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-3 text-copy text-muted">
      {t('workflows.broken')}
      <Button variant="secondary" onClick={onRetry}>{t('workflows.tryAgain')}</Button>
    </div>
  );
}
