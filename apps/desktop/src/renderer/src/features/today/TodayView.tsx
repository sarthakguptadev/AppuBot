// Today: what the bots did in the last day, as a feed you work from (todayFeed.ts): what needs you, replies you haven't
// read, what's worth a look, and what's done. Each item is one chat, as a card with its bot, and is handled right there
// with the chat's own parts: a question's answer chips and a field with the send circle in the bot's colour, an
// approval's preview with Allow once and Reject, a sign-in's Open, a failure's Try again, a reply in full with a field
// to answer it. Handled, it shows the person's answer as their own bubble for a moment, then folds into Done.
// Up and down move between cards, Enter opens one's chat, E marks it done.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react';
import { shownPreview, stripMarkdown, type Message } from '@appubot/protocol';
import { isDefaultThreadTitle, rosterTime, sentBubble, todayItems, turnFailure, wantsTo, type TodayItem } from '@appubot/chat-core';
import { ArrowUp, ArrowUpRight, Check, KeyRound, RefreshCw, Rss } from '../../components/ui/icons';
import { BotAvatar, Button, EmptyState, Icon, Kbd, Spinner, Tooltip, cn } from '../../components/ui';
import { PAGE_COLUMN, PAGE_LABEL, PageHeader } from '../../components/layout/PageHeader';
import { loadConversation, usePendingAnswers } from '../../lib/actions';
import { useHotkey, useNow } from '../../lib/hooks';
import { useStore } from '../../lib/store';
import { t, useT } from '../../lib/i18n';
import { useTodayDemo } from '../../dev/todayDemo';
import { ApprovalPreview } from '../chat/ApprovalBar';
import { SEND } from '../chat/Composer';
import { Chip } from '../chat/FormCard';
import { ChatMarkdown } from '../chat/Markdown';
import { SENT_BUBBLE } from '../chat/UserMessage';
import { FEED_GROUPS, feedItems, feedKind, useTodayDone, type FeedGroup, type FeedItem, type FeedKind } from './todayFeed';
import * as act from './todayActions';
import './today.css';

const GROUP_KEY = { needs: 'sidebar.needsYou', replies: 'today.replies', info: 'today.info', done: 'today.done' } as const satisfies Record<FeedGroup, string>;
/** how long an answered card shows the answer before it folds into Done */
const SETTLE_MS = 1600;
/** a reply shows this much until opened up (five lines of the chat's text) */
const CLAMP_PX = 132;
const SPRING = { type: 'spring', stiffness: 420, damping: 36 } as const;
const OUT = [0.22, 1, 0.36, 1] as const;

/** The day's items, from what the app already holds (chat-core `todayItems`). */
export function useTodayItems(): TodayItem[] {
  const threads = useStore((s) => s.threads);
  const routines = useStore((s) => s.routines);
  const pending = useStore((s) => s.pendingPermissions);
  const unread = useStore((s) => s.unread);
  const now = useNow(60_000);
  return useMemo(
    () => todayItems({ threads, routines, waiting: new Set(pending.map((p) => p.threadId)), unread: new Set(Object.keys(unread)), now }),
    [threads, routines, pending, unread, now],
  );
}

/** The feed: the day's items in their groups, with what was marked done here in Done. */
export function useTodayFeed(): FeedItem[] {
  const items = useTodayItems();
  const threads = useStore((s) => s.threads);
  const done = useTodayDone();
  return useMemo(() => feedItems(items, threads, done), [items, threads, done]);
}

/** An item answered here, held in its place with the answer until it folds away. */
interface Held { item: FeedItem; sent: string }

