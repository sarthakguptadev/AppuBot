// Workflows: each one a board of steps joined by connections (protocol workflows.ts), filling the window beside the
// rail. Over the board, a bar: back and forward through the workflows seen, this one as a tab (renamed in place) and +
// for a new one, then how its runs go, Paused, its history and Run workflow. On the board, All workflows (every
// workflow and this one's actions), the tools, the zoom bar and the minimap. Picking a past run shows it on the board,
// read-only, until Back to latest. With none, a blank one opens on the board, saved once it is changed, run or renamed.
import { Component, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { WorkflowNodeSchema, newId, type Workflow, type WorkflowRun } from '@appubot/protocol';
import { nodeSize } from '@appubot/chat-core';
import { ArrowLeft, ArrowRight, ChevronDown, Copy, FlaskConical, LayoutGrid, Pause, Pencil, Play, Plus, Trash2 } from '../../components/ui/icons';
import { Button, Icon, Menu, StatusDot, Tooltip, type MenuItems } from '../../components/ui';
import { PageFrame } from '../../components/layout/PageHeader';
import { useRemembered } from '../../lib/remembered';
import { confirm } from '../../lib/actions';
import { useStore } from '../../lib/store';
import { useT } from '../../lib/i18n';
import { useBoard, type BoardDoc } from './useBoard';
import { BoardCanvas, type BoardHandle, type Tool } from './Board';
import { Minimap, RunControls, ToolBar, ZoomBar, useCompact } from './Hud';
import type { Camera } from './geometry';
import { WORKFLOWS_KEY, answerRun, asWorkflows, createWorkflow, deleteWorkflow, loadOlderRuns, loadRuns, loadWorkflows, retryRun, runWorkflow, saveWorkflow, stopRun, useRuns } from './workflowsClient';
import { cameraOn } from './runTone';
import './workflows.css';

/** the workflow on screen, the ones seen before and after it (back and forward), and the HUD's choices, kept while the app runs */
let kept: { id: string | null; trail: string[]; at: number; minimap: boolean; hud: boolean } = { id: null, trail: [], at: -1, minimap: false, hud: true };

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
  const pick = (id: string) => {
    if (id === current?.id) return;
    const trail = [...kept.trail.slice(0, kept.at + 1), ...(kept.at < 0 && current ? [current.id] : []), id];
    kept = { ...kept, id, trail, at: trail.length - 1 };
    setPicked(id);
  };
  const live = kept.trail.filter((id) => list.some((w) => w.id === id));
  const go = (step: -1 | 1) => {
    let at = kept.at + step;
    while (at >= 0 && at < kept.trail.length && !list.some((w) => w.id === kept.trail[at])) at += step;
    const id = kept.trail[at];
    if (!id) return;
    kept = { ...kept, id, at };
    setPicked(id);
  };
  const canGo = { back: live.length > 1 && kept.trail.slice(0, kept.at).some((id) => list.some((w) => w.id === id)), forward: kept.trail.slice(kept.at + 1).some((id) => list.some((w) => w.id === id)) };

  // with none, a blank workflow opens on the board; it's saved only once something is done with it
  const blank = useMemo(() => blankWorkflow(t('workflows.new')), []); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = current ?? (data || failed ? blank : undefined);

  const make = async () => {
    const trigger = WorkflowNodeSchema.parse({ id: newId('wfn'), kind: 'trigger', x: 0, y: 0, trigger: { type: 'manual' } });
    const w = await createWorkflow({ nodes: [trigger] });
    if (w) pick(w.id);
  };

  return (
    shown ? (
      <BoardGuard key={shown.id}><Page workflow={shown} blank={!current} list={list} onPick={pick} onNew={() => void make()} onGo={go} canGo={canGo} /></BoardGuard>
    ) : (
      <PageFrame title={t('workflows.title')} className="wf-root"><div className="wf-box" /></PageFrame>
    )
  );
}

/** the workflow a page with none shows: a trigger on an empty board, kept on screen only until it's edited, run or renamed */
function blankWorkflow(name: string): Workflow {
  const now = Date.now();
  return { id: newId('wfl'), name, enabled: true, nodes: [WorkflowNodeSchema.parse({ id: newId('wfn'), kind: 'trigger', x: 0, y: 0, trigger: { type: 'manual' } })], edges: [], groups: [], createdAt: now, updatedAt: now } as Workflow;
}

