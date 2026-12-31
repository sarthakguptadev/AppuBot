// The bots at the top of the screen (`?view=glance`, main's `electron/glance.ts`). On a MacBook it hides in the camera
// housing, the same black, and comes out only when something deserves a look: a question, an approval, a sign-in, a
// failure, a long task done, a routine's result or any reply not read yet. Then it shows the bot it's about on the left and one mark for why on
// the right (+N when more wait); a bot at work never wakes it. Under the pointer it drops into a panel: what waits on
// the person first, answered in place in the chat's own prompt box, then the bots at work as the chat's working row
// shows them (what each is doing in plain words, and for how long), then every bot. When the last one is handled it
// smiles for a moment and tucks back in. A screen without a notch gets one drawn the size of the Mac's own, the same black in every theme.
//
// The window is fixed and see-through; the island is one black layer the size of the open panel, revealed by a single
// animated clip, so its width, height and corners move together without a layout per frame.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, animate, motion, useMotionValue, useReducedMotion, useTransform, type MotionValue, type TargetAndTransition } from 'motion/react';
import { holdTime, timeAgo } from '@appubot/chat-core';
import type { BotMood } from '@appubot/chat-core';
import { BotAvatar, Button, Icon, cn } from '../../components/ui';
import { AlertTriangle, ArrowUp, ChevronUp, CircleCheck, KeyRound, ListChecks, Mail, MessageCircle, Plus, Repeat, ShieldQuestion, Smile, type IconComponent } from '../../components/ui/icons';
import { Shimmer } from '../../components/rare/AiStatus';
import { useBotFill } from '../../lib/botFill';
import { answerQuestion } from '../../lib/actions';
import { useGatewayBoot } from '../../lib/boot';
import { native } from '../../lib/native';
import { optimisticCall } from '../../lib/optimistic';
import { useThemeSync } from '../../lib/theme';
import { t, useT } from '../../lib/i18n';
import { useGlanceDemo, type GlanceDemo } from '../../dev/glanceDemo';
import { heyAppuDemo, heyAppuScene } from '../../dev/heyAppuDemo';
import { useStore } from '../../lib/store';
import { ApprovalPreview } from '../chat/ApprovalBar';
import { SEND } from '../chat/Composer';
import { Chip } from '../chat/FormCard';
import { SENT_BUBBLE } from '../chat/UserMessage';
import { LiveElapsed } from '../chat/LiveTimer';
import type { GlanceShape } from '../../../../preload/api';
import { EAR, WINDOW, cornerRadius, earSize, gridScrolls, islandSize, islandState, needOf, onIsland, openWidth, type Reason, type Wake } from './glanceModel';
import { AskAppu, SessionBand, SessionPanel } from './heyAppu/IslandSession';
import { sessionShows } from './heyAppu/heyAppuModel';
import { useHeyAppu } from './heyAppu/useHeyAppu';
import { useHeyAppuTalk } from './heyAppu/useHeyAppuTalk';
import { heyAppuOn, type HeyAppuState } from '@appubot/protocol';
import { useGlance, type Ask, type BotCell, type Glance, type Live, type Room } from './glanceNews';
import './floating.css';
import './glance.css';

/** Hey Appu alone on the island: the bots aren't asked for there (Settings › General › On your screen) */
const BOTS_OFF = typeof location !== 'undefined' && new URLSearchParams(location.search).get('bots') === 'off';

/** the most bots at work the panel lists */
const WORK_ROWS = 3;
/** a new state shows only once it has held this long; a bot on the island stays at least this long */
const SETTLE_MS = 600;
const HOLD_MS = 4000;
const NUDGE_MS = 1600;
const CLEAR_MS = 2400;
/** the pointer off the island this long closes it; the close has settled this long after */
const LEAVE_MS = 260;
const SETTLED_MS = 480;
/** an open panel counts as looked at only after this long */
const LOOK_MS = 700;
/** mascots keep moving this long after the island's content changes, then hold still until it opens */
const LIVELY_MS = 3000;

const OPEN_SPRING = { type: 'spring', stiffness: 380, damping: 34 } as const;
/**
 * Under a finger the island opens and closes on one spring, turned back from wherever it is by the next tap: this long
 * (s), and shorter the sooner that tap comes.
 */
const TAP = { response: 0.385, damping: 0.86, least: 0.11, most: 0.3, quick: 1.25, share: 0.6 };
const tapSpring = (response: number) => { const w = (2 * Math.PI) / response; return { type: 'spring', stiffness: w * w, damping: 2 * TAP.damping * w, restDelta: 0.1 } as const; };
/** the light sensor, left of the camera by this share of the housing's width */
const SENSOR = 0.146;
const SOFT = [0.25, 0.8, 0.25, 1] as const;
const OUT = [0.22, 1, 0.36, 1] as const;
const LIVELY = { type: 'spring', stiffness: 500, damping: 18 } as const;

