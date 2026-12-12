// Push to talk (`?view=talk›, main's `electron/talkPanel.ts›): a small panel near the bottom of the screen, opened
// by the shortcut from any app, that listens at once. Held, letting the keys go sends what was said; tapped, it
// listens until the shortcut or Enter comes again; Esc throws it away. What was said goes to the bot's current chat
// on this computer and its answer shows under it as it comes. Typing works too: the field takes over from the mic.
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { MotionConfig } from 'motion/react';
import { sentBubble, type BotMood } from '@appubot/chat-core';
import { botAccentVars } from '@appubot/theme';
import { VOICE_MAX_SECONDS, type Bot } from '@appubot/protocol';
import { ArrowUp, Check, ChevronDown, ExternalLink, MicSolid, X, type IconComponent } from '../../components/ui/icons';
import { BotAvatar, Button, Icon, Menu, ROW_HOVER, ROW_ON, ROW_PRESS, Spinner, Tooltip, cn } from '../../components/ui';
import { AiStatus } from '../../components/rare/AiStatus';
import { loadConversation, sendMessage } from '../../lib/actions';
import { syncAnimationsToTimelineOrigin } from '../../lib/animationTimelineSync';
import { isComposingKey, isSendKey, useMessagesTheme } from '../../lib/appearance';
import { useGatewayBoot } from '../../lib/boot';
import { rpc } from '../../lib/gateway';
import { native } from '../../lib/native';
import { chatThreadFor, useStore } from '../../lib/store';
import { useThemeSync } from '../../lib/theme';
import { useWorkMood } from '../../lib/workMood';
import { t, useT } from '../../lib/i18n';
import { BUBBLE_CORNERS, REPLY_BUBBLE } from '../chat/AgentTurn';
import { Bubble } from '../chat/Bubble';
import { LiveElapsed } from '../chat/LiveTimer';
import { ChatMarkdown } from '../chat/Markdown';
import { SENT_BUBBLE } from '../chat/UserMessage';
import { closeStream, createMeter, createRecorder, openMic, recordingToPcm16, toBase64, type Meter, type Recording } from '../voice/audio';
import { QUIET_ROUND } from '../voice/Dictation';
import { clock, readiness } from '../voice/models';
import { talkReply, useFloatingWindow, type TalkReply } from './shared';
import './talkDock.css';

/** the bot talked to last, kept for the next time */
const BOT_KEY = 'appubot:talkBot';
/** a press shorter than this was a tap: it keeps listening until the shortcut comes again */
const TAP_MS = 350;
const BARS = 24;
/** a blur this soon after the shortcut doesn't close the panel */
const BLUR_GRACE_MS = 800;

type Phase = 'idle' | 'opening' | 'listening' | 'hearing';

interface Live { stream: MediaStream; rec: Recording; meter: Meter | null; startedAt: number; held: boolean; timer: ReturnType<typeof setInterval> }

/** the browser preview's states: `?talk=listening›, `?talk=reply›, `?talk=waiting›, `?talk=approval› or `?talk=failed› */
const PREVIEW = import.meta.env.VITE_APPUBOT_MOCK === '1' ? new URLSearchParams(location.search).get('talk') : null;
const PREVIEW_ASK = 'What’s on my calendar today?';
const PREVIEW_REPLY = 'Two things: the **design review at 11:00** and lunch with Priya at 1:30. I moved the 4:00 call to tomorrow as you asked.';

/** a key of the shortcut: Space or a modifier (letting any of them go ends a held press) */
const shortcutKey = (e: KeyboardEvent): boolean => e.code === 'Space' || ['Alt', 'Control', 'Meta', 'Shift'].includes(e.key);

/** The mic's level while it listens, the newest on the right, and the time: the composer's listening strip (Dictation). */
function ListeningStrip({ levels, elapsed }: { levels: number[]; elapsed: number }) {
  return (
    <span aria-hidden className="flex h-7 min-w-0 flex-1 items-center gap-2 ps-2.5">
      <span className="flex h-5 items-center gap-[2px]">
        {Array.from({ length: BARS }, (_, i) => {
          const v = levels[levels.length - BARS + i] ?? 0;
          return <span key={i} className="w-[2.5px] rounded-full bg-fg/70 transition-[height] duration-75" style={{ height: `${Math.round(3 + v * 17)}px` }} />;
        })}
      </span>
      <span className="text-note text-muted tabular-nums">{clock(elapsed)}</span>
    </span>
  );
}

