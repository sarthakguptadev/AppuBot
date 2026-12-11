// Workflows: each one a board of steps joined by connections (protocol workflows.ts), filling the window beside the
// rail. Over the board, a bar: back and forward through the workflows seen, the open workflows as tabs (Tabs.tsx,
// kept between runs of the app) and + for a new one, then how its runs go, Paused, its history and Run workflow. On the
// board, All workflows (every workflow and this one's actions), the tools, the zoom bar and the minimap. Picking a past
// run shows it on the board, read-only, until Back to latest. With none, or after +, a blank one opens on the board,
// saved once it is changed, run or renamed.
import { Component, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { WorkflowNodeSchema, isLiveRun, newId, type Workflow } from '@appubot/protocol';
import { nodeSize, templateBoard, templateStartsItself, templateTitle, templatesOffered, type WorkflowTemplate } from '@appubot/chat-core';
import { Button, Spinner } from '../../components/ui';
import { PageFrame } from '../../components/layout/PageHeader';
import { useRemembered } from '../../lib/remembered';
import { dismissToast, pushToast, useStore } from '../../lib/store';
import { useT } from '../../lib/i18n';
import { activeComputer, connectionRole } from '../../lib/gateway';
import { useBoard, type BoardDoc } from './useBoard';
import { BoardCanvas, type BoardHandle, type Tool } from './Board';
import { Minimap, RunControls, ToolBar, ZoomBar, useCompact } from './Hud';
import type { Camera } from './geometry';
import { TopBar, type TabActions, type TabInfo } from './Tabs';
import { NO_TRAIL, afterDelete, canStep, closeOthers, closeRight, closeTab, moveTab, openTab, readLast, readTabs, replaceTab, shownTabs, step, visit, writeLast, writeTabs, type Trail } from './tabsModel';
import { Switcher } from './Switcher';
import { StartPicker } from './StartPicker';
import { WorkflowAccessContext, lockOf } from './access';
import { takeWanted } from './madeToast';
import { WORKFLOWS_KEY, needsNewerApp, useWorkflowSupport, answerRun, asWorkflows, createWorkflow, loadOlderRuns, loadRuns, loadWorkflows, retryRun, runWorkflow, saveWorkflow, stopRun, useRuns } from './workflowsClient';
import { cameraOn } from './runTone';
import './workflows.css';

/** the way back and forward through the workflows seen, the HUD's choices and the blank workflow, kept while the app runs */
let kept: { trail: Trail; minimap: boolean; hud: boolean; blank: Workflow | null } = { trail: NO_TRAIL, minimap: false, hud: true, blank: null };

export { RUN_TONE } from './Switcher';

/** blank workflows' ids: never kept as open tabs (a blank one isn't saved anywhere) */
const blanks = new Set<string>();
const store = (): Storage | undefined => (typeof localStorage === 'undefined' ? undefined : localStorage);
const opened = (computer: string) => ({ computer, ids: readTabs(store(), computer), picked: readLast(store(), computer) ?? null });

export function WorkflowsView() {
  const t = useT();
  const { data, failed, loading, reload } = useRemembered<unknown>(WORKFLOWS_KEY, loadWorkflows);
  const old = useWorkflowSupport((s) => s.old.includes(activeComputer()));
  useEffect(() => {
    if (!failed || data || old) return;
    const id = pushToast({ id: 'workflows-load', title: t('workflows.failed'), level: 'error', actions: [{ label: t('workflows.tryAgain'), primary: true, onClick: () => { dismissToast(id); void reload(); } }] });
  }, [failed, data, old]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = useMemo(() => asWorkflows(data).sort((a, b) => a.createdAt - b.createdAt), [data]);
  const known = useMemo(() => new Set(list.map((w) => w.id)), [list]);
  const computer = activeComputer();
  const [tabState, setTabState] = useState(() => opened(computer));
  const tabsNow = tabState.computer === computer ? tabState : opened(computer);
  // the blank workflow: on screen when there are none, or after +; saved (and so made real) on its first change
  const [blank, setBlankState] = useState<Workflow>(() => kept.blank ?? blankWorkflow(t('workflows.new')));
  const setBlank = (b: Workflow) => { kept = { ...kept, blank: b }; setBlankState(b); };
  const onBlank = tabsNow.picked === blank.id;
  const current = onBlank ? undefined : list.find((w) => w.id === tabsNow.picked) ?? list[0];
  const loaded = !!data || failed;
  const shown = current ?? (loaded ? blank : undefined);
  const shownId = shown?.id ?? '';
  const drawn = shown ? shownTabs(openTab(tabsNow.ids, shownId), known, shownId) : [];

  const setTabs = (ids: string[], picked = tabsNow.picked) => {
    writeTabs(store(), computer, ids.filter((id) => !blanks.has(id)));
    setTabState({ computer, ids, picked });
  };
  // the open tabs keep up with the list: the workflow on screen joins them, deleted ones leave
  useEffect(() => {
    if (!loaded || !shown) return;
    const ids = shownTabs(openTab(tabsNow.ids, shownId), known, shownId);
    if (ids.join('\n') !== tabsNow.ids.join('\n')) setTabs(ids);
    if (current) writeLast(store(), computer, current.id);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (id: string) => {
    if (id === shownId) return;
    kept = { ...kept, trail: visit(kept.trail, id, shownId || undefined) };
    setTabs(openTab(drawn, id), id);
  };
  useEffect(() => {
    const id = takeWanted((x) => known.has(x));
    if (id) pick(id);
  }, [known]); // eslint-disable-line react-hooks/exhaustive-deps
  const go = (by: -1 | 1) => {
    const next = step(kept.trail, by, known);
    const id = next?.ids[next.at];
    if (!next || !id) return;
    kept = { ...kept, trail: next };
    setTabs(openTab(drawn, id), id);
  };
  const canGo = { back: canStep(kept.trail, -1, known), forward: canStep(kept.trail, 1, known) };

  // + opens a blank workflow in a new tab (only one blank at a time: + on it stays there); nothing is saved yet
  const newTab = () => {
    if (onBlank || (!current && shown === blank)) return;
    const b = blankWorkflow(t('workflows.new'));
    setBlank(b);
    kept = { ...kept, trail: visit(kept.trail, b.id, shownId || undefined) };
    setTabs(openTab(drawn, b.id), b.id);
  };
  // the blank workflow was saved: its tab keeps its place under the new id
  const created = (from: string, id: string) => {
    kept = { ...kept, trail: { ...kept.trail, ids: kept.trail.ids.map((x) => (x === from ? id : x)) } };
    setTabs(replaceTab(drawn, from, id), id);
  };
  const closed = (r: { ids: string[]; open?: string } | null) => {
    if (!r) return;
    if (r.open) kept = { ...kept, trail: visit(kept.trail, r.open, shownId || undefined) };
    setTabs(r.ids, r.open ?? tabsNow.picked);
  };
  // the workflow on screen was deleted: the nearest open tab takes over, else the next in the list, else a blank one
  const deleted = (id: string) => {
    if (id !== shownId) { setTabs(drawn.filter((x) => x !== id)); return; }
    const next = afterDelete(drawn, id, list.map((w) => w.id));
    const ids = drawn.filter((x) => x !== id);
    if (next) { kept = { ...kept, trail: visit(kept.trail, next) }; setTabs(ids, next); return; }
    const b = blankWorkflow(t('workflows.new'));
    setBlank(b);
    setTabs([...ids, b.id], b.id);
  };

  const runs = useRuns((s) => s.byWorkflow);
  const tabs: TabInfo[] = drawn.flatMap((id) => {
    const w = id === blank.id ? blank : list.find((x) => x.id === id);
    if (!w) return [];
    const latest = runs[id]?.[0];
    return [{ id, name: w.name, running: (latest ? isLiveRun(latest) : false) || (!!w.lastRun && isLiveRun(w.lastRun)) }];
  });
  const tabActions = {
    onOpen: pick,
    onNew: newTab,
    onClose: (id: string) => closed(closeTab(drawn, shownId, id)),
    onCloseOthers: (id: string) => closed(closeOthers(drawn, shownId, id)),
    onCloseRight: (id: string) => closed(closeRight(drawn, shownId, id)),
    onMove: (id: string, index: number) => setTabs(moveTab(drawn, id, index)),
  };

  // a new workflow's start offers the one before it, a step back
  const before = !current && canGo.back ? step(kept.trail, -1, known) : null;
  const backTo = before ? list.find((w) => w.id === before.ids[before.at]) : undefined;

  if (old) return <PageFrame title={t('workflows.title')} className="wf-root"><div className="wf-box grid place-items-center px-6 text-center text-copy text-[var(--wf-fg-2)]">{t('workflows.tooOld')}</div></PageFrame>;
  return (
    shown ? (
      <BoardGuard key={shown.id}>
        <Page
          workflow={shown}
          blank={!current}
          list={list}
          tabs={tabs}
          tabActions={tabActions}
          onPick={pick}
          onCreated={created}
          onDeleted={deleted}
          onGo={go}
          canGo={canGo}
          refreshing={loading && !!data}
          back={backTo ? { name: backTo.name, onOpen: () => go(-1) } : undefined}
        />
      </BoardGuard>
    ) : (
      <PageFrame title={t('workflows.title')} className="wf-root">
        <div className="wf-box grid place-items-center"><Spinner size={28} className="wf-opening text-[var(--wf-fg)]" /></div>
      </PageFrame>
    )
  );
}

/** the workflow a page with none shows: a trigger on an empty board, kept on screen only until it's edited, run or renamed */
function blankWorkflow(name: string): Workflow {
  const now = Date.now();
  const id = newId('wfl');
  blanks.add(id);
  return { id, name, enabled: true, nodes: [WorkflowNodeSchema.parse({ id: newId('wfn'), kind: 'trigger', x: 0, y: 0, trigger: { type: 'manual' } })], edges: [], groups: [], createdAt: now, updatedAt: now } as Workflow;
}

function Page({ workflow: w, blank, list, tabs, tabActions, onPick, onCreated, onDeleted, onGo, canGo, refreshing, back }: {
  workflow: Workflow; blank: boolean; list: Workflow[]; tabs: TabInfo[]; tabActions: Omit<TabActions, 'onRename'>; onPick: (id: string) => void;
  onCreated: (from: string, id: string) => void; onDeleted: (id: string) => void; onGo: (step: -1 | 1) => void; canGo: { back: boolean; forward: boolean };
  /** the list on screen is the one kept from before, being read again from the computer */
  refreshing: boolean;
  /** the workflow a new one was opened from, a click away on its start */
  back?: { name: string; onOpen: () => void };
}) {
  const t = useT();
  const bots = useStore((s) => s.bots);
  const connected = useStore((s) => s.conn === 'connected');
  const role = useMemo(() => connectionRole(), [connected]); // eslint-disable-line react-hooks/exhaustive-deps
  const lock = lockOf({ newer: needsNewerApp(w), role });
  const readOnly = !!lock;
  const access = useMemo(() => ({ owner: role === 'owner', readOnly }), [role, readOnly]);
  // a workflow that can't be changed here says why, once each time it opens
  useEffect(() => {
    if (lock) pushToast({ id: `workflow-lock:${w.id}`, title: t(lock === 'newer' ? 'workflows.lock.newer' : 'workflows.lock.viewOnly'), level: 'info' });
  }, [w.id, lock]); // eslint-disable-line react-hooks/exhaustive-deps
  // a blank workflow is saved (created) the first time it's changed, run or renamed, then the page moves onto it
  const created = useRef<Promise<string | undefined> | null>(null);
  const latest = useRef<BoardDoc>({ nodes: w.nodes, edges: w.edges, groups: w.groups });
  const create = (patch: { name?: string; enabled?: boolean } = {}, doc = latest.current): Promise<string | undefined> => {
    created.current ??= createWorkflow({ ...patch, nodes: doc.nodes, edges: doc.edges, groups: doc.groups }).then((x) => {
      if (!x) { created.current = null; return undefined; }
      if (latest.current !== doc) void saveWorkflow(x.id, latest.current);
      onCreated(w.id, x.id);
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
  const [renaming, setRenaming] = useState<string | null>(null);
  const [minimap, setMinimapState] = useState(kept.minimap);
  const [hud, setHudState] = useState(kept.hud);
  const setMinimap = (on: boolean) => { kept = { ...kept, minimap: on }; setMinimapState(on); };
  const setHud = (on: boolean) => { kept = { ...kept, hud: on }; setHudState(on); };
  const compact = useCompact(size.w);
  const updating = useLater(refreshing, UPDATING_AFTER_MS);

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
  // an empty board (or a new one not yet touched) offers workflows to start from, until Blank is picked
  const [startDismissed, setStartDismissed] = useState(false);
  const starting = !startDismissed && !viewingPast && !readOnly && (board.doc.nodes.length === 0 || (blank && board.doc.nodes === w.nodes));
  const offered = useMemo(() => (starting ? templatesOffered(bots.length > 0) : []), [starting, bots.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  const startFrom = (tpl: WorkflowTemplate) => {
    const made = templateBoard(tpl, { botId: bots[0]?.id });
    if (!made) return;
    const doc: BoardDoc = { nodes: made.nodes, edges: made.edges, groups: [] };
    const patch = { ...(w.name === t('workflows.new') ? { name: templateTitle(tpl) } : {}), ...(templateStartsItself(tpl) && w.enabled ? { enabled: false } : {}) };
    if (blank) void create(patch, doc);
    else if (Object.keys(patch).length) void saveWorkflow(w.id, patch);
    board.change(doc);
    board.setSelected(new Set());
    requestAnimationFrame(() => handle.current?.fit());
  };

  const start = async (o: { from?: string; only?: boolean; dryRun?: boolean } = {}) => {
    board.flush();
    setViewing(null);
    const id = blank ? await create() : w.id;
    if (id) await runWorkflow(id, o);
  };
  const onCamera = useCallback((c: Camera) => setCam(c), []);

  return (
    <WorkflowAccessContext.Provider value={access}>
    <PageFrame
      title={t('workflows.title')}
      titleHidden
      className="wf-root"
      lead={(
        <TopBar
          tabs={tabs}
          current={w.id}
          canGo={canGo}
          onGo={onGo}
          readOnly={lock === 'viewOnly'}
          renaming={renaming}
          onRenaming={(id) => setRenaming(readOnly && id === w.id ? null : id)}
          actions={{ ...tabActions, onRename: (id, name) => { if (id !== w.id) void saveWorkflow(id, { name }); else if (!readOnly) save({ name }); } }}
        />
      )}
      actions={(
        <RunControls
          runs={runs}
          current={run}
          viewing={viewingPast}
          paused={paused}
          canRun={!readOnly && board.doc.nodes.length > 0}
          onRun={() => void start()}
          onStop={(id) => void stopRun(id)}
          onView={setViewing}
          onResume={readOnly ? undefined : () => save({ enabled: true })}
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
          readOnly={readOnly}
          onCamera={onCamera}
          onRunStep={(id, only) => void start({ from: id, only })}
          onRunAll={() => { if (board.doc.nodes.length && !viewingPast && !readOnly) void start(); }}
          onStop={() => { if (run) void stopRun(run.id); }}
          onRetry={() => { if (run) void retryRun(run.id); }}
          onAnswer={(nodeId, approve, note) => { if (run) void answerRun(run.id, approve, note, nodeId); }}
          hud={{ shown: hud, toggle: () => setHud(!hud) }}
        />
        {starting ? <StartPicker templates={offered} onTemplate={startFrom} onBlank={() => setStartDismissed(true)} open={back} cover={board.doc.nodes.length > 0} /> : null}
        {updating ? <div data-hud aria-hidden className="wf-updating"><Spinner size={14} />{t('workflows.updating')}</div> : null}
        <div role="status" className="sr-only">{updating ? t('workflows.updating') : ''}</div>
        {hud ? (
          <>
            <Switcher workflow={w} blank={blank} readOnly={readOnly} onSave={save} onRename={() => setRenaming(w.id)} list={list} onPick={onPick} onNew={tabActions.onNew} onDeleted={onDeleted} onDryRun={() => void start({ dryRun: true })} canRun={board.doc.nodes.length > 0} hasSchedule={hasSchedule} />
            <ToolBar tool={tool} onTool={setTool} onSearch={() => handle.current?.openSearch()} onAdd={() => handle.current?.openAdd()} compact={compact} readOnly={viewingPast || readOnly} />
            <ZoomBar
              cam={cam}
              onZoomBy={(f) => handle.current?.zoomBy(f)}
              onZoomTo={(z) => handle.current?.zoomTo(z)}
              onFit={() => handle.current?.fit()}
              onTidy={() => handle.current?.tidy()}
              canTidy={!viewingPast && !readOnly && canTidy}
              minimap={minimap}
              onMinimap={() => setMinimap(!minimap)}
            />
            {minimap && !compact ? <Minimap nodes={board.doc.nodes} cam={cam} view={size} onMove={(c) => handle.current?.setCamera(c)} /> : null}
          </>
        ) : null}
      </div>
    </div>
    </PageFrame>
    </WorkflowAccessContext.Provider>
  );
}

/** a refresh that takes longer than this says so on the board */
const UPDATING_AFTER_MS = 400;

/** `on`, once it has stayed on for `ms` (a quick refresh shows nothing) */
function useLater(on: boolean, ms: number): boolean {
  const [later, setLater] = useState(false);
  useEffect(() => {
    if (!on) { setLater(false); return; }
    const id = setTimeout(() => setLater(true), ms);
    return () => clearTimeout(id);
  }, [on, ms]);
  return later;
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