/** one mark for why it came out, a line icon from the app's set (its words are the accessible label) */
const MARK: Record<Reason | 'clear', IconComponent> = {
  question: MessageCircle, approval: ShieldQuestion, signin: KeyRound, ask: ListChecks, failed: AlertTriangle, finished: CircleCheck, routine: Repeat, replied: Mail,
  clear: Smile,
};
const MOOD: Record<Reason | 'clear', BotMood> = { question: 'needs-you', approval: 'needs-you', signin: 'needs-you', ask: 'needs-you', failed: 'rest', finished: 'happy', routine: 'happy', replied: 'happy', clear: 'happy' };

/** The page's zoom: the window's points per CSS pixel (1 in the browser preview). */
function pageZoom(): number {
  if (import.meta.env.VITE_APPUBOT_MOCK === '1' || !window.innerWidth) return 1;
  const z = window.outerWidth / window.innerWidth;
  return Number.isFinite(z) && z > 0.25 && z < 5 ? z : 1;
}

function readShape(): GlanceShape {
  const q = new URLSearchParams(location.search);
  const virtual = q.get('virtual') === '1';
  const notchHeight = Number(q.get('notchHeight')) || 32;
  return { notchWidth: Number(q.get('notchWidth')) || 185, notchHeight, band: Number(q.get('band')) || (virtual ? notchHeight : Math.max(notchHeight, 37)), virtual };
}

/** The wake on the island: a change shows once it has held a moment, and a bot stays a while before another replaces it. */
function useSteady(next: Wake | null): Wake | null {
  const [shown, setShown] = useState(next);
  const since = useRef(Date.now());
  useEffect(() => {
    if ((next?.key ?? null) === (shown?.key ?? null)) return;
    const hold = shown && next && next.botId !== shown.botId ? since.current + HOLD_MS - Date.now() : 0;
    const timer = setTimeout(() => { setShown(next); since.current = Date.now(); }, Math.max(SETTLE_MS, hold));
    return () => clearTimeout(timer);
  }, [next, shown]);
  return shown;
}

/** True for a while after `key` changes (and while `on`): mascots move only then. */
function useLively(key: string, on: boolean): boolean {
  const [lively, setLively] = useState(true);
  useEffect(() => {
    setLively(true);
    const timer = setTimeout(() => setLively(false), LIVELY_MS);
    return () => clearTimeout(timer);
  }, [key]);
  return lively || on;
}

/** A bot's one word: what a waiting bot needs in the bots list's words (Review, Answer), else what it is doing. */
function stateWord(c: BotCell): string {
  const need = needOf(c.state);
  if (need) return t(need === 'review' ? 'sidebar.need.review' : 'sidebar.need.answer');
  switch (c.state) {
    case 'question': case 'approval': case 'ask': return t('floating.glance.waiting');
    case 'failed': return t('floating.glance.failed');
    case 'replying': return t('floating.glance.replying');
    case 'working': return t('floating.working');
    case 'thinking': return t('floating.glance.thinking');
    case 'replied': return t('floating.glance.replied');
    case 'idle': {
      if (c.heldUntil === undefined) return timeAgo(c.lastAt);
      return c.heldUntil > Date.now() ? t('sidebar.hold.line', { time: holdTime(c.heldUntil) }) : t('sidebar.hold.lineLater');
    }
  }
}

/** The closed island's bot (in the pose of why it woke) and its mark, arriving with a small beat. */
function Compact({ wake, clear, cells, count, still, slots }: {
  wake: Wake | null; clear: string | null; cells: BotCell[]; count: number; still: boolean;
  slots: { left: MotionValue<number>; right: MotionValue<number>; top: number };
}) {
  const reason: Reason | 'clear' = wake?.reason ?? 'clear';
  const cell = cells.find((c) => c.botId === (wake?.botId ?? clear));
  if (!cell) return null;
  const key = wake?.key ?? `clear:${clear}`;
  const beat: TargetAndTransition = reason === 'failed'
    ? { x: [0, 1.5, -1.5, 1.5, -1.5, 0], transition: { duration: 0.5, delay: 0.18, ease: 'easeInOut' as const } }
    : reason === 'finished' || reason === 'routine' || reason === 'replied'
      ? { y: [0, -5, 0, -2, 0], rotate: [0, -8, 8, -3, 0], transition: { duration: 0.85, delay: 0.18, ease: 'easeInOut' as const } }
      : reason === 'clear' ? {} : { rotate: [0, -12, 10, -6, 0], transition: { duration: 0.7, delay: 0.18, ease: 'easeInOut' as const } };
  return (
    <motion.div className="glance-compact" initial={{ opacity: 1 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.16, ease: OUT } }}>
      <motion.span className="glance-slot" style={{ x: slots.left, top: slots.top }}>
        <motion.span
          key={key}
          className="glance-slot-in"
          initial={{ opacity: 0, scale: 0.9, y: -8, filter: 'blur(3px)' }}
          animate={{ opacity: 1, scale: 1, y: 0, filter: 'blur(0px)', transition: { ...LIVELY, opacity: { duration: 0.16 }, filter: { duration: 0.16 } } }}
          exit={{ opacity: 0, scale: 0.9, y: -4, filter: 'blur(3px)', transition: { duration: 0.1 } }}
        >
          <motion.span className="glance-beat" animate={beat}>
            <BotAvatar bot={cell.bot} size={20} compact mood={MOOD[reason]} still={still} cheer={false} />
          </motion.span>
          {count > 0 ? <span className="glance-more">+{count}</span> : null}
        </motion.span>
      </motion.span>
      <motion.span className="glance-slot" style={{ x: slots.right, top: slots.top }}>
        <AnimatePresence mode="popLayout">
          <motion.span
            key={key}
            role="img"
            aria-label={t(`floating.glance.why.${reason}`)}
            className="glance-mark"
            initial={{ opacity: 0, scale: 0.5, y: 6, rotate: reason === 'finished' || reason === 'routine' || reason === 'clear' ? -24 : 0, filter: 'blur(3px)' }}
            animate={{ opacity: 1, scale: 1, y: 0, rotate: 0, filter: 'blur(0px)', transition: { ...LIVELY, opacity: { duration: 0.16 }, filter: { duration: 0.16 } } }}
            exit={{ opacity: 0, scale: 0.96, filter: 'blur(4px)', transition: { duration: 0.1 } }}
          >
            <Icon icon={MARK[reason]} size={16} />
          </motion.span>
        </AnimatePresence>
      </motion.span>
    </motion.div>
  );
}