export function TodayView() {
  const t = useT();
  useTodayDemo();
  const live = useTodayFeed();
  // until the computer's first snapshot, an empty page would say "All clear" for nothing
  const hydrated = useStore((s) => s.hydrated);
  const convo = useStore((s) => s.convo);
  const now = useNow();
  const [held, setHeld] = useState<Record<string, Held>>({});
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const onSent = (item: FeedItem, sent: string) => {
    setHeld((h) => ({ ...h, [item.threadId]: { item, sent } }));
    clearTimeout(timers.current.get(item.threadId));
    timers.current.set(item.threadId, setTimeout(() => {
      act.done(item.threadId);
      setHeld((h) => { const n = { ...h }; delete n[item.threadId]; return n; });
    }, SETTLE_MS));
  };

  // an answered card stays where it was while it shows the answer, though its chat has moved on
  const items = useMemo(() => {
    const out = live.map((x) => (held[x.threadId] ? held[x.threadId]!.item : x));
    for (const h of Object.values(held)) if (!live.some((x) => x.threadId === h.item.threadId)) out.push(h.item);
    return out.sort((a, b) => FEED_GROUPS.indexOf(a.feed) - FEED_GROUPS.indexOf(b.feed) || b.at - a.at);
  }, [live, held]);

  // a card shows its chat's words in full: their messages come in once
  useEffect(() => {
    for (const x of items.slice(0, 40)) if (x.feed !== 'done' && !convo[x.threadId]?.loaded && !convo[x.threadId]?.loading) void loadConversation(x.threadId);
  }, [items, convo]);

  const list = useRef<HTMLDivElement>(null);
  const cards = () => [...(list.current?.querySelectorAll<HTMLElement>('[data-feed-card]') ?? [])];
  const move = (from: number, by: number) => {
    const all = cards();
    const next = all[Math.min(all.length - 1, Math.max(0, from + by))];
    next?.focus();
    next?.scrollIntoView({ block: 'nearest' });
  };
  // nothing focused yet: ↓ or ↑ starts at the top
  useHotkey((e) => (e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.metaKey && !e.ctrlKey && !e.altKey && (document.activeElement === document.body || document.activeElement === null), () => move(-1, 1), items.length > 0);
  const onKeyDown = (e: ReactKeyboardEvent) => {
    const target = e.target as HTMLElement;
    if (e.metaKey || e.ctrlKey || e.altKey || target.matches('input, textarea, [contenteditable="true"]')) return;
    const card = target.closest<HTMLElement>('[data-feed-card]');
    if (!card) return;
    const at = cards().indexOf(card);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); move(at, e.key === 'ArrowDown' ? 1 : -1); return; }
    const id = card.dataset.thread!;
    if (e.key === 'Enter' && target === card) { e.preventDefault(); act.open(id); return; }
    if ((e.key === 'e' || e.key === 'E') && card.dataset.group !== 'done') {
      e.preventDefault();
      act.done(id);
      requestAnimationFrame(() => move(Math.max(0, at - 1), at > 0 ? 1 : 0));
    }
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <PageHeader icon={Rss} title={t('today.title')} />
      <div className="min-h-0 flex-1 overflow-y-auto pb-24">
        {!hydrated ? (
          <div className="flex justify-center py-16"><Spinner size={14} className="text-muted" /></div>
        ) : items.length ? (
          <div ref={list} className={cn(PAGE_COLUMN, 'max-w-[680px]')} onKeyDown={onKeyDown}>
            <LayoutGroup>
              {FEED_GROUPS.map((g) => {
                const rows = items.filter((x) => x.feed === g);
                return rows.length ? (
                  <motion.section key={g} layout="position" aria-label={t(GROUP_KEY[g])} className="today-group">
                    <h2 className={cn(PAGE_LABEL, 'px-3.5')}>{t(GROUP_KEY[g])}</h2>
                    <ul className="flex flex-col gap-2">
                      <AnimatePresence initial={false} mode="popLayout">
                        {rows.map((x) => (
                          <motion.li
                            key={x.threadId}
                            layoutId={x.threadId}
                            layout="position"
                            initial={{ opacity: 0, scale: 0.98 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.14, ease: OUT } }}
                            transition={SPRING}
                          >
                            <FeedCard item={x} now={now} sent={held[x.threadId]?.sent ?? null} onSent={(s) => onSent(x, s)} />
                          </motion.li>
                        ))}
                      </AnimatePresence>
                    </ul>
                  </motion.section>
                ) : null;
              })}
            </LayoutGroup>
          </div>
        ) : (
          <EmptyState icon={Rss} title={t('today.empty')} className="h-full" />
        )}
      </div>
    </div>
  );
}

const NO_MESSAGES: Message[] = [];

