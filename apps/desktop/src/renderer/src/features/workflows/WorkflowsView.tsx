// Workflows: each one a board of steps joined by connections (protocol workflows.ts), filling the window beside the
// rail. Over the board, a bar: back and forward through the workflows seen, the open workflows as tabs (Tabs.tsx,
// kept between runs of the app) and + for a new one, then how its runs go, Paused, its history and Run workflow. On the
// board, All workflows (every workflow and this one's actions), the tools, the zoom bar and the minimap. Picking a past
// run shows it on the board, read-only, until Back to latest. With none, or after +, a blank one opens on the board,
// saved once it is changed, run or renamed.
import { Component, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { WorkflowNodeSchema, isLiveRun, newId, type Workflow, type WorkflowVersion, type WorkflowVersionInfo } from '@appubot/protocol';
import { nodeSize, type WorkflowFile } from '@appubot/chat-core';
import { Button } from '../../components/ui';
import { PageFrame } from '../../components/layout/PageHeader';
import { useRemembered } from '../../lib/remembered';
import { dismissToast, pushToast, useStore } from '../../lib/store';
import { useT } from '../../lib/i18n';
import { activeComputer } from '../../lib/gateway';
import { useBoard, type BoardDoc } from './useBoard';
import { BoardCanvas, type BoardHandle, type Tool } from './Board';
import { Minimap, RunControls, ToolBar, ZoomBar, useCompact } from './Hud';
import type { Camera } from './geometry';
import { TopBar, type TabActions, type TabInfo } from './Tabs';
import { NO_TRAIL, afterDelete, canStep, closeOthers, closeRight, closeTab, moveTab, openTab, readLast, readTabs, replaceTab, shownTabs, step, visit, writeLast, writeTabs, type Trail } from './tabsModel';
import { Switcher } from './Switcher';
import { VersionBar } from './Versions';
import { ImportDialog, exportWorkflow, pickWorkflowFile } from './WorkflowFile';
import { WORKFLOWS_KEY, answerRun, asWorkflows, createWorkflow, deleteWorkflow, loadOlderRuns, loadRuns, loadVersion, loadVersions, restoreVersion, useVersions, loadWorkflows, retryRun, runWorkflow, saveWorkflow, stopRun, useRuns } from './workflowsClient';
import { cameraOn } from './runTone';
import './workflows.css';

/** the way back and forward through the workflows seen, the HUD's choices and the blank workflow, kept while the app runs */
let kept: { trail: Trail; minimap: boolean; hud: boolean; blank: Workflow | null } = { trail: NO_TRAIL, minimap: false, hud: true, blank: null };

export { RUN_TONE } from './Switcher';

/** blank workflows' ids: never kept as open tabs (a blank one isn't saved anywhere) */
const blanks = new Set<string>();
const NO_VERSIONS: WorkflowVersionInfo[] = [];
/** a version on screen is never saved */
const keepNothing = (): void => {};
/** how long a deleted workflow can be brought back */
const DELETE_UNDO_MS = 8000;
const store = (): Storage | undefined => (typeof localStorage === 'undefined' ? undefined : localStorage);
const opened = (computer: string) => ({ computer, ids: readTabs(store(), computer), picked: readLast(store(), computer) ?? null });

export function WorkflowsView() {
  const t = useT();
  const { data, failed } = useRemembered<unknown>(WORKFLOWS_KEY, loadWorkflows);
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

  const deletedRef = useRef(deleted);
  deletedRef.current = deleted;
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

  return (
    shown ? (
      <BoardGuard key={shown.id}><Page workflow={shown} blank={!current} list={list} tabs={tabs} tabActions={tabActions} onPick={pick} onCreated={created} onDeleted={(id) => deletedRef.current(id)} onGo={go} canGo={canGo} /></BoardGuard>
    ) : (
      <PageFrame title={t('workflows.title')} className="wf-root"><div className="wf-box" /></PageFrame>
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

function Page({ workflow: w, blank, list, tabs, tabActions, onPick, onCreated, onDeleted, onGo, canGo }: {
  workflow: Workflow; blank: boolean; list: Workflow[]; tabs: TabInfo[]; tabActions: Omit<TabActions, 'onRename'>; onPick: (id: string) => void;
  onCreated: (from: string, id: string) => void; onDeleted: (id: string) => void; onGo: (step: -1 | 1) => void; canGo: { back: boolean; forward: boolean };
}) {
  const t = useT();
  const bots = useStore((s) => s.bots);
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
  // a saved version on screen: its board, read-only, in place of the live one (which stays as it was underneath)
  const [preview, setPreview] = useState<WorkflowVersion | null>(null);
  const previewed = useMemo(() => (preview ? { ...w, nodes: preview.nodes, edges: preview.edges, groups: preview.groups } : w), [preview, w]);
  const previewBoard = useBoard(previewed, keepNothing);
  const versions = useVersions((s) => s.byWorkflow[w.id]) ?? NO_VERSIONS;
  const opening = useRef(0);
  const openVersion = async (id: string | null) => {
    const ticket = ++opening.current;
    if (id === null) { setPreview(null); return; }
    board.flush();
    const v = await loadVersion(w.id, id);
    if (ticket === opening.current && v) { setViewing(null); setPreview(v); }
  };
  const makeCurrent = async () => {
    if (!preview) return;
    board.flush();
    const v = preview;
    opening.current++;
    setPreview(null);
    await restoreVersion(w.id, v.id).catch(() => undefined);
  };
  useEffect(() => {
    if (!preview) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('[role="menu"],[role="dialog"]')) { e.preventDefault(); opening.current++; setPreview(null); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [preview]);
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

  useEffect(() => { if (!blank) { void loadRuns(w.id); void loadVersions(w.id); } }, [w.id, blank]);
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

  // Delete workflow: the board empties and a notice offers Undo for 8 seconds (held while the pointer is on it); once
  // it goes, or the page moves on, the workflow is deleted and the nearest tab opens
  const [deleting, setDeleting] = useState(false);
  const [importing, setImporting] = useState<WorkflowFile | null>(null);
  const settleDelete = useRef<(() => void) | null>(null);
  const remove = () => {
    if (deleting || blank) return;
    board.flush();
    const id = w.id;
    setDeleting(true);
    let settled = false;
    let toast = '';
    let off = () => {};
    const settle = (undo: boolean) => {
      if (settled) return;
      settled = true;
      settleDelete.current = null;
      off();
      dismissToast(toast);
      if (undo) { setDeleting(false); return; }
      onDeleted(id);
      void deleteWorkflow(id).catch(() => undefined);
    };
    toast = pushToast({ title: t('workflows.deletedName', { name: w.name }), level: 'info', life: DELETE_UNDO_MS, actions: [{ label: t('workflows.undo'), primary: true, onClick: () => settle(true) }] });
    off = useStore.subscribe((s) => { if (!s.toasts.some((x) => x.id === toast)) settle(false); });
    settleDelete.current = () => settle(false);
  };
  useEffect(() => () => settleDelete.current?.(), []);

  return (
    <PageFrame
      title={t('workflows.title')}
      titleHidden
      className="wf-root"
      lead={<TopBar tabs={tabs} current={w.id} readOnly={!!preview} canGo={canGo} onGo={onGo} renaming={renaming} onRenaming={setRenaming} actions={{ ...tabActions, onRename: (id, name) => { if (id === w.id) save({ name }); else void saveWorkflow(id, { name }); } }} />}
      actions={deleting ? null : (
        <RunControls
          runs={runs}
          current={run}
          viewing={viewingPast}
          paused={paused}
          canRun={board.doc.nodes.length > 0 && !preview}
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
      <div ref={box} className="wf-box" data-deleted={deleting ? '' : undefined} inert={deleting || undefined}>
        <BoardCanvas
          ref={handle}
          board={preview ? previewBoard : board}
          bots={bots}
          tool={preview ? 'select' : tool}
          run={preview ? undefined : run}
          viewingPast={viewingPast || !!preview}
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
            <Switcher workflow={w} blank={blank} onSave={save} onDelete={remove} list={list} onPick={onPick} onNew={tabActions.onNew} onDryRun={() => void start({ dryRun: true })} canRun={board.doc.nodes.length > 0} hasSchedule={hasSchedule} versions={versions} viewing={preview?.id ?? null} versionsDisabled={!!run && isLiveRun(run)} onVersion={(id) => void openVersion(id)} onExport={() => exportWorkflow({ ...w, ...board.doc }, bots)} onImport={() => pickWorkflowFile(setImporting)} />
            {preview ? <VersionBar at={preview.at} onBack={() => void openVersion(null)} onMakeCurrent={() => void makeCurrent()} /> : <ToolBar tool={tool} onTool={setTool} onSearch={() => handle.current?.openSearch()} onAdd={() => handle.current?.openAdd()} compact={compact} readOnly={viewingPast} />}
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
      {importing ? <ImportDialog file={importing} bots={bots} onClose={() => setImporting(null)} onImported={(x) => onPick(x.id)} /> : null}
    </div>
    </PageFrame>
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