/** One bot in the open panel: its mascot with the app's own marks, its name and one word. */
function Cell({ cell, index, cheer, onOpen }: { cell: BotCell; index: number; cheer: number; onOpen: (c: BotCell) => void }) {
  const [cheerKey, setCheerKey] = useState(0);
  useEffect(() => {
    if (!cheer) return;
    const timer = setTimeout(() => setCheerKey(cheer), Math.min(index, 6) * 60);
    return () => clearTimeout(timer);
  }, [cheer, index]);
  const waiting = cell.state === 'question' || cell.state === 'approval' || cell.state === 'ask';
  return (
    <motion.button
      type="button"
      className="glance-cell"
      onClick={() => onOpen(cell)}
      initial={{ opacity: 0, scale: 0.6, y: 6 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      transition={{ ...LIVELY, delay: Math.min(index, 6) * 0.03 }}
      whileHover="hover"
      whileTap="press"
    >
      <motion.span className="glance-mascot" variants={{ hover: { y: -1, scale: 1.06, transition: { duration: 0.22, ease: OUT } }, press: { scale: 0.96, transition: { duration: 0.16 } } }}>
        <BotAvatar bot={cell.bot} size={28} compact presence={waiting ? 'needs-you' : cell.busy ? 'working' : null} mood={waiting ? 'needs-you' : cell.busy ? 'working' : 'rest'} cheerKey={cheerKey || undefined} />
        {waiting || cell.busy ? null : cell.state === 'failed' ? <span className="glance-dot" data-tone="failed" /> : cell.fresh && cell.state === 'replied' ? <span className="glance-dot" data-tone="fresh" /> : null}
      </motion.span>
      <span dir="auto" className="glance-name">{cell.name}</span>
      <span className="glance-state" data-need={waiting || undefined}>{stateWord(cell)}</span>
    </motion.button>
  );
}

/** Opens what a row is about in the main window: the group's room it is in, else the bot. */
function openPlace(o: { botId: string; room?: Room }): void {
  native().openInApp(o.room ? { groupId: o.room.groupId, chatId: o.room.chatId } : { botId: o.botId });
}

/** An ask answered here, shown answered for a moment before it folds away. */
interface Sent { ask: Ask; answer: string }

/**
 * One ask in the chat's prompt box: the bot, what it asks, then the answers. A question gets the chat's answer chips
 * and the composer's own field and send circle in the bot's colour; an approval the chat card's preview with Allow once
 * and Reject; anything else Open. Answered, the answer shows as the person's own bubble and the question dims.
 */
function AskBox({ ask, bot, others, sent, draftAtStart, onPage, onSent, onPin }: {
  ask: Ask; bot: BotCell['bot'] | undefined; others: { key: string; botName: string; bot: BotCell['bot'] | undefined }[]; sent: string | null; draftAtStart: string | null;
  onPage: (key: string) => void; onSent: (s: Sent) => void; onPin: (on: boolean) => void;
}) {
  const [draft, setDraft] = useState(draftAtStart ?? '');
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { if (draftAtStart !== null) field.current?.focus(); }, [draftAtStart]);
  const tone = useBotFill(bot?.color);
  const send = (answer: string) => {
    if (ask.kind !== 'question' || !answer.trim()) return;
    onPin(false);
    onSent({ ask, answer: answer.trim() });
    void answerQuestion(ask.questionId, answer.trim());
  };
  const respond = (kind: 'allow' | 'always' | 'reject') => {
    if (ask.kind !== 'approval') return;
    const option = kind === 'always' ? alwaysOption(ask) : ask.req.options.find((o) => o.kind === `${kind}_once`) ?? ask.req.options.find((o) => o.kind.startsWith(kind));
    if (!option) return;
    onSent({ ask, answer: kind === 'allow' ? allowLabel(ask) : kind === 'always' ? t('chat.approval.alwaysAllow') : t('chat.approval.reject') });
    void optimisticCall('permissions.respond', { id: ask.req.id, optionId: option.optionId }, [{ kind: 'remove', coll: 'pendingPermissions', id: ask.req.id }], { errorTitle: t('chat.approval.sendFailed') });
  };
  return (
    <section aria-label={ask.text} className="glance-box chat-composer-surface squircle" data-sent={sent !== null || undefined}>
      <div className="glance-box-ask">
        <div className="glance-box-head">
          <BotAvatar bot={bot} size={20} compact mood={sent !== null ? 'happy' : 'needs-you'} />
          <span dir="auto" className="min-w-0 flex-1 truncate text-ui font-medium text-fg-2">
            {ask.botName}
            {ask.room ? <span className="font-normal text-muted"> · {ask.room.name}</span> : null}
          </span>
          {others.map((o) => (
            <motion.button key={o.key} type="button" className="glance-page" aria-label={o.botName} onClick={() => onPage(o.key)} whileTap={{ scale: 0.92 }}>
              <BotAvatar bot={o.bot} size={16} compact still />
            </motion.button>
          ))}
        </div>
        <p dir="auto" className={cn('glance-box-q text-copy font-display font-semibold tracking-[-0.04em]', sent !== null ? 'text-muted' : 'text-fg')}>{ask.text}</p>
        {sent !== null ? (
          <motion.div className="glance-box-sent" initial={{ opacity: 0, y: 4, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={LIVELY}>
            <span dir="auto" className={cn(SENT_BUBBLE, 'glance-sent-bubble max-w-[85%] truncate')}>{sent}</span>
          </motion.div>
        ) : ask.kind === 'question' ? (
          ask.options.length ? (
            <div className="glance-box-actions">
              {ask.options.map((o) => <Chip key={o} on={false} disabled={false} onClick={() => send(o)}>{o}</Chip>)}
            </div>
          ) : null
        ) : ask.kind === 'approval' ? (
          <>
            {ask.req.purchase ? null : <div className="mt-2.5"><ApprovalPreview req={ask.req} /></div>}
            <div className="glance-box-actions">
              <Button size="sm" variant="primary" onClick={() => respond('allow')}>{allowLabel(ask)}</Button>
              {alwaysOption(ask) ? <Button size="sm" variant="secondary" onClick={() => respond('always')}>{t('chat.approval.alwaysAllow')}</Button> : null}
              <Button size="sm" variant="danger" onClick={() => respond('reject')}>{t('chat.approval.reject')}</Button>
            </div>
          </>
        ) : (
          <div className="glance-box-actions">
            <Button size="sm" variant="primary" icon={ask.reason === 'signin' ? KeyRound : undefined} onClick={() => openPlace(ask)}>{t('floating.glance.open')}</Button>
          </div>
        )}
      </div>
      {sent === null && ask.kind === 'question' ? (
        <form className="glance-box-field" onSubmit={(e) => { e.preventDefault(); send(draft); }}>
          <input
            ref={field}
            dir="auto"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onFocus={() => onPin(true)}
            onBlur={() => { if (!draft.trim()) onPin(false); }}
            onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setDraft(''); e.currentTarget.blur(); onPin(false); } }}
            placeholder={t('floating.glance.typeAnswer')}
            aria-label={t('floating.glance.typeAnswer')}
            className="min-w-0 flex-1 bg-transparent text-copy leading-[1.5] text-fg outline-none placeholder:text-muted/50 placeholder:opacity-100"
          />
          <button type="submit" aria-label={t('floating.send')} disabled={!draft.trim()} className={cn(SEND, 'size-7 transition-[filter] duration-100 hover:brightness-90')} style={{ backgroundColor: tone.fill, color: tone.ink }}>
            <Icon icon={ArrowUp} size={15} />
          </button>
        </form>
      ) : null}
    </section>
  );
}