/** One chat: its bot, what it said or asks, and what can be done about it here. */
function FeedCard({ item, now, sent, onSent }: { item: FeedItem; now: number; sent: string | null; onSent: (sent: string) => void }) {
  const bot = useStore((s) => s.bots.find((b) => b.id === item.botId));
  const thread = useStore((s) => s.threads.find((x) => x.id === item.threadId));
  const c = useStore((s) => s.convo[item.threadId]);
  const messages = useMemo(() => (c ? c.ids.map((id) => c.byId[id]!).filter(Boolean) : NO_MESSAGES), [c]);
  const pending = useStore((s) => s.pendingPermissions);
  const answered = usePendingAnswers();
  const preview = stripMarkdown(shownPreview(thread?.lastMessagePreview));
  const live = useMemo(() => feedKind(item, messages, pending, answered, preview), [item, messages, pending, answered, preview]);
  // answered here, the card keeps showing what it asked while the answer shows, though the chat has moved on
  const asked = useRef(live);
  if (sent === null) asked.current = live;
  const what = sent === null ? live : asked.current;
  const name = bot?.name ?? '';
  const title = item.routine ?? (thread && !isDefaultThreadTitle(thread.title) ? thread.title.trim() : null);
  const done = item.feed === 'done';
  const tone = sentBubble(bot?.color ?? '#8E8E93');

  return (
    <article
      tabIndex={0}
      data-feed-card
      data-thread={item.threadId}
      data-group={item.feed}
      data-sent={sent !== null || undefined}
      aria-label={title ? `${name}, ${title}` : name}
      className="today-card group/card squircle flex gap-3 outline-none"
    >
      <BotAvatar bot={bot} size={32} still mood={sent !== null ? 'happy' : undefined} className="mt-px" />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="relative flex h-5 min-w-0 items-center gap-1.5 text-ui">
          <span dir="auto" className="shrink-0 truncate font-medium text-fg">{name}</span>
          {title ? <span dir="auto" className="min-w-0 truncate text-muted">{title}</span> : null}
          <span className="min-w-2 flex-1" />
          <time className="today-time shrink-0 text-note tabular-nums text-muted">{rosterTime(item.at, now)}</time>
          <span className="today-actions absolute end-0 flex items-center gap-1">
            <Tooltip label={t('floating.glance.open')}>
              <button type="button" aria-label={t('floating.glance.open')} onClick={() => act.open(item.threadId)} className="today-icon">
                <Icon icon={ArrowUpRight} size={15} />
              </button>
            </Tooltip>
            {done ? null : (
              <Tooltip label={<span className="flex items-center gap-1.5">{t('today.markDone')}<Kbd className="h-4 text-[11px]">E</Kbd></span>}>
                <button type="button" aria-label={t('today.markDone')} onClick={() => act.done(item.threadId)} className="today-icon">
                  <Icon icon={Check} size={15} />
                </button>
              </Tooltip>
            )}
          </span>
        </header>
        {done ? (
          <p dir="auto" className="mt-0.5 truncate text-ui text-muted">{preview}</p>
        ) : (
          <Body item={item} what={what} name={name} sent={sent} onSent={onSent} />
        )}
        <AnimatePresence initial={false}>
          {sent !== null ? (
            <motion.div key="sent" className="mt-2.5 flex justify-end" initial={{ opacity: 0, y: 4, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={SPRING}>
              <span dir="auto" className={cn(SENT_BUBBLE, 'max-w-[85%] truncate')} style={{ backgroundColor: tone.fill, color: tone.ink }}>{sent}</span>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>
    </article>
  );
}

function Body({ item, what, name, sent, onSent }: { item: FeedItem; what: FeedKind; name: string; sent: string | null; onSent: (sent: string) => void }) {
  const bot = useStore((s) => s.bots.find((b) => b.id === item.botId));
  const open = sent === null;
  const tone = sentBubble(bot?.color ?? '#8E8E93');
  switch (what.kind) {
    case 'question':
      return (
        <>
          <Ask text={what.part.question} dim={!open} />
          {open && what.part.options.length ? (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {what.part.options.map((o) => <Chip key={o} on={false} disabled={false} onClick={() => { if (act.answer(what.part.questionId, o)) onSent(o); }}>{o}</Chip>)}
            </div>
          ) : null}
          {open ? <Field placeholder={t('floating.glance.typeAnswer')} tone={tone} onSend={(v) => { if (act.answer(what.part.questionId, v)) onSent(v.trim()); }} /> : null}
        </>
      );
    case 'approval': {
      const allow = what.req.purchase ? t('shared.approval.confirmPurchase') : t('chat.approval.allowOnce');
      return (
        <>
          <Ask text={t('floating.glance.wantsTo', { action: wantsTo(what.req) })} dim={!open} />
          {what.req.purchase || !open ? null : <div className="mt-2"><ApprovalPreview req={what.req} /></div>}
          {open ? (
            <Actions>
              <Button size="sm" variant="primary" onClick={() => { if (act.respond(what.req, 'allow')) onSent(allow); }}>{allow}</Button>
              <Button size="sm" variant="danger" onClick={() => { if (act.respond(what.req, 'reject')) onSent(t('chat.approval.reject')); }}>{t('chat.approval.reject')}</Button>
            </Actions>
          ) : null}
        </>
      );
    }
    case 'signin':
    case 'form':
      return (
        <>
          <Ask text={what.part.question} dim={!open} />
          <Actions>
            <Button size="sm" variant="primary" icon={what.kind === 'signin' ? KeyRound : undefined} onClick={() => act.open(item.threadId)}>{t('floating.glance.open')}</Button>
          </Actions>
        </>
      );
    case 'failed': {
      const f = turnFailure(what.message?.error, { botName: name, asked: !!what.asked });
      return (
        <>
          <Ask text={f.title} dim={!open} />
          {f.body ? <p dir="auto" className="mt-0.5 text-ui leading-snug text-muted">{f.body}</p> : null}
          {open ? (
            <Actions>
              {what.asked ? <Button size="sm" variant="primary" icon={RefreshCw} onClick={() => { if (act.retry(item.botId, item.threadId, what.asked)) onSent(what.asked!); }}>{t('chat.failure.retry')}</Button> : null}
              <Button size="sm" variant={what.asked ? 'secondary' : 'primary'} onClick={() => act.open(item.threadId)}>{t('floating.glance.open')}</Button>
            </Actions>
          ) : null}
        </>
      );
    }
    case 'reply':
      return (
        <>
          <Clamp dim={!open} text={what.text} />
          {open && item.feed !== 'info' ? <Field placeholder={t('today.replyTo', { name })} tone={tone} onSend={(v) => { if (act.reply(item.botId, item.threadId, v)) onSent(v.trim()); }} /> : null}
        </>
      );
  }
}

/** What the bot asks, in the chat question card's type. */
function Ask({ text, dim }: { text: string; dim: boolean }) {
  return <p dir="auto" className={cn('mt-1 text-copy leading-snug font-display font-semibold tracking-[-0.04em] whitespace-pre-wrap break-words transition-colors', dim ? 'text-muted' : 'text-fg')}>{text}</p>;
}

function Actions({ children }: { children: ReactNode }) {
  return <div className="mt-3 flex flex-wrap items-center gap-1.5">{children}</div>;
}

/** The bot's words in full, as the chat draws them, held to a few lines until opened up. */
function Clamp({ text, dim }: { text: string; dim: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  const reduce = useReducedMotion();
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const check = () => setLong(el.scrollHeight > el.clientHeight + 2 || (open && el.scrollHeight > CLAMP_PX));
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text, open]);
  return (
    <div className="mt-1 flex flex-col items-start">
      <motion.div
        ref={box}
        className={cn('today-clamp selectable w-full overflow-hidden text-copy transition-colors', dim && 'text-muted', !open && long && 'today-clamp-fade')}
        animate={{ maxHeight: open ? 2000 : CLAMP_PX }}
        initial={false}
        transition={reduce ? { duration: 0 } : { duration: 0.24, ease: OUT }}
      >
        <ChatMarkdown text={text} />
      </motion.div>
      {long ? (
        <button type="button" onClick={() => setOpen((o) => !o)} className="today-more mt-1 text-ui font-medium text-muted hover:text-fg">
          {open ? t('chat.turn.showLess') : t('apps.view.more')}
        </button>
      ) : null}
    </div>
  );
}

/** The composer's own field, one line: what's typed, and the send circle in the bot's colour. */
function Field({ placeholder, tone, onSend }: { placeholder: string; tone: { fill: string; ink: string }; onSend: (text: string) => void }) {
  const [draft, setDraft] = useState('');
  return (
    <form
      className="today-field chat-composer-surface mt-3 flex items-center gap-2 ps-4 pe-1.5"
      onSubmit={(e) => { e.preventDefault(); if (draft.trim()) { onSend(draft); setDraft(''); } }}
    >
      <input
        dir="auto"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setDraft(''); e.currentTarget.closest<HTMLElement>('[data-feed-card]')?.focus(); } }}
        placeholder={placeholder}
        aria-label={placeholder}
        className="h-9 min-w-0 flex-1 bg-transparent text-copy text-fg outline-none placeholder:text-muted/60 placeholder:opacity-100"
      />
      <button type="submit" aria-label={t('floating.send')} disabled={!draft.trim()} className={cn(SEND, 'size-7 transition-[filter,opacity] duration-100 hover:brightness-90')} style={{ backgroundColor: tone.fill, color: tone.ink }}>
        <Icon icon={ArrowUp} size={15} />
      </button>
    </form>
  );
}