function Page({ workflow: w, blank, list, onPick, onNew, onGo, canGo }: { workflow: Workflow; blank: boolean; list: Workflow[]; onPick: (id: string) => void; onNew: () => void; onGo: (step: -1 | 1) => void; canGo: { back: boolean; forward: boolean } }) {
  const t = useT();
  const bots = useStore((s) => s.bots);
  // a blank workflow is saved (created) the first time it's changed, run or renamed, then the page moves onto it
  const created = useRef<Promise<string | undefined> | null>(null);
  const latest = useRef<BoardDoc>({ nodes: w.nodes, edges: w.edges, groups: w.groups });
  const create = (patch: { name?: string; enabled?: boolean } = {}, doc = latest.current): Promise<string | undefined> => {
    created.current ??= createWorkflow({ ...patch, nodes: doc.nodes, edges: doc.edges, groups: doc.groups }).then((x) => {
      if (!x) { created.current = null; return undefined; }
      if (latest.current !== doc) void saveWorkflow(x.id, latest.current);
      onPick(x.id);
      return x.id;
    });
    return created.current;
  };
  const persist = useCallback((doc: BoardDoc) => { void create({}, doc); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const board = useBoard(w, blank ? persist : undefined);
  latest.current = board.doc;
  const save = (patch: { name?: string; enabled?: boolean }) => { if (blank) void create(patch); else void saveWorkflow(w.id, patch); };
  const runs = useRuns((s) => s.byWorkflow[w.id]) ?? [];
  const older = useRuns((s) => !!s.older[w.id]);
  const handle = useRef<BoardHandle>(null);
  const root = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [cam, setCam] = useState<Camera>({ x: 0, y: 0, zoom: 1 });
  const [tool, setTool] = useState<Tool>('select');
  const [viewing, setViewing] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [minimap, setMinimapState] = useState(kept.minimap);
  const [hud, setHudState] = useState(kept.hud);
  const setMinimap = (on: boolean) => { kept = { ...kept, minimap: on }; setMinimapState(on); };
  const setHud = (on: boolean) => { kept = { ...kept, hud: on }; setHudState(on); };
  const compact = useCompact(size.w);

  useEffect(() => { if (!blank) void loadRuns(w.id); }, [w.id, blank]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const past = viewing ? runs.find((r) => r.id === viewing) : undefined;
  // the board shows the run going (a newer one may wait its turn), else the newest
  const newest = runs.find((r) => r.status === 'running' || r.status === 'waiting') ?? runs[0];
  const run = past ?? newest;
  const viewingPast = !!past && past.id !== newest?.id;
  const showStep = (id: string) => {
    const n = board.doc.nodes.find((x) => x.id === id);
    const h = handle.current;
    if (!n || !h) return;
    const s = nodeSize(n);
    h.setCamera(cameraOn({ x: n.x, y: n.y, w: s.w, h: s.h }, h.view, h.camera.zoom));
  };
  const canTidy = board.doc.nodes.length > 1;
  const hasSchedule = board.doc.nodes.some((n) => n.kind === 'trigger' && n.trigger.type === 'schedule');
  const paused = !w.enabled && hasSchedule;

  const start = async (o: { from?: string; only?: boolean; dryRun?: boolean } = {}) => {
    board.flush();
    setViewing(null);
    const id = blank ? await create() : w.id;
    if (id) await runWorkflow(id, o);
  };
  const onCamera = useCallback((c: Camera) => setCam(c), []);

  return (
    <PageFrame
      title={t('workflows.title')}
      titleHidden
      className="wf-root"
      lead={(
        <>
          <div className="no-drag flex items-center">
            <Tooltip label={t('common.back')} side="bottom"><button type="button" aria-label={t('common.back')} disabled={!canGo.back} onClick={() => onGo(-1)} className="wf-top-icon" data-rtl-mirror><Icon icon={ArrowLeft} size={17} /></button></Tooltip>
            <Tooltip label={t('workflows.forward')} side="bottom"><button type="button" aria-label={t('workflows.forward')} disabled={!canGo.forward} onClick={() => onGo(1)} className="wf-top-icon" data-rtl-mirror><Icon icon={ArrowRight} size={17} /></button></Tooltip>
          </div>
          <Tab workflow={w} editing={renaming} onEditing={setRenaming} onName={(name) => save({ name })} />
          <Tooltip label={t('workflows.new')} side="bottom"><button type="button" aria-label={t('workflows.new')} onClick={onNew} className="wf-top-icon no-drag ms-1"><Icon icon={Plus} size={18} /></button></Tooltip>
        </>
      )}
      actions={(
        <RunControls
          runs={runs}
          current={run}
          viewing={viewingPast}
          paused={paused}
          canRun={board.doc.nodes.length > 0}
          onRun={() => void start()}
          onStop={(id) => void stopRun(id)}
          onView={setViewing}
          onResume={() => save({ enabled: true })}
          older={older}
          onOlder={() => void loadOlderRuns(w.id)}
          onShowStep={showStep}
        />
      )}
    >
    <div
      ref={root}
      className="flex min-h-0 flex-1 flex-col"
      aria-label={w.name}
      onKeyDown={(e) => {
        if (!root.current?.contains(e.target as Node) || (e.target as HTMLElement).closest('input,textarea,select,[contenteditable="true"]')) return;
        const mod = e.metaKey || e.ctrlKey;
        if (mod && e.key === '/') { e.preventDefault(); setHud(!hud); return; }
        if (mod || e.altKey || e.shiftKey || (e.target as HTMLElement).closest('[data-hud]')) return;
        if (e.key === 'v') setTool('select');
        if (e.key === 'h') setTool('pan');
      }}
    >
      <div ref={box} className="wf-box">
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
          hud={{ shown: hud, toggle: () => setHud(!hud) }}
        />
        {hud ? (
          <>
            <Switcher workflow={w} blank={blank} onSave={save} onRename={() => setRenaming(true)} list={list} onPick={onPick} onNew={onNew} onDryRun={() => void start({ dryRun: true })} canRun={board.doc.nodes.length > 0} hasSchedule={hasSchedule} />
            <ToolBar tool={tool} onTool={setTool} onSearch={() => handle.current?.openSearch()} onAdd={() => handle.current?.openAdd()} compact={compact} readOnly={viewingPast} />
            <ZoomBar
              cam={cam}
              onZoomBy={(f) => handle.current?.zoomBy(f)}
              onZoomTo={(z) => handle.current?.zoomTo(z)}
              onFit={() => handle.current?.fit()}
              onTidy={() => handle.current?.tidy()}
              canTidy={!viewingPast && canTidy}
              minimap={minimap}
              onMinimap={() => setMinimap(!minimap)}
            />
            {minimap && !compact ? <Minimap nodes={board.doc.nodes} cam={cam} view={size} onMove={(c) => handle.current?.setCamera(c)} /> : null}
          </>
        ) : null}
      </div>
    </div>
    </PageFrame>
  );
}

/** the workflow as a tab over its board; a double-click renames it in place */
function Tab({ workflow: w, editing, onEditing: setEditing, onName }: { workflow: Workflow; editing: boolean; onEditing: (on: boolean) => void; onName: (name: string) => void }) {
  const t = useT();
  const [name, setName] = useState(w.name);
  useEffect(() => { if (!editing) setName(w.name); }, [w.name, editing]);
  const commit = () => {
    setEditing(false);
    const v = name.trim();
    if (v && v !== w.name) onName(v);
    else setName(w.name);
  };
  return (
    <div className="wf-tab no-drag ms-2" onDoubleClick={() => setEditing(true)}>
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
          className="wf-input h-7 min-w-0 flex-1"
        />
      ) : <span className="truncate">{w.name}</span>}
    </div>
  );
}

/** All workflows on the board's top left: every workflow to switch to, and this one's actions */
function Switcher({ workflow: w, blank, onSave, onRename, list, onPick, onNew, onDryRun, canRun, hasSchedule }: {
  workflow: Workflow; blank: boolean; onSave: (patch: { enabled?: boolean }) => void; onRename: () => void; list: Workflow[]; onPick: (id: string) => void; onNew: () => void; onDryRun: () => void; canRun: boolean; hasSchedule: boolean;
}) {
  const t = useT();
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
    { label: t('workflows.rename'), icon: Pencil, onSelect: onRename },
    ...(blank ? [] : [{ label: t('workflows.duplicate'), icon: Copy, onSelect: () => void duplicate() }]),
    { label: t('workflows.dryRun'), icon: FlaskConical, disabled: !canRun, onSelect: onDryRun },
    ...(hasSchedule ? [{ label: w.enabled ? t('workflows.pause') : t('workflows.resume'), icon: w.enabled ? Pause : Play, onSelect: () => onSave({ enabled: !w.enabled }) }] : []),
    ...(blank ? [] : ['separator' as const, { label: t('common.delete'), icon: Trash2, danger: true, onSelect: remove }]),
  ];
  return (
    <div data-hud className="absolute left-2 top-2 z-10">
      <Menu
        align="start"
        scrollAfter={10}
        items={items}
        trigger={(p) => (
          <button {...p} type="button" aria-label={t('workflows.switch')} className="wf-switch">
            <Icon icon={LayoutGrid} size={16} className="text-[var(--wf-fg-2)]" />
            {t('workflows.all')}
            <span className="tabular-nums text-[var(--wf-muted)]">{list.length}</span>
            <Icon icon={ChevronDown} size={14} className="text-[var(--wf-muted)]" />
          </button>
        )}
      />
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