const allowLabel = (ask: Ask): string => (ask.kind === 'approval' && ask.req.purchase ? t('shared.approval.confirmPurchase') : t('chat.approval.allowOnce'));
/** the approval's Always allow, as the chat's approval bar offers it (never on a purchase) */
const alwaysOption = (ask: Ask) => (ask.kind === 'approval' && !ask.req.purchase ? ask.req.options.find((o) => o.kind === 'allow_always') : undefined);

/**
 * The bots at work, as the chat's working row shows a bot: its avatar at work, what it is doing in plain words
 * shimmering ("Reading report.md", "Typing…"; "Working" before its first step), and how long. A bot at work in a group's
 * room says which. A click opens its chat or the room.
 */
function Working({ rows, cells, onOpen }: { rows: Live[]; cells: BotCell[]; onOpen: (l: Live) => void }) {
  const reduced = useReducedMotion() ?? false;
  return (
    <motion.div
      className="glance-work"
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: 'auto', opacity: 1, transition: { height: OPEN_SPRING, opacity: { duration: 0.16 } } }}
      exit={{ height: 0, opacity: 0, transition: { height: OPEN_SPRING, opacity: { duration: 0.1 } } }}
    >
      <AnimatePresence initial={false}>
        {rows.slice(0, WORK_ROWS).map((l) => (
          <motion.button
            key={l.botId}
            type="button"
            className="glance-work-row"
            onClick={() => onOpen(l)}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1, transition: { height: OPEN_SPRING, opacity: { duration: 0.16 } } }}
            exit={{ height: 0, opacity: 0, transition: { height: { duration: 0.24, ease: OUT }, opacity: { duration: 0.12 } } }}
          >
            <span className="glance-work-in">
              <BotAvatar bot={cells.find((c) => c.botId === l.botId)?.bot} size={20} compact mood={l.mood} work={l.work} />
              <span dir="auto" className="shrink-0 truncate text-ui font-medium text-fg-2">
                {l.botName}
                {l.room ? <span className="font-normal text-muted"> · {l.room.name}</span> : null}
              </span>
              <span dir="auto" role="status" className="min-w-0 truncate text-ui tracking-ui">
                <Shimmer reduced={reduced}>{l.step ?? t('chat.turn.working')}</Shimmer>
              </span>
              <span className="ms-auto shrink-0 ps-1 text-ui text-muted tabular-nums"><LiveElapsed since={l.since} /></span>
            </span>
          </motion.button>
        ))}
      </AnimatePresence>
    </motion.div>
  );
}

