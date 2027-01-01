// The workflow chat on the board's bottom right: minimised, a one-line card (the builder's mark, the workflow's name, the
// bot at work, and a count of replies come in meanwhile); opened, a panel with the model it runs on, the log (messages,
// what each turn changed with its undo, model changes) and a small composer that knows the steps picked on the board.
// Opening and minimising morph its size; the board's tools move aside (or the panel lifts) to make room. Files come from
// the + menu, a paste or a drop. Escape minimises it.
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { WORKFLOW_CHAT_RUN, catalogProviderModels, type Bot, type Workflow, type WorkflowChatStep, type WorkflowNode } from '@appubot/protocol';
import { onBoard, type WorkflowChangeItem } from '@appubot/chat-core';
import { ArrowUp, Check, ChevronDown, ChevronUp, Paperclip, Plus, Redo2, Undo2, X } from '../../components/ui/icons';
import { Icon, Menu, SaidHere, Spinner, StatusOrb, Tooltip, cn, useSpot } from '../../components/ui';
import { pushToast, useStore } from '../../lib/store';
import { useT } from '../../lib/i18n';
import { ChatMarkdown } from '../chat/Markdown';
import { FileTile, ImageBox } from '../chat/MediaParts';
import { useDeletedParts } from '../chat/deletedParts';
import { AnsweredLookContext, type AnsweredLook } from '../chat/Answered';
import { SEND } from '../chat/Composer';
import { ModelPicker, type ModelPick } from '../providers/ModelPicker';
import { KIND_ICON } from './NodeCard';
import { keptFor, messageText, type ChatCard, type ChatNote, type DraftFile } from './chatSession';
import { useChatSession, type ChatSession, type Message } from './useChatSession';
import type { Board } from './useBoard';
import type { BoardHandle } from './Board';
import { ChatCursors, BuilderMark } from './ChatCursors';
import { panelMorph, toolsPlacement, type Placement } from './chatLayout';
import { AskApprovals, AskCard } from './steps/StepAsks';
import { takeStep, useWanted } from './openWorkflow';
import './workflowChat.css';

/** the composer stacks once its words run past one row this tall */
const ONE_ROW = 40;
/** the log keeps to its end unless scrolled up more than this */
const STICK = 48;
const FILES_MAX = 10;

function KindTile({ kind, size }: { kind: string; size: 'chip' | 'item' }) {
  const icon = KIND_ICON[kind as WorkflowNode['kind']] ?? Plus;
  return <span aria-hidden className="wf-chat-kind" data-size={size}><Icon icon={icon} size={size === 'item' ? 15 : 12} /></span>;
}