/** the bot picker's height (Menu's rows of 36px, the list scrolling past 8.5 of them, its padding and edge) */
const pickHeight = (n: number): number => Math.min(n, 8.5) * 36 + 14;
/** how long the picker waits for the window to make room for it before opening anyway */
const ROOM_MS = 250;

/**
 * The bot picker's trigger. The window fits its panel, so the room the picker needs above it is asked for first
 * (`onRoom`), and the menu opens once the window has grown; it gives the room back when the menu closes.
 */
function BotTrigger({ bot, mood, menu, onRoom }: {
  bot: Bot | null; mood: BotMood | undefined;
  menu: { onClick: () => void; 'aria-expanded': boolean; 'aria-haspopup': 'menu' }; onRoom: (on: boolean) => void;
}) {
  const open = menu['aria-expanded'];
  const opening = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => { if (!open && !opening.current) onRoom(false); }, [open, onRoom]);
  useEffect(() => () => clearTimeout(opening.current), []);
  const onClick = () => {
    if (open || opening.current) { menu.onClick(); return; }
    const go = () => {
      clearTimeout(opening.current);
      opening.current = undefined;
      window.removeEventListener('resize', go);
      menu.onClick();
    };
    window.addEventListener('resize', go);
    opening.current = setTimeout(go, ROOM_MS);
    onRoom(true);
  };
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-haspopup="menu"
      disabled={!bot}
      onClick={onClick}
      className={cn(
        'ab-press ab-pill squircle flex min-w-0 items-center gap-2 rounded-control py-1 pe-2 ps-1 outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ab-ring)]',
        open ? ROW_ON : cn(ROW_HOVER, ROW_PRESS),
      )}
    >
      <BotAvatar bot={bot} size={28} compact presence={mood ? 'working' : null} mood={mood} />
      <span dir="auto" className="min-w-0 truncate text-copy font-semibold tracking-ui">{bot?.name ?? ''}</span>
      <Icon icon={ChevronDown} size={14} className="text-muted" />
    </button>
  );
}

/** The composer's round button (send, the mic, stop), in the bot's colour: Composer.tsx's SEND at its size-7. */
export const ROUND = cn(
  'ab-press ab-pill squircle flex size-7 shrink-0 items-center justify-center rounded-control bg-fg text-[color:var(--ab-inverse)] transition-[filter] duration-100 hover:brightness-90',
  'focus-visible:outline-none focus-visible:shadow-[0_0_0_2px_var(--ab-composer),0_0_0_4px_var(--ab-ring)] disabled:opacity-20',
);
/** The composer's pill inside a floating card: 6px in from the card's edge, so its 16px corners follow the card's 22. */
export const COMPOSER = 'chat-composer-surface squircle flex items-end gap-2 rounded-card p-[6.5px]';
/** The field in it: the composer's own type and placeholder. */
export const FIELD = 'min-w-0 flex-1 bg-transparent ps-2.5 py-[3.5px] text-copy leading-[1.5] text-fg outline-none placeholder:text-muted/50 placeholder:opacity-100';

/** A header's icon button (open in AppuBot, close): the app's quiet Button, its tooltip the app's. */
export function HeaderButton({ label, icon, onClick }: { label: string; icon: IconComponent; onClick: () => void }) {
  return (
    <Tooltip label={label}>
      <Button variant="ghost" size="icon-sm" icon={icon} aria-label={label} onClick={onClick} />
    </Tooltip>
  );
}

const workingStates = () => ({ working: { label: t('chat.turn.working'), active: true } });

const STUCK_LABEL = { approval: 'floating.glance.why.approval', question: 'floating.glance.why.question', ask: 'floating.needsYou', failed: 'floating.glance.why.failed' } as const;

/** The bot can't go on without you (an approval, a question) or its turn failed: say so, with the way to its chat. */
function NeedsYouRow({ bot, stuck, className, onOpen }: { bot: Bot; stuck: NonNullable<TalkReply['stuck']>; className?: string; onOpen: () => void }) {
  return (
    <div role="status" className={cn('flex items-center gap-2 py-1', className)}>
      <BotAvatar bot={bot} size={26} mood={stuck === 'failed' ? undefined : 'needs-you'} />
      <span className="min-w-0 flex-1 truncate text-copy leading-normal text-muted">{t(STUCK_LABEL[stuck])}</span>
      <Button size="sm" onClick={onOpen}>{t('floating.glance.open')}</Button>
    </div>
  );
}