/**
 * What waits on the person, one prompt box at a time: the most urgent first, the others as their bots' avatars in its
 * corner and as the edges of a deck under it. Answering one shows it answered, then the next comes up.
 */
function Asks({ asks, cells, sent, demo, onSent, onPin }: {
  asks: Ask[]; cells: BotCell[]; sent: Sent[]; demo: GlanceDemo | null; onSent: (s: Sent) => void; onPin: (on: boolean) => void;
}) {
  const [page, setPage] = useState<string | null>(null);
  const done = sent[0];
  const current = done?.ask ?? asks.find((a) => a.key === page) ?? asks[0];
  if (!current) return null;
  const waiting = asks.filter((a) => a.key !== current.key);
  const botOf = (a: Ask) => cells.find((c) => c.botId === a.botId)?.bot;
  return (
    <motion.div
      className="glance-asks"
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: 'auto', opacity: 1, transition: { height: OPEN_SPRING, opacity: { duration: 0.16 } } }}
      exit={{ height: 0, opacity: 0, transition: { height: OPEN_SPRING, opacity: { duration: 0.1 } } }}
    >
      <div className="glance-asks-in">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={current.key}
            initial={{ opacity: 0, y: 8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1, transition: { ...OPEN_SPRING, opacity: { duration: 0.16, ease: OUT } } }}
            exit={{ opacity: 0, y: -6, scale: 0.98, transition: { duration: 0.14, ease: OUT } }}
          >
            <AskBox
              ask={current}
              bot={botOf(current)}
              others={done ? [] : waiting.slice(0, 3).map((a) => ({ key: a.key, botName: a.botName, bot: botOf(a) }))}
              sent={done && done.ask.key === current.key ? done.answer : null}
              draftAtStart={demo?.answer === 'typing' && current.key === demo.askKey ? demo.draft : null}
              onPage={setPage}
              onSent={onSent}
              onPin={onPin}
            />
          </motion.div>
        </AnimatePresence>
        {waiting.slice(0, 2).map((a, i) => <span key={a.key} className="glance-deck" data-depth={i + 1} />)}
      </div>
    </motion.div>
  );
}

