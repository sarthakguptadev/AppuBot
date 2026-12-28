// Workflows: each one a board of steps joined by connections (protocol workflows.ts), filling the window beside the
// rail. Over the board, a bar: back and forward through the workflows seen, the open workflows as tabs (Tabs.tsx,
// kept between runs of the app) and + for a new one, then how its runs go, Paused, its history and Run workflow. On the
// board, All workflows (every workflow and this one's actions), the tools, the zoom bar and the minimap. Picking a past
// run shows it on the board, read-only, until Back to latest. With none, or after +, a blank one opens on the board,
// saved once it is changed, run or renamed.
// The web has no bar: the board runs to the top, the run controls float on it, and All workflows and the name beside it
// (Switcher.tsx) do what the tabs do in the app; a blank workflow left untouched is gone.
import { createPortal } from 'react-dom';
import { Component, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { WorkflowNodeSchema, isLiveRun, newId, type Workflow, type WorkflowVersion, type WorkflowVersionInfo } from '@appubot/protocol';
import { nodeSize, templateBoard, templateStartsItself, templateTitle, templatesOffered, type WorkflowFile, type WorkflowTemplate } from '@appubot/chat-core';
import { Button, Icon, StatusOrb } from '../../components/ui';
import { AlertCircle, WifiOff } from '../../components/ui/icons';
import { PageFrame, PageHistoryNav } from '../../components/layout/PageHeader';
import { useStartRead } from '../../components/layout/StartScreen';
import { goHistory, useHistoryCan, workflowBehind } from '../../components/layout/chatNav';
import { closeWorkflowTab, workflowSaved } from '../../components/layout/chatTabState';
import { IS_WEB } from '../../lib/platform';
import { TAB_ROW } from '../../lib/tabRow';
import { useRemembered } from '../../lib/remembered';
import { dismissToast, pushToast, setState, useStore } from '../../lib/store';
import { useT } from '../../lib/i18n';
import { activeComputer, connectionRole } from '../../lib/gateway';
import { docOf, useBoard, type BoardDoc } from './useBoard';
import { BoardCanvas, type BoardHandle, type Tool } from './Board';
import { Minimap, RunControls, ToolBar, ZoomBar, useCompact } from './Hud';
import { textSizeIn } from './annotations';
import type { Camera } from './geometry';
import { TopBar, type TabActions, type TabInfo } from './Tabs';
import { NO_TRAIL, afterDelete, canStep, closeOthers, closeRight, closeTab, moveTab, openTab, readLast, readTabs, replaceTab, shownTabs, step, visit, writeLast, writeTabs, type Trail } from './tabsModel';
import { Switcher, startsItself } from './Switcher';
import { VersionBar } from './Versions';
import { ImportDialog, exportWorkflow, pickWorkflowFile } from './WorkflowFile';
import { StartPicker } from './StartPicker';
import { WorkflowAccessContext, lockOf, type WorkflowLock } from './access';
import { setWorkflowOnScreen, takeStep, takeWanted, useWanted } from './madeToast';
import { WORKFLOWS_KEY, needsNewerApp, useWorkflowSupport, answerRun, asWorkflows, createWorkflow, deleteWorkflow, loadOlderRuns, loadRuns, loadVersion, loadVersions, loadWorkflows, restoreVersion, useVersions, retryRun, runWorkflow, saveWorkflow, stopRun, useRuns } from './workflowsClient';
import { blankWorkflows as blanks } from './openWorkflows';
import { cameraOn } from './runTone';
import { toolForKey } from './toolStyle';
import { WorkflowChatDock } from './WorkflowChat';
import { trackChanges } from './workflowChatClient';
import { moveKept } from './chatSession';
import { forgetBoardSyncs } from './boardSync';
import type { Placement } from './chatLayout';
import './workflows.css';
import { NOWHERE } from '../../lib/said';

/** the HUD's choices, kept while the app runs */
let kept = { minimap: false, hud: true };
/** per computer, kept while the app runs: the way back and forward through the workflows seen, and the blank (unsaved)
 * workflows open as tabs (+ opens one each time; none is saved until it's changed, run or renamed) */
const trails = new Map<string, Trail>();
const blankTabs = new Map<string, Workflow[]>();
/** the workflows whose start (the workflows to start from) Blank put away, kept while the app runs */
const startsDismissed = new Set<string>();
/** a blank workflow saved under a new id keeps its page (its undo, camera, tool and chat) under the id it had */
const pageKeys = new Map<string, string>();
/** forgets the session's back and forward and its blank tabs (a new session, and between tests) */
export function forgetWorkflowSession(): void { trails.clear(); blankTabs.clear(); pageKeys.clear(); startsDismissed.clear(); forgetBoardSyncs(); }

export { RUN_TONE } from './Switcher';

const NO_IDS: string[] = [];
const NO_VERSIONS: WorkflowVersionInfo[] = [];
/** a version on screen is never saved */
const keepNothing = (): void => {};
/** how long a deleted workflow can be brought back */
const DELETE_UNDO_MS = 8000;
const store = (): Storage | undefined => (typeof localStorage === 'undefined' ? undefined : localStorage);
const opened = (computer: string) => ({ computer, ids: readTabs(store(), computer), picked: readLast(store(), computer) ?? null });

/** a step opened from a notice is kept in the middle this long while its card grows (its run and question coming in) */
const SETTLE_MS = 4000;

/**
 * Centres step `id` now and again each time its card changes size, until `SETTLE_MS` have passed or the person moves
 * the board; returns the stop.
 */
function keepCentred(stage: HTMLElement | null, id: string, center: () => void): () => void {
  let frame = requestAnimationFrame(center);
  if (!stage) return () => cancelAnimationFrame(frame);
  const ro = new ResizeObserver(() => { cancelAnimationFrame(frame); frame = requestAnimationFrame(center); });
  const watch = () => { const el = stage.querySelector(`[data-node="${CSS.escape(id)}"]`); if (el) ro.observe(el); else frame = requestAnimationFrame(watch); };
  watch();
  const stop = () => {
    ro.disconnect();
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    stage.removeEventListener('pointerdown', stop, true);
    stage.removeEventListener('wheel', stop, true);
  };
  const timer = setTimeout(stop, SETTLE_MS);
  stage.addEventListener('pointerdown', stop, true);
  stage.addEventListener('wheel', stop, true);
  return stop;
}

export function WorkflowsView() {
  const t = useT();
  const { data, failed, loading, reload } = useRemembered<unknown>(WORKFLOWS_KEY, loadWorkflows);
  const old = useWorkflowSupport((s) => s.old.includes(activeComputer()));
  const list = useMemo(() => asWorkflows(data).sort((a, b) => a.createdAt - b.createdAt), [data]);
  const known = useMemo(() => new Set(list.map((w) => w.id)), [list]);
  const computer = activeComputer();
  const connected = useStore((s) => s.conn === 'connected');
  const role = useMemo(() => connectionRole(), [connected]); // eslint-disable-line react-hooks/exhaustive-deps
  const [tabState, setTabState] = useState(() => opened(computer));
  // where the open tabs are a row over the page, they hold the workflow on screen and this page keeps none of its own
  const onTab = useStore((s) => s.workflowId);
  const tabsNow = TAB_ROW ? { computer, ids: NO_IDS, picked: onTab ?? readLast(store(), computer) ?? null } : tabState.computer === computer ? tabState : opened(computer);
  const [, bump] = useState(0);
  const trail = trails.get(computer) ?? NO_TRAIL;
  const setTrail = (next: Trail) => { trails.set(computer, next); };
  const blanksHere = blankTabs.get(computer) ?? [];
  const setBlanks = (next: Workflow[]) => { blankTabs.set(computer, next); bump((n) => n + 1); };
  // with nothing saved and no blank tab open, a blank workflow is on screen (it becomes a tab once shown)
  const [spare, setSpare] = useState(() => blankWorkflow(t('workflows.new')));
  const blankOf = (id: string | null) => (id ? blanksHere.find((b) => b.id === id) : undefined);
  const openIds = useMemo(() => new Set([...known, ...blanksHere.map((b) => b.id)]), [known, blanksHere]);
  // the workflows last listed: the one on screen gone from the list was deleted (here or elsewhere)
  const listed = useRef<string[]>([]);
  const goneTo = (id: string): Workflow | undefined => {
    if (!listed.current.includes(id)) return undefined;
    const next = afterDelete(tabsNow.ids.filter((x) => x === id || known.has(x)), id, listed.current.filter((x) => x === id || known.has(x)));
    return next ? list.find((w) => w.id === next) : undefined;
  };
  const pickedBlank = blankOf(tabsNow.picked);
  const current = pickedBlank ? undefined : list.find((w) => w.id === tabsNow.picked) ?? (tabsNow.picked ? goneTo(tabsNow.picked) : undefined) ?? list[0];
  const loaded = !!data || failed;
  const shown = current ?? pickedBlank ?? (loaded ? blanksHere[0] ?? spare : undefined);
  const shownId = shown?.id ?? '';
  const lock = shown ? lockOf({ newer: needsNewerApp(shown), role }) : undefined;
  const drawn = shown ? shownTabs(openTab(tabsNow.ids, shownId), openIds, shownId) : [];

  const setTabs = (ids: string[], picked = tabsNow.picked) => {
    if (TAB_ROW) { if (picked !== onTab) setState({ workflowId: picked }); return; }
    writeTabs(store(), computer, ids.filter((id) => !blanks.has(id)));
    setTabState({ computer, ids, picked });
  };
  // the open tabs keep up with the list: the workflow on screen joins them, deleted ones leave
  useEffect(() => {
    if (loaded) listed.current = list.map((w) => w.id);
    if (!loaded || !shown) return;
    if (blanks.has(shown.id) && !blankOf(shown.id)) setBlanks([...blanksHere, shown]);
    const ids = shownTabs(openTab(tabsNow.ids, shownId), openIds, shownId);
    if (TAB_ROW ? onTab !== shownId : ids.join('\n') !== tabsNow.ids.join('\n') || tabsNow.picked !== shownId) setTabs(ids, shownId);
    if (current) writeLast(store(), computer, current.id);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (id: string) => {
    if (id === shownId) return;
    setTrail(visit(trail, id, shownId || undefined));
    setTabs(openTab(drawn, id), id);
  };
  useEffect(() => { setWorkflowOnScreen(shownId || null); return () => setWorkflowOnScreen(null); }, [shownId]);
  const wanted = useWanted((s) => s.id);
  useEffect(() => {
    const id = takeWanted((x) => known.has(x));
    if (id) pick(id);
  }, [known, wanted]); // eslint-disable-line react-hooks/exhaustive-deps
  // the arrows step through the workflows opened here first, then on to the window's own places (the page before)
  const app = useHistoryCan();
  const go = (by: -1 | 1) => {
    if (TAB_ROW) { goHistory(by < 0 ? 'back' : 'forward'); return; }
    const next = step(trail, by, openIds);
    const id = next?.ids[next.at];
    if (!next || !id) { goHistory(by < 0 ? 'back' : 'forward'); return; }
    setTrail(next);
    setTabs(openTab(drawn, id), id);
  };
  const own = { back: canStep(trail, -1, openIds), forward: canStep(trail, 1, openIds) };
  const canGo = { back: own.back || app.back, forward: own.forward || app.forward };

  // + opens a new blank workflow in a new tab at the end of the row; nothing is saved yet
  const newTab = () => {
    const b = blankWorkflow(t('workflows.new'));
    setBlanks([...blanksHere, b]);
    setTrail(visit(trail, b.id, shownId || undefined));
    setTabs(openTab(drawn, b.id), b.id);
  };
  // a blank workflow was saved: its tab keeps its place under the new id (and stays on screen if it was)
  const created = (from: string, id: string) => {
    pageKeys.set(id, pageKeys.get(from) ?? from);
    moveKept(from, id);
    setBlanks((blankTabs.get(computer) ?? []).filter((b) => b.id !== from));
    if (from === spare.id) setSpare(blankWorkflow(t('workflows.new')));
    const now = trails.get(computer) ?? NO_TRAIL;
    setTrail({ ...now, ids: now.ids.map((x) => (x === from ? id : x)) });
    workflowSaved(from, id);
    if (!TAB_ROW) setTabState((st) => {
      const ids = replaceTab(st.computer === computer ? st.ids : drawn, from, id);
      writeTabs(store(), computer, ids.filter((x) => !blanks.has(x)));
      return { computer, ids, picked: st.picked === from ? id : st.picked };
    });
  };
  /** a blank tab closed: it's gone (nothing of it was saved) */
  const dropBlanks = (ids: string[]) => { const left = blanksHere.filter((b) => ids.includes(b.id)); if (left.length !== blanksHere.length) setBlanks(left); };
  const closed = (r: { ids: string[]; open?: string } | null) => {
    if (!r) return;
    if (r.open) setTrail(visit(trail, r.open, shownId || undefined));
    dropBlanks(r.ids);
    setTabs(r.ids, r.open ?? tabsNow.picked);
  };
  // the workflow on screen was deleted: the nearest open tab takes over, else the next in the list, else a blank one
  const deleted = (id: string) => {
    if (TAB_ROW && closeWorkflowTab(id)) return;
    if (id !== shownId) { setTabs(drawn.filter((x) => x !== id)); return; }
    const ids = drawn.filter((x) => x !== id);
    const next = afterDelete(drawn.filter((x) => !blanks.has(x)), id, list.map((w) => w.id)) ?? ids.find((x) => blanks.has(x));
    if (next) { setTrail(visit(trail, next)); setTabs(openTab(ids, next), next); return; }
    const b = blankWorkflow(t('workflows.new'));
    setBlanks([...blanksHere, b]);
    setTabs([...ids, b.id], b.id);
  };
  // a delete settles seconds after it's asked for (Undo), so it goes through what's current then
  const deletedRef = useRef(deleted);
  deletedRef.current = deleted;
  // renaming a tab: the one on screen through its page (a blank one is saved by it), another blank one is saved with
  // the name, a saved one is renamed
  const pageApi = useRef<{ rename: (name: string) => void } | null>(null);
  const renameTab = (id: string, name: string) => {
    if (id === shownId) { if (!lock) pageApi.current?.rename(name); return; }
    const b = blankOf(id);
    if (!b) { void saveWorkflow(id, { name }); return; }
    void createWorkflow({ name, ...docOf(b) }).then((x) => { if (x) created(id, x.id); });
  };
  const [renaming, setRenaming] = useState<string | null>(null);
  /** a tab renamed in place: not the one on screen while it can't be changed */
  const renameIn = (id: string | null) => setRenaming(lock && id === shownId ? null : id);
  const [actionsAt, setActionsAt] = useState<HTMLDivElement | null>(null);

  const runs = useRuns((s) => s.byWorkflow);
  const tabs: TabInfo[] = drawn.flatMap((id) => {
    const w = id === shownId ? shown : blankOf(id) ?? list.find((x) => x.id === id);
    if (!w) return [];
    const latest = runs[id]?.[0];
    return [{ id, name: w.name, running: (latest ? isLiveRun(latest) : false) || (!!w.lastRun && isLiveRun(w.lastRun)) }];
  });
  const tabActions: TabActions = {
    onOpen: pick,
    onNew: newTab,
    onClose: (id: string) => closed(closeTab(drawn, shownId, id)),
    onCloseOthers: (id: string) => closed(closeOthers(drawn, shownId, id)),
    onCloseRight: (id: string) => closed(closeRight(drawn, shownId, id)),
    onMove: (id: string, index: number) => setTabs(moveTab(drawn, id, index)),
    onRename: renameTab,
  };

  // a new workflow's start offers the one before it, a step back
  const before = !current && !TAB_ROW && own.back ? step(trail, -1, openIds) : null;
  const beforeId = TAB_ROW ? (!current && app.back ? workflowBehind() : undefined) : before?.ids[before.at];
  const backTo = beforeId ? list.find((w) => w.id === beforeId) : undefined;

  useStartRead('workflows', !!shown || old || failed);
  // the list couldn't be read (and none is kept from before): said in place of the board, never a blank one to edit
  if (failed && !data && !old) return <PageFrame bare={IS_WEB} titleHidden={IS_WEB} title={t('workflows.title')} className="wf-root" lead={<PageHistoryNav />}><div className="wf-box flex"><BoardFailed text={t('workflows.loadFailed')} onRetry={() => void reload()} /></div></PageFrame>;
  if (old) return <PageFrame bare={IS_WEB} titleHidden={IS_WEB} title={t('workflows.title')} className="wf-root" lead={<PageHistoryNav />}><div className="wf-box grid place-items-center px-6 text-center text-copy text-[var(--wf-fg-2)]">{t('workflows.tooOld')}</div></PageFrame>;
  // the bar over the board stays put while the board under it changes with the tab picked (so the picked tab's shape
  // slides, and focus and the row's scroll stay); the page's run controls go into its end
  return (
    <PageFrame
      title={t('workflows.title')}
      titleHidden
      bare={IS_WEB}
      className="wf-root"
      computer
      lead={shown ? <TopBar tabs={tabs} current={shownId} canGo={canGo} onGo={go} readOnly={lock === 'viewOnly'} renaming={renaming} onRenaming={renameIn} actions={tabActions} /> : <PageHistoryNav />}
      actions={<div ref={setActionsAt} className="contents" />}
    >
      {shown ? (
        <BoardGuard key={pageKeys.get(shown.id) ?? shown.id}>
          <Page
            workflow={shown}
            blank={!current}
            list={list}
            onPick={pick}
            onNew={newTab}
            onCreated={created}
            onDeleted={(id) => deletedRef.current(id)}
            api={pageApi}
            actionsAt={actionsAt}
            refreshing={loading && !!data}
            back={backTo ? { name: backTo.name, onOpen: () => go(-1) } : undefined}
            lock={lock}
            owner={role === 'owner'}
          />
        </BoardGuard>
      ) : <div className="wf-box grid place-items-center"><StatusOrb loading state="working" size={40} className="wf-opening" /></div>}
    </PageFrame>
  );
}

/** the workflow a page with none shows: a trigger on an empty board, kept on screen only until it's edited, run or renamed */
function blankWorkflow(name: string): Workflow {
  const now = Date.now();
  const id = newId('wfl');
  blanks.add(id);
  return { id, name, enabled: true, nodes: [WorkflowNodeSchema.parse({ id: newId('wfn'), kind: 'trigger', x: 0, y: 0, trigger: { type: 'manual' } })], edges: [], groups: [], annotations: [], strokes: [], createdAt: now, updatedAt: now } as Workflow;
}

function Page({ workflow: w, blank, list, onPick, onNew, onCreated, onDeleted, api, actionsAt, refreshing, back, lock, owner }: {
  workflow: Workflow; blank: boolean; list: Workflow[]; onPick: (id: string) => void; onNew: () => void;
  onCreated: (from: string, id: string) => void; onDeleted: (id: string) => void;
  /** what the bar over the board asks of this page: renaming the workflow on screen */
  api: { current: { rename: (name: string) => void } | null };
  /** where the run controls go, at the end of the bar over the board */
  actionsAt: HTMLElement | null;
  /** the list on screen is the one kept from before, being read again from the computer */
  refreshing: boolean;
  /** the workflow a new one was opened from, a click away on its start */
  back?: { name: string; onOpen: () => void };
  /** why this workflow can't be changed here, if it can't */
  lock: WorkflowLock | undefined;
  /** this window is the computer's owner */
  owner: boolean;
}) {
  const t = useT();
  const bots = useStore((s) => s.bots);
  const readOnly = !!lock;
  const access = useMemo(() => ({ owner, readOnly }), [owner, readOnly]);
  // a workflow that can't be changed here says why, once each time it opens
  useEffect(() => {
    if (!lock) return undefined;
    const id = pushToast({ id: `workflow-lock:${w.id}`, title: t(lock === 'newer' ? 'workflows.lock.newer' : 'workflows.lock.viewOnly'), level: 'info', from: NOWHERE, sticky: IS_WEB });
    return IS_WEB ? () => dismissToast(id) : undefined;
  }, [w.id, lock]); // eslint-disable-line react-hooks/exhaustive-deps
  // a blank workflow is saved (created) the first time it's changed, run or renamed, then the page moves onto it
  const created = useRef<Promise<string | undefined> | null>(null);
  const latest = useRef<BoardDoc>(docOf(w));
  const create = (patch: { name?: string; enabled?: boolean } = {}, doc = latest.current): Promise<string | undefined> => {
    created.current ??= createWorkflow({ ...patch, ...doc }).then((x) => {
      if (!x) { created.current = null; return undefined; }
      onCreated(w.id, x.id);
      return x.id;
    });
    return created.current;
  };
  const persist = useCallback((doc: BoardDoc) => { void create({}, doc); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const board = useBoard(w, blank ? persist : undefined);
  // a saved version on screen: its board, read-only, in place of the live one (which stays as it was underneath)
  const [preview, setPreview] = useState<WorkflowVersion | null>(null);
  const previewed = useMemo(() => (preview ? { ...w, nodes: preview.nodes, edges: preview.edges, groups: preview.groups, annotations: preview.annotations, strokes: preview.strokes } : w), [preview, w]);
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
    if (!preview || readOnly) return;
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
  api.current = { rename: (name) => save({ name }) };
  const runs = useRuns((s) => s.byWorkflow[w.id]) ?? [];
  const older = useRuns((s) => !!s.older[w.id]);
  const handle = useRef<BoardHandle>(null);
  const root = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [cam, setCam] = useState<Camera>({ x: 0, y: 0, zoom: 1 });
  const [tool, setTool] = useState<Tool>('select');
  const [viewing, setViewing] = useState<string | null>(null);
  const [minimap, setMinimapState] = useState(kept.minimap);
  const [hud, setHudState] = useState(kept.hud);
  const setMinimap = (on: boolean) => { kept = { ...kept, minimap: on }; setMinimapState(on); };
  const setHud = (on: boolean) => { kept = { ...kept, hud: on }; setHudState(on); };
  const compact = useCompact(size.w);
  const chatAllowed = owner && !readOnly && !preview;
  const tracked = useMemo(() => trackChanges(board.change, w.id), [board.change, w.id]);
  const [place, setPlace] = useState<Placement>({ shift: 0, lifted: false, compact: false, cover: 0 });
  const updating = useLater(refreshing, UPDATING_AFTER_MS);
  const unsaved = !preview && (board.saveState === 'offline' || board.saveState === 'failed');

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
  useEffect(() => { if (readOnly || viewingPast) setTool((x) => (x === 'select' || x === 'pan' ? x : 'select')); }, [readOnly, viewingPast]);
  const showStep = (id: string) => {
    const n = board.doc.nodes.find((x) => x.id === id);
    const h = handle.current;
    if (!n || !h) return;
    const s = nodeSize(n);
    h.setCamera(cameraOn({ x: n.x, y: n.y, w: s.w, h: s.h }, h.view, h.camera.zoom));
  };
  // a notice about a step (its bot asking, or waiting on an approval) opens the board on it, picked, with its run
  const wantedStep = useWanted((x) => x.step);
  const settling = useRef<(() => void) | null>(null);
  useEffect(() => {
    const id = takeStep(w.id, (x) => board.doc.nodes.some((n) => n.id === x));
    if (!id) return;
    setViewing(null);
    board.setSelected(new Set([id]));
    settling.current?.();
    settling.current = keepCentred(box.current, id, () => handle.current?.centerOn(id));
  }, [w.id, wantedStep, board.doc.nodes]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => settling.current?.(), []);
  const canTidy = board.doc.nodes.length > 1;
  // Run workflow (its button, Ctrl+Enter) starts a run only on the live board with none going; Stop takes over meanwhile
  const canRun = !readOnly && !preview && board.doc.nodes.length > 0;
  const going = runs.some((r) => !r.dryRun && isLiveRun(r));
  const selfStarting = startsItself(board.doc.nodes);
  const paused = !w.enabled && selfStarting;
  // an empty board (or a new one not yet touched) offers workflows to start from, until Blank is picked
  const [startDismissed, setStartDismissedHere] = useState(() => startsDismissed.has(w.id));
  const setStartDismissed = (on: boolean) => { if (on) startsDismissed.add(w.id); setStartDismissedHere(on); };
  const starting = !startDismissed && !viewingPast && !readOnly && !preview && (board.doc.nodes.length === 0 || (blank && board.doc.nodes === w.nodes));
  const offered = useMemo(() => (starting ? templatesOffered(bots.length > 0) : []), [starting, bots.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  const startFrom = (tpl: WorkflowTemplate) => {
    const made = templateBoard(tpl, { botId: bots[0]?.id });
    if (!made) return;
    const doc: BoardDoc = { ...board.doc, nodes: made.nodes, edges: made.edges, groups: [] };
    const patch = { ...(w.name === t('workflows.new') ? { name: templateTitle(tpl) } : {}), ...(templateStartsItself(tpl) && w.enabled ? { enabled: false } : {}) };
    if (blank) void create(patch, doc);
    else if (Object.keys(patch).length) void saveWorkflow(w.id, patch);
    board.change(doc);
    board.setSelected(new Set());
    requestAnimationFrame(() => handle.current?.fit());
  };

  const start = async (o: { from?: string; only?: boolean; dryRun?: boolean; replay?: boolean } = {}) => {
    setViewing(null);
    if (!blank) await board.settled();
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
    if (deleting || blank || readOnly) return;
    board.flush();
    const id = w.id;
    setDeleting(true);
    // while Undo is offered, a workflow that starts itself doesn't (it's put back as it was on Undo or a failed delete)
    const hold = w.enabled && selfStarting;
    if (hold) void saveWorkflow(id, { enabled: false });
    const putBack = () => { setDeleting(false); if (hold) void saveWorkflow(id, { enabled: true }); };
    let settled = false;
    let toast = '';
    let off = () => {};
    const settle = (undo: boolean) => {
      if (settled) return;
      settled = true;
      settleDelete.current = null;
      off();
      dismissToast(toast);
      if (undo) { putBack(); return; }
      // the workflow leaves its tab once the computer has deleted it; if it can't, it's back on the board
      void deleteWorkflow(id).then((ok) => { if (ok) onDeleted(id); else putBack(); });
    };
    toast = pushToast({ title: t('workflows.deletedName', { name: w.name }), level: 'info', life: DELETE_UNDO_MS, from: NOWHERE, onClose: () => settle(false), actions: [{ label: t('workflows.undo'), primary: true, onClick: () => settle(true) }] });
    if (!IS_WEB) off = useStore.subscribe((s) => { if (!s.toasts.some((x) => x.id === toast)) settle(false); });
    settleDelete.current = () => settle(false);
  };
  useEffect(() => () => settleDelete.current?.(), []);

  return (
    <WorkflowAccessContext.Provider value={access}>
    {actionsAt && !deleting ? createPortal(
        <RunControls
          runs={runs}
          current={run}
          viewing={viewingPast}
          paused={paused}
          canRun={canRun}
          onRun={() => void start()}
          onStop={(id) => void stopRun(id)}
          onStopAll={(ids) => { for (const id of ids) void stopRun(id); }}
          onView={setViewing}
          onResume={readOnly ? undefined : () => save({ enabled: true })}
          older={older}
          onOlder={() => void loadOlderRuns(w.id)}
          onShowStep={showStep}
        />,
      actionsAt,
    ) : null}
    <div
      ref={root}
      className="flex min-h-0 flex-1 flex-col"
      aria-label={w.name}
      onKeyDown={(e) => {
        if (!root.current?.contains(e.target as Node) || (e.target as HTMLElement).closest('input,textarea,select,[contenteditable="true"]')) return;
        const mod = e.metaKey || e.ctrlKey;
        if (mod && e.key === '/') { e.preventDefault(); setHud(!hud); return; }
        if (mod || e.altKey || e.shiftKey || (e.target as HTMLElement).closest('[data-hud]')) return;
        const next = toolForKey(e.key.toLowerCase());
        if (next && (next === 'select' || next === 'pan' || !(readOnly || viewingPast))) setTool(next);
      }}
    >
      <div ref={box} className="wf-box" data-deleted={deleting ? '' : undefined} inert={deleting || undefined}>
        <BoardCanvas
          ref={handle}
          board={preview ? previewBoard : { ...board, change: tracked }}
          bots={bots}
          tool={preview ? 'select' : tool}
          onTool={setTool}
          run={preview ? undefined : run}
          runs={preview ? undefined : runs}
          viewingPast={viewingPast || !!preview}
          readOnly={readOnly || !!preview}
          onCamera={onCamera}
          fitCover={chatAllowed ? place.cover : 0}
          onRunStep={(id, only, replay) => void start({ from: id, only, replay })}
          onRunAll={() => { if (canRun && !viewingPast && !going) void start(); }}
          onStop={() => { if (run) void stopRun(run.id); }}
          onRetry={() => { if (run) void retryRun(run.id); }}
          onAnswer={(nodeId, approve, note) => { if (run) void answerRun(run.id, approve, note, nodeId); }}
          hud={{ shown: hud, toggle: () => setHud(!hud) }}
        />
        {starting ? <StartPicker templates={offered} onTemplate={startFrom} onBlank={() => setStartDismissed(true)} open={back} cover={board.doc.nodes.length > 0} /> : null}
        {unsaved ? (
          <div data-hud className="wf-updating wf-unsaved">
            <Icon icon={board.saveState === 'offline' ? WifiOff : AlertCircle} size={15} />{t('workflows.notSaved')}
            <button type="button" className="wf-unsaved-retry" onClick={board.retry}>{t('workflows.tryAgain')}</button>
          </div>
        ) : updating ? <div data-hud aria-hidden className="wf-updating"><StatusOrb state="working" size={14} />{t('workflows.updating')}</div> : null}
        <div role="status" className="sr-only">{unsaved ? t('workflows.notSaved') : updating ? t('workflows.updating') : ''}</div>
        {hud ? (
          <>
            <Switcher workflow={w} blank={blank} readOnly={readOnly} onSave={save} onDelete={remove} list={list} onPick={onPick} onNew={onNew} onDryRun={() => void start({ dryRun: true })} canRun={board.doc.nodes.length > 0} selfStarting={selfStarting} versions={versions} viewing={preview?.id ?? null} versionsDisabled={!!run && isLiveRun(run)} onVersion={(id) => void openVersion(id)} onExport={() => void exportWorkflow({ ...w, ...board.doc }, bots)} onImport={() => pickWorkflowFile(setImporting)} />
            {preview ? <VersionBar at={preview.at} onBack={() => void openVersion(null)} onMakeCurrent={readOnly ? undefined : () => void makeCurrent()} /> : <ToolBar tool={tool} onTool={setTool} onSearch={() => handle.current?.openSearch()} onAdd={() => handle.current?.openAdd()} compact={compact || (chatAllowed && place.compact)} shift={chatAllowed ? place.shift : 0} readOnly={viewingPast || readOnly} />}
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
            {minimap && !compact ? <Minimap doc={(preview ? previewBoard : board).doc} selected={(preview ? previewBoard : board).selected} cam={cam} view={size} textSize={textSizeIn(box.current)} onMove={(c) => handle.current?.setCamera(c)} onGlide={(c) => handle.current?.glideTo(c)} /> : null}
          </>
        ) : null}
        {chatAllowed ? <WorkflowChatDock workflow={w} blank={blank} ensureSaved={() => create()} board={board} handle={handle} stage={() => box.current} bottomBar={hud} onPlace={(n) => setPlace((p) => (p.shift === n.shift && p.lifted === n.lifted && p.compact === n.compact && p.cover === n.cover ? p : n))} /> : null}
      </div>
      {importing ? <ImportDialog file={importing} bots={bots} onClose={() => setImporting(null)} onImported={(x) => onPick(x.id)} /> : null}
    </div>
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
    return this.state.failed ? <BoardFailed text={null} onRetry={() => this.setState({ failed: false })} /> : this.props.children;
  }
}
function BoardFailed({ text, onRetry }: { text: string | null; onRetry: () => void }) {
  const t = useT();
  return (
    <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-3 text-copy text-muted">
      {text ?? t('workflows.broken')}
      <Button variant="secondary" onClick={onRetry}>{t('workflows.tryAgain')}</Button>
    </div>
  );
}