export function TalkApp() {
  useT();
  useGatewayBoot();
  useThemeSync();
  const stage = useFloatingWindow('talk');
  const bots = useStore((s) => s.bots);
  const [picked, setPicked] = useState<string | null>(() => { try { return localStorage.getItem(BOT_KEY); } catch { return null; } });
  const bot = bots.find((b) => b.id === picked) ?? bots[0] ?? null;
  const threadId = useStore((s) => chatThreadFor(s, bot?.id ?? null));
  const models = useStore(useShallow((s) => readiness(s.voice, s.settings, 'dictate')));
  const mood = useWorkMood(bot?.id);
  const [phase, setPhase] = useState<Phase>(PREVIEW === 'listening' ? 'listening' : 'idle');
  const [elapsed, setElapsed] = useState(PREVIEW === 'listening' ? 4200 : 0);
  /** why nothing was sent (nothing heard, the mic or the speech model failed): the field's placeholder until you type or speak */
  const [notice, setNotice] = useState<string | null>(() => (PREVIEW === 'failed' ? t('voice.dictate.nothingHeard') : null));
  const themed = useMessagesTheme();
  const [levels, setLevels] = useState<number[]>(() => (PREVIEW === 'listening' ? Array.from({ length: BARS }, (_, i) => Math.abs(Math.sin(i * 0.55)) * 0.85) : []));
  const [draft, setDraft] = useState('');
  const [sent, setSent] = useState<{ text: string; at: number } | null>(null);
  const [picking, setPicking] = useState(false);
  /** the picker is remounted (so closed) when the panel goes or starts afresh */
  const [menuKey, setMenuKey] = useState(0);
  const live = useRef<Live | null>(null);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => { document.title = t('floating.talk.title'); }, []);
  useEffect(() => { if (threadId) void loadConversation(threadId); }, [threadId]);

  // the answer: the newest message of the bot's since what was sent, and whether the bot needs you to go on
  const convo = useStore((s) => (threadId ? s.convo[threadId] : undefined));
  const thread = useStore((s) => s.threads.find((x) => x.id === threadId));
  const approval = useStore((s) => !!threadId && s.pendingPermissions.some((p) => p.threadId === threadId && !p.resolvedAt));
  const reply: TalkReply | null = PREVIEW === 'waiting' ? null : PREVIEW === 'reply'
    ? { text: PREVIEW_REPLY, streaming: false, stuck: null, done: true }
    : PREVIEW === 'approval' ? { text: '', streaming: false, stuck: 'approval', done: false }
      : sent && convo
        ? talkReply({ sentAt: sent.at, messages: convo.ids.map((id) => convo.byId[id]).filter((m): m is NonNullable<typeof m> => !!m), thread, approval })
        : null;
  const shownSent = sent ?? (PREVIEW === 'reply' || PREVIEW === 'waiting' || PREVIEW === 'approval' ? { text: PREVIEW_ASK, at: Date.now() - 3000 } : null);

  const stopMic = (): Live | null => {
    const l = live.current;
    live.current = null;
    if (!l) return null;
    clearInterval(l.timer);
    l.meter?.stop();
    return l;
  };

  const send = useCallback(async (text: string) => {
    const words = text.trim();
    if (!words || !bot) return;
    const at = Date.now();
    setSent({ text: words, at });
    setDraft('');
    setNotice(null);
    try { localStorage.setItem(BOT_KEY, bot.id); } catch { /* storage unavailable */ }
    // not sent (the computer refused or is away): the bubble goes and the words come back to the field
    const ok = await sendMessage(bot.id, threadId, words, [], { direct: true }).catch(() => false);
    if (ok) return;
    setSent((cur) => (cur?.at === at ? null : cur));
    setDraft((d) => (d.trim() ? d : words));
  }, [bot, threadId]);

  const finish = useCallback(async () => {
    const l = stopMic();
    if (!l) return;
    setPhase('hearing');
    try {
      const blob = await l.rec.stop();
      closeStream(l.stream);
      const { pcm16 } = await recordingToPcm16(blob);
      const res = await rpc('voice.transcribe', { audio: toBase64(pcm16), format: 'pcm16' }, { timeoutMs: 120_000 });
      if (res.text.trim()) await send(res.text);
      else setNotice(t('voice.dictate.nothingHeard'));
    } catch {
      setNotice(t('voice.dictate.failed'));
    } finally {
      setPhase('idle');
    }
  }, [send]);

  const cancel = useCallback(() => {
    const l = stopMic();
    if (l) { l.rec.discard(); closeStream(l.stream); }
    setPhase('idle');
  }, []);

  const begin = useCallback(async (held: boolean) => {
    if (live.current) return;
    if (models.state !== 'ready') {
      // the speech model isn't here yet: it downloads, and the field takes words meanwhile
      if (models.state !== 'downloading' && models.state !== 'unsupported') void rpc('voice.prepare', { only: 'speech' }).catch(() => undefined);
      field.current?.focus();
      return;
    }
    setPhase('opening');
    setNotice(null);
    void rpc('voice.warm', { only: 'speech' }).catch(() => undefined);
    try {
      const stream = await openMic();
      const rec = createRecorder(stream);
      let meter: Meter | null = null;
      try { meter = createMeter(stream, (v) => setLevels((ls) => [...ls.slice(1 - BARS * 2), v])); } catch { meter = null; }
      const startedAt = Date.now();
      const timer = setInterval(() => {
        const ms = Date.now() - startedAt;
        setElapsed(ms);
        if (ms >= VOICE_MAX_SECONDS * 1000 - 1000) void finishRef.current();
      }, 250);
      live.current = { stream, rec, meter, startedAt, held, timer };
      setLevels([]);
      setElapsed(0);
      setPhase('listening');
    } catch {
      setPhase('idle');
      setNotice(t('voice.mic.openFailed'));
      field.current?.focus();
    }
  }, [models.state]);

  const finishRef = useRef(finish);
  finishRef.current = finish;
  const beginRef = useRef(begin);
  beginRef.current = begin;
  const cancelRef = useRef(cancel);
  cancelRef.current = cancel;

  const hide = useCallback(() => { cancelRef.current(); setPicking(false); setMenuKey((k) => k + 1); native().talkHide(); }, []);

  // the shortcut: it opened the panel (listen), or came again (a held press repeating is ignored; a tap's second press sends)
  // when the shortcut last came: the panel coming forward can blur it for a moment, which isn't leaving it
  const pressedAt = useRef(0);
  useEffect(() => native().onTalkKey(({ fresh }) => {
    pressedAt.current = Date.now();
    const l = live.current;
    if (fresh) { setSent(null); setPicking(false); setMenuKey((k) => k + 1); setDraft(''); setNotice(null); if (!l) void beginRef.current(true); return; }
    if (l) { if (!l.held) void finishRef.current(); return; }
    void beginRef.current(true);
  }), []);

  useEffect(() => {
    const up = (e: KeyboardEvent) => {
      const l = live.current;
      if (!l?.held || !shortcutKey(e)) return;
      if (Date.now() - l.startedAt < TAP_MS) { l.held = false; return; }
      void finishRef.current();
    };
    const down = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); hide(); return; }
      if (e.key === 'Enter' && live.current && !draft.trim()) { e.preventDefault(); void finishRef.current(); }
    };
    // clicked away while nothing is being heard: the panel goes
    const blur = () => { if (!live.current && !PREVIEW && Date.now() - pressedAt.current > BLUR_GRACE_MS) hide(); };
    window.addEventListener('keyup', up);
    window.addEventListener('keydown', down);
    window.addEventListener('blur', blur);
    return () => { window.removeEventListener('keyup', up); window.removeEventListener('keydown', down); window.removeEventListener('blur', blur); };
  }, [hide, draft]);

  useEffect(() => () => cancelRef.current(), []);

  const listening = phase === 'listening';
  const busy = phase === 'opening' || phase === 'hearing' || models.state === 'downloading';
  const tone = bot ? sentBubble(bot.color) : null;
  const roundStyle = tone ? { backgroundColor: tone.fill, color: tone.ink } : undefined;
  return (
    <MotionConfig reducedMotion="user">
      <div className="fixed inset-0 flex items-end justify-center">
        <div ref={stage} className="px-5 pb-5 pt-6" style={picking ? { paddingTop: Math.max(24, pickHeight(bots.length) + 8) } : undefined}>
          <section data-float-hit="" aria-label={t('floating.talk.title')} className={cn('float-card w-[360px]', bot && 'bot-accent')} style={bot ? (botAccentVars(bot.color) as CSSProperties) : undefined}>
            <header className="flex items-center gap-1 p-2.5">
              <Menu
                key={menuKey}
                align="start"
                anchorClassName="min-w-0"
                trigger={(menu) => <BotTrigger bot={bot} mood={mood} menu={menu} onRoom={setPicking} />}
                items={bots.map((b) => ({
                  label: b.name,
                  leading: <BotAvatar bot={b} size={16} still />,
                  current: b.id === bot?.id,
                  hint: b.id === bot?.id ? <Icon icon={Check} size={14} className="-me-0.5 text-fg" /> : undefined,
                  onSelect: () => { setPicked(b.id); try { localStorage.setItem(BOT_KEY, b.id); } catch { /* storage unavailable */ } },
                }))}
              />
              <span className="flex-1" />
              {bot ? <HeaderButton label={t('floating.openInApp')} icon={ExternalLink} onClick={() => { native().openInApp({ botId: bot.id }); hide(); }} /> : null}
              <HeaderButton label={t('common.close')} icon={X} onClick={hide} />
            </header>
            {shownSent ? (
              <div className="flex max-h-[340px] flex-col overflow-y-auto px-3 pb-3 pt-1">
                <div className="flex justify-end pb-3.5">
                  {themed ? (
                    <Bubble side="out" className="w-max max-w-[85%]"><ChatMarkdown text={shownSent.text} variant="user" /></Bubble>
                  ) : (
                    <div
                      dir="auto"
                      className={cn(SENT_BUBBLE, 'max-w-[85%]')}
                      style={{ backgroundColor: tone?.fill, color: tone?.ink, '--ab-fg': tone?.ink, '--ab-link': tone?.ink } as CSSProperties}
                    >
                      <ChatMarkdown text={shownSent.text} variant="user" />
                    </div>
                  )}
                </div>
                {reply?.text ? (
                  themed ? (
                    <Bubble side="in" className="w-fit max-w-[88%]"><ChatMarkdown text={reply.text} streaming={reply.streaming} /></Bubble>
                  ) : (
                    <div className={cn(REPLY_BUBBLE, BUBBLE_CORNERS.only, 'max-w-[88%]')}><ChatMarkdown text={reply.text} streaming={reply.streaming} /></div>
                  )
                ) : null}
                {reply?.stuck && bot ? (
                  <NeedsYouRow bot={bot} stuck={reply.stuck} className={reply.text ? 'pt-3.5' : undefined} onOpen={() => { native().openInApp({ botId: bot.id }); hide(); }} />
                ) : reply?.text || reply?.done ? null : (
                  <AiStatus
                    ref={syncAnimationsToTimelineOrigin}
                    className="py-1"
                    state="working"
                    states={workingStates()}
                    label={t('chat.turn.working')}
                    icon={<BotAvatar bot={bot} size={26} mood={mood ?? 'working'} />}
                    iconSize={26}
                    time={<LiveElapsed since={shownSent.at} />}
                  />
                )}
              </div>
            ) : null}
            <div className="p-1.5 pt-0">
              <div className={COMPOSER}>
                {listening ? (
                  <>
                    <ListeningStrip levels={levels} elapsed={elapsed} />
                    <Tooltip label={t('voice.dictate.discard')} side="top">
                      <button type="button" aria-label={t('voice.dictate.discard')} className={QUIET_ROUND} onClick={cancel}>
                        <Icon icon={X} size={14} strokeWidth={2.2} />
                      </button>
                    </Tooltip>
                    <Tooltip label={t('composer.send')} side="top">
                      <button type="button" aria-label={t('composer.send')} className={ROUND} style={roundStyle} onClick={() => void finish()}>
                        <Icon icon={ArrowUp} size={15} />
                      </button>
                    </Tooltip>
                  </>
                ) : (
                  <>
                    <input
                      ref={field}
                      dir="auto"
                      value={draft}
                      onChange={(e) => { setDraft(e.target.value); setNotice(null); }}
                      onKeyDown={(e) => { if (!isComposingKey(e) && isSendKey(e) && draft.trim()) { e.preventDefault(); void send(draft); } }}
                      aria-label={t('composer.message', { name: bot?.name ?? 'Appu' })}
                      placeholder={notice ?? t('composer.message', { name: bot?.name ?? 'Appu' })}
                      className={FIELD}
                    />
                    {draft.trim() ? (
                      <button type="button" aria-label={t('composer.send')} className={ROUND} style={roundStyle} onClick={() => void send(draft)}>
                        <Icon icon={ArrowUp} size={15} />
                      </button>
                    ) : (
                      <Tooltip label={t('floating.talk.speak')} side="top">
                        <button
                          type="button"
                          aria-label={t('floating.talk.speak')}
                          disabled={phase !== 'idle' || models.state === 'unsupported'}
                          className={cn(ROUND, busy && 'disabled:opacity-100')}
                          style={roundStyle}
                          onClick={() => void begin(false)}
                        >
                          {busy ? <Spinner size={13} /> : <Icon icon={MicSolid} size={16} />}
                        </button>
                      </Tooltip>
                    )}
                  </>
                )}
              </div>
            </div>
          </section>
        </div>
      </div>
    </MotionConfig>
  );
}