/** The open panel: what waits on the person, then every bot. */
function Panel({ g, ha, shape, measure, cheer, demo, askFocus, onOpen, onOpenWork, onPin }: {
  g: Glance; ha: HeyAppuState | null; shape: GlanceShape; measure: (el: HTMLElement | null) => void; cheer: number; demo: GlanceDemo | null;
  askFocus: number; onOpen: (c: BotCell) => void; onOpenWork: (l: Live) => void; onPin: (on: boolean) => void;
}) {
  const driveAllowed = useStore((s) => !!s.settings?.heyAppu?.driveAllowed);
  const [sent, setSent] = useState<Sent[]>([]);
  const { handled } = g;
  const onSent = useCallback((s: Sent) => {
    handled([s.ask.key]);
    setSent((list) => [...list, s]);
    setTimeout(() => setSent((list) => list.filter((x) => x.ask.key !== s.ask.key)), NUDGE_MS);
  }, [handled]);
  // the preview's answered question stays answered
  const demoAsk = demo?.answer === 'sent' ? g.asks.find((a) => a.key === demo.askKey) : undefined;
  const demoSent = demoAsk ? [{ ask: demoAsk, answer: demoAsk.kind === 'question' ? demoAsk.options[1] ?? demo!.draft : demo!.draft }] : [];
  const shownSent = demoSent.length ? demoSent : sent;
  const open = g.asks.filter((a) => !shownSent.some((s) => s.ask.key === a.key));
  const width = openWidth(shape);
  return (
    <motion.div
      ref={measure}
      className="glance-panel"
      style={{ width, left: (WINDOW.width - width) / 2, top: shape.band }}
      initial={{ opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0, transition: { opacity: { duration: 0.16, ease: OUT, delay: 0.05 }, y: OPEN_SPRING } }}
      exit={{ opacity: 0, y: -6, transition: { opacity: { duration: 0.2, ease: OUT }, y: { duration: 0.42, ease: SOFT } } }}
    >
      <AnimatePresence initial={false}>
        {ha?.enabled ? <AskAppu key="ask" state={ha} driveAllowed={driveAllowed} focus={askFocus} onPin={onPin} /> : null}
      </AnimatePresence>
      <AnimatePresence initial={false}>
        {open.length || shownSent.length ? <Asks key="asks" asks={open} cells={g.cells} sent={shownSent} demo={demo} onSent={onSent} onPin={onPin} /> : null}
      </AnimatePresence>
      <AnimatePresence initial={false}>
        {g.working.length ? <Working key="work" rows={g.working} cells={g.cells} onOpen={onOpenWork} /> : null}
      </AnimatePresence>
      <div className="glance-grid" data-scroll={gridScrolls(g.cells.length + 1, width) || undefined}>
        {g.cells.map((c, i) => <Cell key={c.botId} cell={c} index={i} cheer={cheer} onOpen={onOpen} />)}
        <motion.button
          type="button"
          className="glance-cell"
          aria-label={t('floating.glance.newBot')}
          onClick={() => native().openInApp({ newBot: true })}
          initial={{ opacity: 0, scale: 0.6, y: 6 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ ...LIVELY, delay: Math.min(g.cells.length, 6) * 0.03 }}
          whileTap={{ scale: 0.96 }}
        >
          <span className="glance-new"><Plus size={16} strokeWidth={1.5} /></span>
        </motion.button>
      </div>
    </motion.div>
  );
}

