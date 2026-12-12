// The dock (`?view=dock›, main's `electron/dock.ts›): a strip of bots on one edge of the screen, each showing
// whether it is working or needs you. A click opens a small chat with it beside the strip, toward the middle of the
// screen: its newest messages, a field to write in (or speak, with the mic) and a way into AppuBot. Esc or a second
// click closes it; what was typed waits for the bot's next opening.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MotionConfig } from 'motion/react';
import { foldRoutineRuns, routineOf, sentBubble, type RosterRow, type TranscriptItem } from '@appubot/chat-core';
import { botAccentVars } from '@appubot/theme';
import type { Message } from '@appubot/protocol';
import { ArrowUp, ExternalLink, X } from '../../components/ui/icons';
import { BotAvatar, Button, Icon, StatusOrb, Tooltip, cn } from '../../components/ui';
import { call, loadConversation, sendMessage } from '../../lib/actions';
import { isComposingKey, isSendKey } from '../../lib/appearance';
import { useGatewayBoot } from '../../lib/boot';
import { native } from '../../lib/native';
import { chatThreadFor, useStore } from '../../lib/store';
import { useThemeSync } from '../../lib/theme';
import { useWorkMood } from '../../lib/workMood';
import { t, useT } from '../../lib/i18n';
import { AgentTurn } from '../chat/AgentTurn';
import { EmptyThread } from '../chat/EmptyThread';
import { RoutineFoldLine, RoutinePromptLine } from '../chat/RoutineLines';
import { UserMessage } from '../chat/UserMessage';
import { DraftStore } from '../chat/drafts';
import { DictateButton } from '../voice/Dictation';
import { botActivity, useFloatingWindow } from './shared';
import { COMPOSER, FIELD, HeaderButton, ROUND } from './TalkApp';
import './talkDock.css';

/** bots on the strip, at most: pinned first, then those working or waiting, then the rest */
const STRIP_MAX = 8;
/** the chat's newest messages */
const SHOWN = 30;
/** the strip's radius and the inset of its items: an item's highlight is the strip's corner, inset (concentric) */
const STRIP_RADIUS = 28;
const STRIP_INSET = 6;
/** what's typed to each bot and not sent: kept across closing, switching bots and restarts, apart from the chats' own drafts */
const dockDrafts = new DraftStore(() => (typeof localStorage === 'undefined' ? null : localStorage), 20, 'appubot:dockDrafts');
if (typeof window !== 'undefined') window.addEventListener('pagehide', () => dockDrafts.flush());
/** a pinned tile's fills (Sidebar.tsx): a light wash under the pointer, the open one's deeper with a hairline */
const TILE_HOVER = 'hover:bg-[color-mix(in_srgb,var(--ab-fg)_4%,transparent)] active:bg-[color-mix(in_srgb,var(--ab-fg)_7.5%,transparent)]';
const TILE_ON = 'bg-[color-mix(in_srgb,var(--ab-fg)_7.5%,transparent)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ab-fg)_4%,transparent)]';

const side = (): 'left' | 'right' => (new URLSearchParams(location.search).get('side') === 'left' ? 'left' : 'right');
/** the browser preview: `?dock=open› opens the first bot's chat, `?dock=loading› or `?dock=failed› shows it in that state */
const PREVIEW = import.meta.env.VITE_APPUBOT_MOCK === '1' ? new URLSearchParams(location.search).get('dock') : null;

/** One message as the chat draws it (Transcript's Row): a sent message 14px above what follows, a routine's prompt as its line. */
function ChatRow({ msg, botName }: { msg: Message; botName: string }) {
  return (
    <div className={cn('flex flex-col', msg.role === 'user' && 'pb-3.5')}>
      {msg.role === 'agent' ? <AgentTurn msg={msg} botName={botName} />
        : msg.via === 'routine' ? <RoutinePromptLine msg={msg} botName={botName} /> : <UserMessage msg={msg} botName={botName} />}
    </div>
  );
}