function StepChips({ steps, onRemove }: { steps: readonly WorkflowChatStep[]; onRemove?: (id: string) => void }) {
  const t = useT();
  if (!steps.length) return null;
  return (
    <ul className="wf-chat-chips" aria-label={t('workflows.chat.steps')}>
      {steps.map((s) => (
        <li key={s.id} className="wf-chat-chip" data-removable={onRemove ? '' : undefined}>
          <KindTile kind={s.kind} size="chip" />
          <span className="truncate">{s.name}</span>
          {onRemove ? (
            <button type="button" aria-label={t('workflows.chat.remove', { name: s.name })} className="wf-chat-chip-x" onClick={() => onRemove(s.id)}><Icon icon={X} size={11} /></button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/* ------------------------------------------------------------ the log */

/** what a question card leaves once answered (chat/Answered.tsx), in this chat's own bubbles: the question, then the answer as yours */
const ANSWERED: AnsweredLook = {
  exchange: (ask, answer, secret) => (
    <div className="wf-chat-answered">
      {ask ? <div className="wf-chat-bubble whitespace-pre-wrap">{ask}</div> : null}
      <div className="wf-chat-bubble whitespace-pre-wrap" data-own="" data-secret={secret ? '' : undefined}>{answer}</div>
    </div>
  ),
  line: (text, declined) => (
    <p className="wf-chat-note wf-chat-answered-line" role="note">
      <Icon icon={declined ? X : Check} size={12} strokeWidth={2.4} className="shrink-0" />
      <span className="min-w-0 truncate">{text}</span>
    </p>
  ),
};

export function Bubble({ m, steps, bot }: { m: Message; steps: readonly WorkflowChatStep[]; bot?: Bot }) {
  const t = useT();
  const own = m.role === 'user';
  const questions = own ? [] : m.parts.filter((p) => p.type === 'question');
  // what the bot says after its question (once answered) reads below the exchange, in the order it came
  const asked = questions.length ? m.parts.findIndex((p) => p.type === 'question') : -1;
  const text = messageText(asked < 0 ? m : { parts: m.parts.slice(0, asked) });
  const later = asked < 0 ? '' : messageText({ parts: m.parts.slice(asked) });
  const deleted = useDeletedParts(m);
  const files = m.parts.flatMap((p, i) => (p.type === 'file' && !deleted.has(i) ? [p.file] : []));
  const images = m.parts.flatMap((p, i) => (p.type === 'image' && !deleted.has(i) ? [{ part: p }] : []));
  if (!own && m.status === 'error' && !text && !later) return <p className="wf-chat-failed" role="alert">{t('workflows.chat.failed')}</p>;
  return (
    <div className="wf-chat-entry" data-own={own ? '' : undefined}>
      {images.length ? <div className="wf-chat-media"><ImageBox pictures={images} /></div> : null}
      {text || steps.length ? (
        <div className="wf-chat-bubble" data-own={own ? '' : undefined}>
          <StepChips steps={steps} />
          {text ? <ChatMarkdown text={text} streaming={m.status === 'streaming'} variant={own ? 'user' : 'assistant'} className="wf-chat-md" /> : null}
        </div>
      ) : null}
      {files.length ? <div className="wf-chat-files">{files.map((f) => <FileTile key={f.id} file={f} />)}</div> : null}
      {questions.length ? (
        <AnsweredLookContext.Provider value={ANSWERED}>
          {questions.map((q) => <div key={q.questionId} className="wf-chat-ask"><AskCard part={q} bot={bot} expired={m.status !== 'streaming'} /></div>)}
        </AnsweredLookContext.Provider>
      ) : null}
      {later ? <div className="wf-chat-bubble"><ChatMarkdown text={later} streaming={m.status === 'streaming'} variant="assistant" className="wf-chat-md" /></div> : null}
      {!own && m.status === 'error' && (text || later) ? <p className="wf-chat-failed" role="alert">{t('workflows.chat.failed')}</p> : null}
    </div>
  );
}

function ChangeItem({ s, card, item }: { s: ChatSession; card: ChatCard; item: WorkflowChangeItem }) {
  const t = useT();
  const gone = !onBoard(item, card.undone) || !s.exists(item.id);
  return (
    <li>
      <button type="button" className="wf-chat-item" disabled={gone} aria-label={t('workflows.chat.show', { name: item.name })} onClick={() => s.show(item.id)}>
        <KindTile kind={item.kind} size="item" />
        <span className="flex min-w-0 flex-col">
          <span className="wf-chat-item-name truncate">{item.name}</span>
          <span className="wf-chat-item-op">{t(`workflows.chat.op.${item.op}`)}</span>
        </span>
      </button>
    </li>
  );
}

function ChangeCard({ s, card }: { s: ChatSession; card: ChatCard }) {
  const t = useT();
  const blocked = s.blocked(card.id);
  const locked = s.working || s.undoBusy(card.id) || blocked;
  const label = card.undone ? t('workflows.chat.redo') : t('workflows.chat.undo');
  const toggle = (
    <button type="button" className="wf-chat-toggle" disabled={locked} onClick={(e) => { if (e.detail > 1) return; s.toggleUndo(card.id); }}>
      <Icon icon={card.undone ? Redo2 : Undo2} size={14} />{label}
    </button>
  );
  return (
    <div className="wf-chat-card" data-undone={card.undone ? '' : undefined}>
      <ul className="wf-chat-items" aria-label={t('workflows.chat.changes')}>
        {card.items.map((i) => <ChangeItem key={i.id} s={s} card={card} item={i} />)}
      </ul>
      {blocked && !s.working ? <Tooltip label={t('workflows.chat.blocked')} side="top"><span className="self-center">{toggle}</span></Tooltip> : toggle}
    </div>
  );
}

function Note({ note }: { note: ChatNote }) {
  const t = useT();
  return <p className="wf-chat-note" role="note">{t('workflows.chat.now', { model: note.model })}</p>;
}

function Log({ s }: { s: ChatSession }) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const [fade, setFade] = useState({ top: false, bottom: false });
  const measure = useCallback(() => {
    const el = box.current;
    if (!el) return;
    const top = el.scrollTop > 1;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight > 1;
    setFade((f) => (f.top === top && f.bottom === bottom ? f : { top, bottom }));
  }, []);
  const lastOwn = s.entries.at(-1);
  useEffect(() => { if (lastOwn && 'message' in lastOwn && lastOwn.message.role === 'user') atEnd.current = true; }, [lastOwn]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const toEnd = () => { if (atEnd.current) el.scrollTop = el.scrollHeight; measure(); };
    const mo = new MutationObserver(() => requestAnimationFrame(toEnd));
    mo.observe(el, { childList: true, subtree: true, characterData: true });
    const ro = new ResizeObserver(toEnd);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    ro.observe(el);
    toEnd();
    return () => { mo.disconnect(); ro.disconnect(); };
  }, [measure]);
  return (
    <div
      ref={box}
      className="wf-chat-log"
      data-fade-top={fade.top ? '' : undefined}
      data-fade-bottom={fade.bottom ? '' : undefined}
      role="log"
      aria-live="polite"
      onScroll={(e) => { const el = e.currentTarget; atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < STICK; measure(); }}
    >
      <div className="wf-chat-log-in">
        {s.hasMessages || s.working ? s.entries.map((e) => (
          'message' in e ? <Bubble key={e.key} m={e.message} steps={s.chat?.steps[e.message.id] ?? []} bot={s.bot} />
            : 'card' in e ? <div key={e.key} className="w-full"><ChangeCard s={s} card={e.card} /></div>
              : <Note key={e.key} note={e.note} />
        )) : <p className="wf-chat-empty">{t('workflows.chat.empty', { name: s.name })}</p>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ the composer */

function Composer({ s, selected, panel }: { s: ChatSession; selected: readonly WorkflowChatStep[]; panel: React.RefObject<HTMLElement | null> }) {
  const t = useT();
  // the draft is kept per workflow (switching tabs and back finds it as it was); an upload that ends meanwhile lands in it
  const k = keptFor(s.workflowId);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const { text, files } = k.draft;
  const setText = (next: string | ((now: string) => string)) => { k.draft = { ...k.draft, text: typeof next === 'function' ? next(k.draft.text) : next }; redraw(); };
  const setFiles = (next: (now: DraftFile[]) => DraftFile[]) => { k.draft = { ...k.draft, files: next(k.draft.files) }; redraw(); };
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const [stacked, setStacked] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const compactWidth = useRef(0);
  const selKey = selected.map((x) => x.id).join(' ');
  useEffect(() => setRemoved(new Set()), [selKey]);
  const steps = selected.filter((x) => !removed.has(x.id));
  const ready = files.every((f) => f.file);
  const canSend = (!!text.trim() || files.length > 0) && ready;

  const relayout = useCallback(() => {
    const el = field.current;
    if (!el) return;
    const tall = el.scrollHeight > ONE_ROW;
    setStacked((was) => {
      if (!was) { if (tall) compactWidth.current = el.clientWidth; return tall; }
      if (tall) return true;
      const probe = document.createElement('canvas').getContext('2d');
      if (!probe) return true;
      probe.font = getComputedStyle(el).font;
      return el.value.includes('\n') || probe.measureText(el.value).width >= compactWidth.current;
    });
  }, []);
  useLayoutEffect(relayout, [text, relayout]);

  const addFiles = useCallback(async (list: readonly File[]) => {
    const room = FILES_MAX - files.length;
    if (room <= 0) { pushToast({ title: t('workflows.chat.addFiles'), body: `${FILES_MAX}`, level: 'error' }); return; }
    const take = list.slice(0, room).map((f) => ({ f, key: `${f.name}:${Math.random()}` }));
    setFiles((c) => [...c, ...take.map(({ f, key }) => ({ key, name: f.name }))]);
    for (const { f, key } of take) {
      try {
        const file = await s.upload(f);
        setFiles((c) => c.map((x) => (x.key === key ? { ...x, file } : x)));
      } catch {
        setFiles((c) => c.filter((x) => x.key !== key));
        pushToast({ title: t('workflows.chat.failed'), level: 'error' });
      }
    }
  }, [files.length, s, t]);
  useEffect(() => {
    const el = panel.current;
    if (!el) return;
    const on = (e: Event) => { const fs = (e as CustomEvent<File[]>).detail; if (fs?.length) void addFiles(fs); };
    el.addEventListener('wf-chat-files', on);
    return () => el.removeEventListener('wf-chat-files', on);
  }, [panel, addFiles]);

  const submit = async () => {
    if (!canSend || s.working) return;
    const sent = { text, files };
    const ok = await s.send(text, steps, files.flatMap((f) => (f.file ? [{ id: f.file.id }] : [])));
    if (!ok) return;
    setText((now) => (now === sent.text ? '' : now));
    setFiles((now) => now.filter((f) => !sent.files.includes(f)));
    setRemoved(new Set());
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); }
  };
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const fs = [...e.clipboardData.files];
    if (fs.length) { e.preventDefault(); void addFiles(fs); }
  };

  return (
    <div className="wf-chat-composer">
      <StepChips steps={steps} onRemove={(x) => setRemoved((r) => new Set(r).add(x))} />
      <form
        className="wf-chat-form"
        data-stacked={stacked ? '' : undefined}
        data-files={files.length ? '' : undefined}
        onSubmit={(e) => { e.preventDefault(); void submit(); }}
      >
        {files.length ? (
          <div className="wf-chat-pending">
            {files.map((f) => (
              <span key={f.key} className="wf-chat-file" title={f.name}>
                {f.file ? <Icon icon={Paperclip} size={12} /> : <Spinner size={12} />}
                <span className="truncate">{f.name}</span>
                <button type="button" aria-label={t('workflows.chat.remove', { name: f.name })} className="wf-chat-chip-x" onClick={() => setFiles((c) => c.filter((x) => x.key !== f.key))}><Icon icon={X} size={11} /></button>
              </span>
            ))}
          </div>
        ) : null}
        <textarea
          ref={field}
          dir="auto"
          rows={1}
          value={text}
          aria-label={t('workflows.chat.placeholder')}
          placeholder={t('workflows.chat.placeholder')}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          className="wf-chat-field"
        />
        <Menu
          align="start"
          items={[{ label: t('workflows.chat.addFiles'), icon: Paperclip, onSelect: () => picker.current?.click() }]}
          trigger={(p) => <button {...p} type="button" aria-label={t('workflows.chat.attach')} className="wf-chat-add"><Icon icon={Plus} size={16} /></button>}
        />
        {s.working ? (
          <Tooltip label={t('workflows.chat.stop')} side="top">
            <button type="button" aria-label={t('workflows.chat.stop')} onClick={s.stop} className={cn(SEND, 'wf-chat-send size-7')}>
              <span aria-hidden className="block size-2.5 rounded-[2px] bg-current" />
            </button>
          </Tooltip>
        ) : (
          <button type="submit" aria-label={t('workflows.chat.send')} disabled={!canSend} className={cn(SEND, 'wf-chat-send size-7')}>
            <Icon icon={ArrowUp} size={15} />
          </button>
        )}
        <input
          ref={picker}
          type="file"
          multiple
          tabIndex={-1}
          aria-label={t('workflows.chat.addFiles')}
          className="sr-only"
          onChange={(e) => { const fs = [...(e.currentTarget.files ?? [])]; e.currentTarget.value = ''; if (fs.length) void addFiles(fs); }}
        />
      </form>
    </div>
  );
}

/* ------------------------------------------------------------ the header */

function ModelLine({ s }: { s: ChatSession }) {
  const t = useT();
  const providers = useStore((st) => st.providers);
  const catalogs = useStore((st) => st.catalogs);
  const pick = s.pick;
  if (!pick) return null;
  const onChange = (n: ModelPick) => {
    const providerId = n.providerId ?? pick.providerId;
    const moved = providerId !== pick.providerId;
    const modelId = n.modelId !== undefined ? n.modelId : moved ? undefined : pick.modelId;
    const effort = n.effort !== undefined ? n.effort : moved ? undefined : pick.effort;
    const model = (modelId && catalogProviderModels(providerId, catalogs[providerId]).find((m) => m.slug === modelId)?.name) || modelId || providers.find((p) => p.id === providerId)?.name || providerId;
    void s.setPick({ providerId, ...(modelId ? { modelId } : {}), ...(effort ? { effort } : {}) }, model);
  };
  return (
    <div className="wf-chat-model">
      <ModelPicker context="bot" variant="chrome" side="top" align="start" label={t('workflows.chat.model')} providerId={pick.providerId} modelId={pick.modelId ?? ''} effort={pick.effort ?? ''} onChange={onChange} />
    </div>
  );
}

/* ------------------------------------------------------------ the panel */

export function WorkflowChat({ s, bottomBar, onPlace }: {
  s: ChatSession;
  /** the board's bottom bars show (the panel keeps clear of them) */
  bottomBar: boolean;
  /** where the board's tools go to make room, and whether they go compact */
  onPlace: (p: Placement) => void;
}) {
  const t = useT();
  const said = useSpot('row');
  const panel = useRef<HTMLElement>(null);
  const morph = useMemo(() => panelMorph(), []);
  const [lifted, setLifted] = useState(false);
  const [dropping, setDropping] = useState(false);
  const depth = useRef(0);
  const minimized = !s.open;
  const selected = s.selectedSteps();

  const latest = useRef({ s, bottomBar, onPlace });
  latest.current = { s, bottomBar, onPlace };
  const place = useCallback(() => {
    const { s: now, bottomBar: bars, onPlace: tell } = latest.current;
    const el = panel.current;
    const stage = now.stage();
    if (!el || !stage) return;
    const p = toolsPlacement(stage, el, morph.goal(), !now.open, bars);
    setLifted(p.lifted);
    tell(p);
  }, [morph]);
  // after mounting, not in a layout effect: the board's box, around this panel, has no ref yet while those run
  useEffect(() => {
    const el = panel.current;
    const stage = latest.current.s.stage();
    if (!el || !stage) return;
    const ro = new ResizeObserver(place);
    ro.observe(stage);
    ro.observe(el);
    place();
    return () => { ro.disconnect(); latest.current.onPlace({ shift: 0, lifted: false, compact: false, cover: 0 }); };
  }, [place]);
  // the bars, each time they come back: the zoom bar too grows, by a button once there is something to tidy
  useEffect(() => {
    const ro = new ResizeObserver(place);
    for (const bar of latest.current.s.stage()?.querySelectorAll('[data-wf-tools], [data-wf-zoom]') ?? []) ro.observe(bar);
    return () => ro.disconnect();
  }, [place, bottomBar]);
  useLayoutEffect(place, [place, bottomBar, s.open]);
  useLayoutEffect(() => { morph.enter(panel.current); return () => morph.stop(panel.current); }, [morph]);

  const focusField = () => panel.current?.querySelector<HTMLTextAreaElement>('.wf-chat-field')?.focus();
  const toggle = (fromKeys = false) => {
    const el = panel.current;
    const next = !s.open;
    if (!el) { s.setOpen(next); return; }
    morph.resize(el, () => flushSync(() => s.setOpen(next)), place);
    if (next) requestAnimationFrame(focusField);
    else if (fromKeys) requestAnimationFrame(() => el.querySelector<HTMLElement>('.wf-chat-chevron')?.focus());
  };
  useEffect(() => { if (s.open) requestAnimationFrame(focusField); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // a notice about the chat (its bot asking) opens it
  const wantedStep = useWanted((x) => x.step);
  useEffect(() => { if (takeStep(s.workflowId, (x) => x === WORKFLOW_CHAT_RUN) && !s.open) toggle(); }, [wantedStep, s.workflowId]); // eslint-disable-line react-hooks/exhaustive-deps

  const files = (e: DragEvent) => e.dataTransfer?.types.includes('Files');
  return (
    <section
      ref={panel}
      {...said.here}
      className="wf-chat"
      data-hud
      data-minimized={minimized ? '' : undefined}
      data-lifted={lifted ? '' : undefined}
      aria-label={t('workflows.chat.title')}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented || minimized) return;
        if (panel.current?.querySelector('[aria-expanded="true"]')) return;
        e.preventDefault();
        e.stopPropagation();
        toggle(true);
      }}
      onDragEnter={(e) => { if (!files(e)) return; e.preventDefault(); e.stopPropagation(); depth.current += 1; setDropping(true); }}
      onDragOver={(e) => { if (!files(e)) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; }}
      onDragLeave={(e) => { if (!files(e)) return; e.stopPropagation(); depth.current = Math.max(0, depth.current - 1); if (!depth.current) setDropping(false); }}
      onDrop={(e) => {
        if (!files(e)) return;
        e.preventDefault();
        e.stopPropagation();
        depth.current = 0;
        setDropping(false);
        if (minimized) return;
        panel.current?.dispatchEvent(new CustomEvent('wf-chat-files', { detail: [...e.dataTransfer.files] }));
      }}
    >
      <div className="wf-chat-in">
        <header className="wf-chat-head">
          <BuilderMark className="wf-chat-mark" />
          <div className="wf-chat-title">
            <strong>{s.name}</strong>
            {s.working ? (
              <span className="wf-chat-status" role="status"><StatusOrb state="working" size={12} /><span className="truncate">{s.status}</span></span>
            ) : minimized ? null : <ModelLine s={s} />}
          </div>
          {minimized && s.unread > 0 && !s.working ? <span className="wf-chat-badge" aria-label={t('workflows.chat.unread', { n: s.unread })}>{s.unread}</span> : null}
          <button
            type="button"
            className="wf-chat-chevron"
            aria-expanded={!minimized}
            aria-label={minimized ? t('workflows.chat.expand') : t('workflows.chat.minimise')}
            onClick={() => toggle()}
          >
            <Icon icon={minimized ? ChevronUp : ChevronDown} size={16} />
          </button>
        </header>
        <Log s={s} />
        {s.asks.approvals.length && !minimized ? <div className="wf-chat-approval"><AskApprovals requests={s.asks.approvals} bot={s.bot} /></div> : null}
        {minimized ? null : <SaidHere spot={said} className="px-3 pb-2" />}
        <Composer s={s} selected={selected} panel={panel} />
      </div>
      {dropping && !minimized ? <div className="wf-chat-drop">{t('workflows.chat.drop')}</div> : null}
    </section>
  );
}

/** the chat and its cursors over the board, for the workflow on it */
export function WorkflowChatDock({ workflow, blank, ensureSaved, board, handle, stage, bottomBar, onPlace }: {
  workflow: Workflow; blank: boolean; ensureSaved: () => Promise<string | undefined>; board: Board; handle: RefObject<BoardHandle | null>;
  stage: () => HTMLElement | null; bottomBar: boolean; onPlace: (p: Placement) => void;
}) {
  const s = useChatSession({ workflow, blank, ensureSaved, board, handle, stage });
  const move = useCallback((dx: number, dy: number) => { const h = handle.current; if (h) h.setCamera({ ...h.camera, x: h.camera.x + dx, y: h.camera.y + dy }); }, [handle]);
  return (
    <>
      <ChatCursors s={s} onCamera={move} />
      <WorkflowChat s={s} bottomBar={bottomBar} onPlace={onPlace} />
    </>
  );
}