export function GlanceApp() {
  useT();
  useGatewayBoot();
  useThemeSync();
  useEffect(() => { document.documentElement.dataset.view = 'glance'; document.title = t('floating.glance.title'); }, []);
  const [shape, setShape] = useState<GlanceShape>(readShape);
  useEffect(() => native().onGlanceShape(setShape), []);
  // Chromium keeps one zoom per origin, so the main window's ⌘+ reaches this page too: it is undone here, so the
  // island is drawn in the screen's points and lines up with the housing
  const [zoom, setZoom] = useState(pageZoom);
  useEffect(() => {
    const on = () => setZoom(pageZoom());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const demo = useGlanceDemo();
  const all = useGlance(demo?.seed);
  const g = useMemo<Glance>(() => (BOTS_OFF ? { ...all, cells: [], wakes: [], asks: [], working: [] } : all), [all]);
  const haScene = heyAppuScene();
  const ha = useHeyAppu(useMemo(() => heyAppuDemo(haScene), [haScene]));
  const haOn = heyAppuOn(ha);
  const session = sessionShows(ha);
  const reduced = useReducedMotion() ?? false;
  const hasBots = g.cells.length > 0;
  useEffect(() => { native().floatShow(hasBots || haOn); }, [hasBots, haOn]);

  const shown = useSteady(g.wakes[0] ?? null);
  // the moment after the last thing is handled: a smile, then back into the notch
  const [clear, setClear] = useState<{ botId: string; n: number } | null>(demo?.clearBot ? { botId: demo.clearBot, n: 1 } : null);
  const lastShown = useRef(shown);
  useEffect(() => {
    const was = lastShown.current;
    lastShown.current = shown;
    if (shown) { setClear(null); return; }
    if (!was) return;
    setClear((c) => ({ botId: was.botId, n: (c?.n ?? 0) + 1 }));
    const timer = setTimeout(() => setClear(null), CLEAR_MS);
    return () => clearTimeout(timer);
  }, [shown]);

  // each new wake widens it for a moment
  const [nudge, setNudge] = useState(false);
  const known = useRef<ReadonlySet<string>>(new Set());
  const nudgeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const wakeKeys = g.wakes.map((w) => w.key).join('|');
  useEffect(() => {
    const keys = new Set(g.wakes.map((w) => w.key));
    const fresh = [...keys].some((k) => !known.current.has(k));
    const wasOut = known.current.size > 0;
    known.current = keys;
    if (!fresh || !wasOut || reduced) return;
    setNudge(true);
    clearTimeout(nudgeTimer.current);
    nudgeTimer.current = setTimeout(() => setNudge(false), NUDGE_MS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wakeKeys]);

  const [open, setOpen] = useState(!!demo?.open);
  useHeyAppuTalk(ha, { preview: !!haScene, open });
  const state = islandState({ bots: hasBots, heyAppu: haOn, session, open, awake: !!(shown || clear) });
  const [content, setContent] = useState(0);
  const observer = useRef<ResizeObserver | null>(null);
  const measure = useCallback((el: HTMLElement | null) => {
    observer.current?.disconnect();
    if (!el) return;
    setContent(el.offsetHeight);
    observer.current = new ResizeObserver(() => setContent(el.offsetHeight));
    observer.current.observe(el);
  }, []);

  const target = islandSize(shape, state, { nudge, content });
  const openHeight = islandSize(shape, 'open', { content }).height;
  const w = useMotionValue(target.width);
  const h = useMotionValue(target.height);
  /** the last open or close was a finger's: how fast it moves */
  const tapMotion = useRef<number | null>(null);
  useEffect(() => {
    const grows = target.width > w.get() + 0.5 || target.height > h.get() + 0.5;
    const how = reduced ? { duration: 0 } : tapMotion.current ? tapSpring(tapMotion.current) : grows ? OPEN_SPRING : { duration: 0.42, ease: SOFT, delay: 0.04 };
    const a = animate(w, target.width, how);
    const b = animate(h, target.height, how);
    return () => { a.stop(); b.stop(); };
  }, [target.width, target.height, reduced, w, h]);

  const live = useRef({ shape, openHeight, state, open });
  live.current = { shape, openHeight, state, open };
  const clip = useTransform(() => {
    const { shape: s, openHeight: oh } = live.current;
    const W = w.get();
    const H = h.get();
    const side = (WINDOW.width - W) / 2;
    const r = cornerRadius(s, H, oh);
    return `inset(0px ${side}px ${WINDOW.height - H}px ${side}px round 0px 0px ${r}px ${r}px)`;
  });
  const earScale = useTransform(() => earSize(live.current.shape, w.get()) / EAR);
  const leftEar = useTransform(() => (WINDOW.width - w.get()) / 2 - EAR);
  const rightEar = useTransform(() => (WINDOW.width + w.get()) / 2);
  const inset = 12;
  const leftSlot = useTransform(() => (WINDOW.width - w.get()) / 2 + inset);
  const rightSlot = useTransform(() => (WINDOW.width + w.get()) / 2 - inset - 20);

  // hover, leave, press, typing: what keeps it open
  const pinned = useRef(false);
  /** a finger opened it: it stays until the next tap, Escape or a click elsewhere, wherever the pointer is */
  const byFinger = useRef(false);
  const pressing = useRef(false);
  const hit = useRef(false);
  const leaveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const openedAt = useRef(0);
  const wakesRef = useRef(g.wakes);
  wakesRef.current = g.wakes;
  const seenRef = useRef(g.seen);
  seenRef.current = g.seen;
  const lastTap = useRef(-Infinity);
  const close = useCallback(() => {
    tapMotion.current = null;
    clearTimeout(leaveTimer.current);
    leaveTimer.current = undefined;
    pinned.current = false;
    byFinger.current = false;
    setOpen((was) => {
      if (was && Date.now() - openedAt.current >= LOOK_MS) seenRef.current(wakesRef.current.map((x) => x.key));
      return false;
    });
  }, []);
  useEffect(() => { if (open) openedAt.current = Date.now(); }, [open]);

  const pointer = useCallback((p: { x: number; y: number }) => {
    const { state: st, shape: s, open: isOpen } = live.current;
    const on = st !== 'none' && (pressing.current || onIsland(p, s, { width: w.get(), height: h.get() }, isOpen));
    if (on !== hit.current) { hit.current = on; native().glanceHit(on); }
    if (on) {
      clearTimeout(leaveTimer.current);
      leaveTimer.current = undefined;
      if (!isOpen) { tapMotion.current = null; setOpen(true); }
    } else if (isOpen && !pinned.current && !byFinger.current && !leaveTimer.current && !demo?.open) {
      leaveTimer.current = setTimeout(close, LEAVE_MS);
    }
  }, [w, h, close, demo]);

  useEffect(() => {
    const move = (e: MouseEvent) => pointer({ x: e.clientX * zoomRef.current, y: e.clientY * zoomRef.current });
    const leave = () => pointer({ x: -1e4, y: -1e4 });
    const down = () => { if (hit.current) pressing.current = true; };
    const up = (e: MouseEvent) => { pressing.current = false; move(e); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    const blur = () => { if (!demo?.open) close(); };
    document.addEventListener('mousemove', move);
    document.documentElement.addEventListener('mouseleave', leave);
    document.addEventListener('mousedown', down);
    document.addEventListener('mouseup', up);
    window.addEventListener('keydown', key);
    window.addEventListener('blur', blur);
    const off = native().onGlancePointer(pointer);
    return () => {
      document.removeEventListener('mousemove', move);
      document.documentElement.removeEventListener('mouseleave', leave);
      document.removeEventListener('mousedown', down);
      document.removeEventListener('mouseup', up);
      window.removeEventListener('keydown', key);
      window.removeEventListener('blur', blur);
      off();
    };
  }, [pointer, close, demo]);

  // in use from opening until the close has settled: main keeps it on this screen and lets it hold the keyboard
  // a run on the island never holds the keyboard: the person keeps typing in their own app
  const holds = open && state !== 'session';
  useEffect(() => {
    if (holds) { native().glanceActive(true); return; }
    const timer = setTimeout(() => native().glanceActive(false), SETTLED_MS);
    return () => clearTimeout(timer);
  }, [holds]);
  useEffect(() => { if (state === 'none' && !demo?.open) close(); }, [state, close, demo]);

  const onPickBot = useCallback((c: BotCell) => {
    seenRef.current(wakesRef.current.filter((x) => x.botId === c.botId).map((x) => x.key));
    native().openInApp({ botId: c.botId });
    close();
  }, [close]);
  const onPickWork = useCallback((l: Live) => {
    seenRef.current(wakesRef.current.filter((x) => x.botId === l.botId).map((x) => x.key));
    openPlace(l);
    close();
  }, [close]);
  const onPin = useCallback((on: boolean) => { pinned.current = on; }, []);
  const [askFocus, setAskFocus] = useState(0);
  useEffect(() => native().onGlanceTap(() => {
    const now = performance.now() / 1000;
    const since = now - lastTap.current;
    lastTap.current = now;
    const response = since < TAP.quick ? Math.min(TAP.most, Math.max(TAP.least, since * TAP.share)) : TAP.response;
    if (live.current.open) { close(); tapMotion.current = response; return; }
    if (live.current.state === 'none' || live.current.state === 'session') return;
    tapMotion.current = response;
    clearTimeout(leaveTimer.current);
    leaveTimer.current = undefined;
    byFinger.current = true;
    setOpen(true);
    setAskFocus((n) => n + 1);
  }), [close]);
  // the open shortcut: the panel opens here with the caret in the ask box, and stays open while it is typed in
  useEffect(() => native().onHeyAppuOpen(() => {
    clearTimeout(leaveTimer.current);
    leaveTimer.current = undefined;
    pinned.current = true;
    setOpen(true);
    setAskFocus((n) => n + 1);
  }), []);

  const count = Math.max(0, g.wakes.length - 1);
  const still = !useLively(`${shown?.key ?? ''}|${clear?.n ?? ''}`, open);
  if (state === 'none') return null;
  const slots = { left: leftSlot, right: rightSlot, top: (shape.band - 20) / 2 };
  return (
    <MotionConfig reducedMotion="user">
      <div className="glance" style={{ width: WINDOW.width, height: WINDOW.height, zoom: 1 / zoom }}>
        <motion.div className="glance-island" style={{ clipPath: clip }} onClick={() => { if (state !== 'session') setOpen(true); }}>
          <AnimatePresence>
            {state === 'session' && ha ? (
              <SessionBand key="band" state={ha} slots={slots} />
            ) : !open && (shown || clear) ? (
              <Compact key="compact" wake={shown} clear={clear?.botId ?? null} cells={g.cells} count={shown ? count : 0} still={still} slots={slots} />
            ) : null}
          </AnimatePresence>
          <AnimatePresence>
            {state === 'session' && ha ? (
              <SessionPanel key="session" state={ha} cells={all.cells} width={openWidth(shape)} left={(WINDOW.width - openWidth(shape)) / 2} top={shape.band} measure={measure} />
            ) : open ? (
              <Panel key="panel" g={g} ha={ha} shape={shape} measure={measure} cheer={clear?.n ?? 0} demo={demo} askFocus={askFocus} onOpen={onPickBot} onOpenWork={onPickWork} onPin={onPin} />
            ) : null}
          </AnimatePresence>
        </motion.div>
        {shape.taps ? (
          <span
            className="glance-tap"
            data-on={open && state !== 'session' ? '' : undefined}
            style={{ left: WINDOW.width / 2 - shape.notchWidth * SENSOR, top: shape.notchHeight }}
            aria-hidden
          >
            <Icon icon={ChevronUp} size={12} strokeWidth={2.5} />
          </span>
        ) : null}
        <motion.span className="glance-ear" data-side="left" style={{ x: leftEar, scale: earScale }} />
        <motion.span className="glance-ear" data-side="right" style={{ x: rightEar, scale: earScale }} />
      </div>
    </MotionConfig>
  );
}