function StripItem({ row, open, onClick }: { row: RosterRow; open: boolean; onClick: () => void }) {
  const mood = useWorkMood(row.presence === 'working' ? row.bot.id : undefined);
  return (
    <Tooltip label={row.bot.name}>
      <button
        type="button"
        aria-label={row.bot.name}
        aria-pressed={open}
        onClick={onClick}
        style={{ borderRadius: STRIP_RADIUS - STRIP_INSET }}
        className={cn(
          'ab-press squircle grid size-11 place-items-center outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ab-ring)]',
          open ? TILE_ON : TILE_HOVER,
        )}
      >
        <BotAvatar bot={row.bot} size={32} compact badge presence={row.presence} mood={row.presence === 'working' ? mood ?? 'working' : undefined} />
      </button>
    </Tooltip>
  );
}

/** A small chat with one bot: the chat's own messages, newest at the bottom, and its composer. */
function MiniChat({ row, edge, onClose }: { row: RosterRow; edge: 'left' | 'right'; onClose: () => void }) {
  const bot = row.bot;
  const threadId = useStore((s) => chatThreadFor(s, bot.id));
  const thread = useStore((s) => s.threads.find((x) => x.id === threadId));
  const mood = useWorkMood(bot.id);
  const convo = useStore((s) => (threadId ? s.convo[threadId] : undefined));
  const messages = useMemo(() => (convo ? convo.ids.slice(-SHOWN).map((id) => convo.byId[id]).filter((m): m is Message => !!m) : []), [convo]);
  // a routine's runs with nothing to say fold into one line, as in the chat
  const items = useMemo<TranscriptItem[]>(
    () => (messages.some((m) => routineOf(m)) ? foldRoutineRuns(messages) : messages.map((m, index) => ({ kind: 'message', key: m.id, id: m.id, index }))),
    [messages],
  );
  const byId = convo?.byId;
  const state = PREVIEW === 'loading' || PREVIEW === 'failed' ? PREVIEW
    : !threadId ? 'empty'
      : convo?.loaded ? (messages.length ? 'shown' : 'empty')
        : !convo || convo.loading ? 'loading' : 'failed';
  const running = thread?.status === 'running' || thread?.status === 'waiting';
  const [draft, setDraft] = useState(() => dockDrafts.get(bot.id) ?? '');
  useEffect(() => { dockDrafts.set(bot.id, draft); }, [bot.id, draft]);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const scroller = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const tone = sentBubble(bot.color);
  const roundStyle = { backgroundColor: tone.fill, color: tone.ink };

  useEffect(() => { if (threadId) void loadConversation(threadId); }, [threadId]);
  // the newest at the bottom, kept in view as it comes
  const last = messages[messages.length - 1];
  useLayoutEffect(() => { const el = scroller.current; if (el) el.scrollTop = el.scrollHeight; }, [messages.length, last?.parts]);
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [draft]);

  // the box is free at once; a send the computer refuses puts the words back (unless something new was typed)
  const send = async () => {
    const text = draft.trim();
    if (!text) return;
    setDraft('');
    const ok = await sendMessage(bot.id, threadId, text, [], { direct: true }).catch(() => false);
    if (ok) return;
    if (mounted.current) setDraft((d) => (d.trim() ? d : text));
    else if (!dockDrafts.get(bot.id)) dockDrafts.set(bot.id, text);
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (isComposingKey(e)) return;
    if (isSendKey(e)) { e.preventDefault(); void send(); return; }
    // Esc with words in the box leaves the box (a second one closes the chat); the words are kept either way
    if (e.key === 'Escape' && draft.trim()) { e.preventDefault(); e.currentTarget.blur(); }
  };

  return (
    <section data-float-hit="" data-from={edge} aria-label={bot.name} className="float-card bot-accent flex h-[480px] w-[360px] flex-col" style={botAccentVars(bot.color) as React.CSSProperties}>
      <header className="flex items-center gap-2 p-2.5 ps-3">
        <BotAvatar bot={bot} size={28} compact presence={row.presence} mood={mood} />
        <span dir="auto" className="min-w-0 flex-1 truncate text-copy font-semibold tracking-ui">{bot.name}</span>
        <HeaderButton label={t('floating.openInApp')} icon={ExternalLink} onClick={() => native().openInApp({ botId: bot.id })} />
        <HeaderButton label={t('common.close')} icon={X} onClick={onClose} />
      </header>
      {state === 'shown' && byId ? (
        <div className="relative flex min-h-0 flex-1 flex-col">
          <div ref={scroller} className="float-chat flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pb-3 pt-2 [overflow-anchor:none]">
            {items.map((item) => (item.kind === 'message' ? (
              <ChatRow key={item.key} msg={byId[item.id]!} botName={bot.name} />
            ) : (
              <RoutineFoldLine key={item.key} fold={item}>
                {() => item.ids.map((id) => <ChatRow key={id} msg={byId[id]!} botName={bot.name} />)}
              </RoutineFoldLine>
            )))}
          </div>
          {/* the chat's edges (Transcript): what scrolls under the header and over the composer fades into the card */}
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-2.5 bg-gradient-to-b from-[var(--ab-content)] to-transparent" />
          <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-[18px] bg-gradient-to-t from-[var(--ab-content)] to-transparent" />
        </div>
      ) : state === 'empty' ? (
        <EmptyThread bot={bot} />
      ) : state === 'loading' ? (
        <div className="flex flex-1 items-center justify-center"><StatusOrb loading state="working" size={24} /></div>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <span className="text-ui text-muted">{t('app.error.loadThread')}</span>
          <Button size="sm" onClick={() => { if (threadId) void loadConversation(threadId); }}>{t('chat.failure.retry')}</Button>
        </div>
      )}
      <div className="p-1.5 pt-0">
        <div className={COMPOSER}>
          <textarea
            ref={field}
            dir="auto"
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            aria-label={t('composer.message', { name: bot.name })}
            placeholder={t(running ? 'composer.tellMore' : 'composer.message', { name: bot.name })}
            className={cn(FIELD, 'block max-h-[120px] resize-none')}
          />
          <div className="flex shrink-0 items-end gap-1">
            <DictateButton onText={(heard) => setDraft((d) => (d.trim() ? `${d.trimEnd()} ${heard}` : heard))} />
            {running && !draft.trim() && threadId ? (
              <Tooltip label={t('composer.stop')} side="top">
                <button type="button" aria-label={t('composer.stop')} onClick={() => void call('chat.cancel', { threadId }, { errorTitle: t('composer.stopFailed') })} className={ROUND} style={roundStyle}>
                  <span aria-hidden className="block size-2.5 rounded-[2px] bg-current" />
                </button>
              </Tooltip>
            ) : (
              <button type="button" aria-label={t('composer.send')} disabled={!draft.trim()} onClick={() => void send()} className={ROUND} style={roundStyle}>
                <Icon icon={ArrowUp} size={15} />
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

export function DockApp() {
  useT();
  useGatewayBoot();
  useThemeSync();
  const stage = useFloatingWindow('dock');
  useEffect(() => { document.title = t('floating.dock.title'); }, []);
  const edge = side();
  const bots = useStore((s) => s.bots);
  const threads = useStore((s) => s.threads);
  const pending = useStore((s) => s.pendingPermissions);
  const rows = useMemo(() => {
    const active = botActivity(bots, threads, pending);
    return [...active.filter((r) => r.bot.pinned), ...active.filter((r) => !r.bot.pinned)].slice(0, STRIP_MAX);
  }, [bots, threads, pending]);
  const [openId, setOpenId] = useState<string | null>(null);
  const shownId = openId ?? (PREVIEW ? rows[0]?.bot.id ?? null : null);
  const open = rows.find((r) => r.bot.id === shownId) ?? null;

  // no bots, no strip: the window stays hidden and takes no clicks at the screen's edge
  useEffect(() => { native().floatShow(rows.length > 0); }, [rows.length]);
  useEffect(() => {
    const down = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) setOpenId(null); };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, []);

  if (!rows.length) return <div ref={stage} />;
  return (
    <MotionConfig reducedMotion="user">
      <div className={cn('fixed inset-y-0 flex items-center', edge === 'right' ? 'right-0' : 'left-0')}>
        <div ref={stage} className={cn('flex items-center gap-2 p-3', edge === 'right' ? 'flex-row-reverse' : 'flex-row')}>
          <div
            data-float-hit=""
            style={{ borderRadius: STRIP_RADIUS, padding: STRIP_INSET }}
            className="float-card flex flex-col gap-1"
          >
            {rows.map((r) => (
              <StripItem key={r.bot.id} row={r} open={r.bot.id === shownId} onClick={() => setOpenId((id) => (id === r.bot.id ? null : r.bot.id))} />
            ))}
          </div>
          {open ? <MiniChat key={open.bot.id} row={open} edge={edge} onClose={() => setOpenId(null)} /> : null}
        </div>
      </div>
    </MotionConfig>
  );
}
