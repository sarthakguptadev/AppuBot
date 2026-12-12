// A workflow chat's session on the open board: its messages (the chat's thread, as the app keeps chats), whether its
// bot is at work, sending and stopping, the model it runs on, and each turn followed on the board: the steps it was
// about marked, each edit the bot makes as it lands (for the cursors), and at its end a card of what it changed (the
// person's own edits meanwhile left out), with the changed steps flashed. A card can be undone and redone.
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type RefObject } from 'react';
import type { Message, Workflow, WorkflowChatPick, WorkflowChatStep, WorkflowNode } from '@appubot/protocol';
import { changeItems, onBoard, patchBoard, pickChanges, touchedIds, type WorkflowBoard, type WorkflowChangeItem } from '@appubot/chat-core';
import { loadConversation } from '../../lib/actions';
import { upload } from '../../lib/gateway';
import { pushToast, useStore } from '../../lib/store';
import { useT } from '../../lib/i18n';
import type { Board } from './useBoard';
import type { BoardHandle } from './Board';
import { workflowsNow } from './workflowsClient';
import { loadWorkflowChat, onChatEdit, onOwnChange, pickWorkflowChatModel, sendWorkflowChat, stopWorkflowChat, useWorkflowChats } from './workflowChatClient';
import { useThreadAsks } from './steps/StepAsks';
import { chatEntries, keptFor, shownMessage, stepLabel, undoBlocked, withNote, workingOn, type ChatCard, type CursorRun } from './chatSession';

/** changed steps keep the outline this long */
export const FLASH_MS = 2400;
/** a step drawn late (just added) is waited for this many frames */
const WAIT_FRAMES = 120;

interface Turn {
  run: number;
  before: WorkflowBoard;
  focus: string[];
  edits: WorkflowChangeItem[];
  /** what the person changed by hand meanwhile */
  mine: Set<string>;
}

const marks = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();
/** a step's card on the board */
export const nodeEl = (stage: HTMLElement | null, id: string): HTMLElement | null => stage?.querySelector<HTMLElement>(`.wf-node[data-node="${CSS.escape(id)}"]`) ?? null;
/** `find` once it finds something (a step just added draws a frame or two later) */
function whenDrawn(find: () => HTMLElement[], then: (els: HTMLElement[]) => void): void {
  let frames = 0;
  const go = () => {
    const els = find();
    if (!els.length && frames++ < WAIT_FRAMES) { requestAnimationFrame(go); return; }
    then(els);
  };
  requestAnimationFrame(go);
}

let runs = 0;

export function useChatSession(o: {
  workflow: Workflow;
  blank: boolean;
  /** a blank workflow is saved first; its id */
  ensureSaved: () => Promise<string | undefined>;
  board: Board;
  handle: RefObject<BoardHandle | null>;
  stage: () => HTMLElement | null;
}) {
  const t = useT();
  const id = o.workflow.id;
  const k = keptFor(id);
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const chat = useWorkflowChats((s) => s.byWorkflow[id]);
  const [sending, setSending] = useState(false);
  const [cursor, setCursor] = useState<CursorRun | null>(null);
  const [undoing, setUndoing] = useState<string[]>([]);
  const turn = useRef<Turn | null>(null);
  const boardRef = useRef(o.board);
  boardRef.current = o.board;
  const kindName = useCallback((kind: WorkflowNode['kind']) => t(`workflows.kind.${kind}`), [t]);
  const nameOf = useCallback((n: WorkflowNode) => stepLabel(n, kindName), [kindName]);

  useEffect(() => { if (!o.blank) void loadWorkflowChat(id); }, [id, o.blank]);
  const threadId = chat?.threadId;
  useEffect(() => { if (threadId) void loadConversation(threadId); }, [threadId]);
  const convo = useStore((s) => (threadId ? s.convo[threadId] : undefined));
  const all = useMemo(() => (convo ? convo.ids.map((x) => convo.byId[x]!).filter(Boolean) : []), [convo]);
  const messages = useMemo(() => all.filter(shownMessage), [all]);
  const working = sending || !!chat?.working;
  const going = chat?.working ? all.find((m) => m.id === chat.working) : undefined;
  const asks = useThreadAsks(threadId);
  const waiting = asks.questions.length > 0 || asks.approvals.length > 0;
  const bot = useStore((s) => { const th = threadId ? s.threads.find((x) => x.id === threadId) : undefined; return th ? s.bots.find((b) => b.id === th.botId) : undefined; });
  const status = waiting ? t('chat.turn.waitingForYou') : workingOn(going) ?? t('workflows.chat.thinking');
  const lastReply = (): string | null => [...messages].reverse().find((m) => m.role === 'agent')?.id ?? null;

  /* ---------------------------------------------- marks on the board */
  const nodes = (ids: readonly string[]) => ids.flatMap((x) => { const el = nodeEl(o.stage(), x); return el ? [el] : []; });
  const outside = (els: HTMLElement[]) => {
    const stage = o.stage();
    if (!stage) return false;
    const v = stage.getBoundingClientRect();
    const panel = stage.querySelector('.wf-chat:not([data-minimized])')?.getBoundingClientRect().left ?? v.right;
    return els.some((el) => { const b = el.getBoundingClientRect(); return b.top < v.top || b.bottom > v.bottom || b.left < v.left || b.right > panel; });
  };
  const flash = useCallback((ids: readonly string[]) => {
    if (!ids.length) return;
    whenDrawn(() => nodes(ids), (els) => {
      if (outside(els)) o.handle.current?.fit();
      for (const el of els) {
        clearTimeout(marks.get(el));
        el.removeAttribute('data-chat-changed');
        void el.offsetWidth;
        el.setAttribute('data-chat-changed', '');
        marks.set(el, setTimeout(() => el.removeAttribute('data-chat-changed'), FLASH_MS));
      }
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const mark = (ids: readonly string[], on: boolean) => {
    if (ids.length) whenDrawn(() => nodes(ids), (els) => { for (const el of els) el.toggleAttribute('data-chat-working', on); });
  };

  /* ---------------------------------------------- a turn, followed */
  const startTurn = (before: WorkflowBoard, focus: string[]) => {
    runs += 1;
    turn.current = { run: runs, before, focus, edits: [], mine: new Set() };
    mark(focus, true);
    setCursor({ id: runs, state: 'working', focus, edits: [], items: [] });
  };
  /** the bot's part of what changed from `before` to `after` */
  const botsPart = (cur: Turn, after: WorkflowBoard) => pickChanges(cur.before, after, new Set([...touchedIds(cur.before, after)].filter((x) => !cur.mine.has(x))));

  useEffect(() => onChatEdit((e) => {
    const cur = turn.current;
    if (e.workflowId !== id || !cur) return;
    const listed = new Set(cur.edits.map((i) => i.id));
    const fresh = changeItems(cur.before, botsPart(cur, e.after), nameOf).filter((i) => i.op !== 'removed' && !listed.has(i.id));
    if (!fresh.length) return;
    cur.edits = [...cur.edits, ...fresh];
    setCursor({ id: cur.run, state: 'working', focus: cur.focus, edits: cur.edits, items: [] });
  }), [id, nameOf]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => onOwnChange((e) => {
    const cur = turn.current;
    if (e.workflowId !== id || !cur) return;
    const bots = new Set(cur.edits.map((i) => i.id));
    for (const x of touchedIds(e.before, e.after)) if (!bots.has(x)) cur.mine.add(x);
  }), [id]);

  const settle = (cur: Turn) => {
    turn.current = null;
    mark(cur.focus, false);
    if (!k.open) { k.unread += 1; bump(); }
    const saved = workflowsNow().find((w) => w.id === id);
    const now: WorkflowBoard = saved ? { nodes: saved.nodes, edges: saved.edges } : boardRef.current.doc;
    const after = botsPart(cur, now);
    const items = changeItems(cur.before, after, nameOf);
    if (!items.length) { setCursor({ id: cur.run, state: 'stopped', focus: [], edits: [], items: [] }); return; }
    const card: ChatCard = { id: `change-${cur.run}-${Date.now()}`, anchorId: lastReply(), items, undone: false, before: cur.before, after };
    k.cards = [...k.cards, card];
    bump();
    const shown = items.filter((i) => i.op !== 'removed');
    setCursor({ id: cur.run, state: 'applied', focus: [], edits: cur.edits, items: shown });
    flash(shown.map((i) => i.id));
  };
  useEffect(() => {
    if (working) {
      if (!turn.current && !sending) startTurn({ nodes: boardRef.current.doc.nodes, edges: boardRef.current.doc.edges }, []);
      return;
    }
    if (turn.current) settle(turn.current);
  }, [working]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (turn.current) mark(turn.current.focus, false); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------------------------------------------- the person's side */
  const send = async (text: string, steps: WorkflowChatStep[], files: { id: string }[]): Promise<boolean> => {
    if ((!text.trim() && !files.length) || working) return false;
    setSending(true);
    o.board.flush();
    const before = { nodes: o.board.doc.nodes, edges: o.board.doc.edges };
    const target = o.blank ? await o.ensureSaved() : id;
    if (!target) { setSending(false); return false; }
    if (target !== id) keptFor(target).open = k.open;
    startTurn(before, steps.map((s) => s.id));
    const started = turn.current;
    const r = await sendWorkflowChat({ id: target, text, steps, attachments: files });
    setSending(false);
    if (!r && turn.current === started && started) {
      turn.current = null;
      mark(started.focus, false);
      setCursor({ id: started.run, state: 'stopped', focus: [], edits: [], items: [] });
    }
    return !!r;
  };
  const stop = () => { void stopWorkflowChat(id); };

  const pick = chat?.pick;
  const setPick = async (next: WorkflowChatPick, model: string) => {
    const was = pick;
    const r = await pickWorkflowChatModel(id, next);
    if (r && was && (was.providerId !== next.providerId || (was.modelId ?? '') !== (next.modelId ?? ''))) {
      k.notes = withNote(k.notes, { id: `note-${Date.now()}`, anchorId: lastReply(), model }, messages.length > 0);
      bump();
    }
  };

  const blocked = (cardId: string) => undoBlocked(k.cards, cardId);
  const toggleUndo = (cardId: string) => {
    const card = k.cards.find((c) => c.id === cardId);
    if (!card || working || undoing.includes(cardId) || blocked(cardId)) return;
    setUndoing((u) => [...u, cardId]);
    const next = card.undone ? patchBoard(o.board.doc, card.before, card.after) : patchBoard(o.board.doc, card.after, card.before);
    if (!next) pushToast({ title: t('workflows.chat.blocked'), level: 'error' });
    else {
      o.board.change(next);
      card.undone = !card.undone;
      k.cards = [...k.cards];
      flash(card.items.filter((i) => onBoard(i, card.undone)).map((i) => i.id));
    }
    setUndoing((u) => u.filter((x) => x !== cardId));
  };

  /** a changed step: brought into view and focused, and flashed */
  const show = (stepId: string) => {
    const el = nodeEl(o.stage(), stepId);
    if (!el) return;
    const h = o.handle.current;
    const n = o.board.doc.nodes.find((x) => x.id === stepId);
    if (h && n && outside([el])) h.centerOn(stepId);
    el.focus({ preventScroll: true });
    flash([stepId]);
  };

  const setOpen = (open: boolean) => {
    if (k.open === open) return;
    k.open = open;
    if (open) k.unread = 0;
    bump();
  };

  return {
    workflowId: id,
    name: o.workflow.name,
    chat,
    messages,
    entries: chatEntries(messages, k.cards, k.notes),
    hasMessages: messages.length > 0,
    working,
    status,
    /** what the chat's bot waits on the person for, answered in the panel */
    asks,
    bot,
    pick,
    setPick,
    send,
    stop,
    blocked,
    toggleUndo,
    undoBusy: (cardId: string) => undoing.includes(cardId),
    show,
    open: k.open,
    setOpen,
    unread: k.unread,
    cursor,
    stage: o.stage,
    upload: (f: File) => upload(f, f.name),
    selectedSteps: (): WorkflowChatStep[] => o.board.doc.nodes.filter((n) => o.board.selected.has(n.id)).map((n) => ({ id: n.id, kind: n.kind, name: nameOf(n) })),
    exists: (stepId: string) => o.board.doc.nodes.some((n) => n.id === stepId),
  };
}
export type ChatSession = ReturnType<typeof useChatSession>;
export type { Message };
