import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { currentChat, ownThread, type PermissionRequest } from '@appubot/protocol';
import { getLocale, threadTitle } from '@appubot/chat-core';
import { botAccentVars } from '@appubot/theme';
import { Bell, MonitorSmartphone, ShieldQuestion } from '../../components/ui/icons';
import { Button, EmptyState, Icon, SaidHere, cn, useSpot } from '../../components/ui';
import { connectionDropped, openThread, sendMessage } from '../../lib/actions';
import { useHeldFor } from '../../lib/connectionQuiet';
import { useVisible } from '../../lib/hooks';
import { IS_WEB } from '../../lib/platform';
import { rpc } from '../../lib/gateway';
import { selectSelectedBot, selectSelectedThread, ui, upsertThreads, useStore } from '../../lib/store';
import { ApprovalBar } from './ApprovalBar';
import { HeldBar } from './HeldBar';
import { LimitNotice, useLimitNotice } from './LimitNotice';
import { GoalBar } from './GoalBar';
import { ChatHeader } from './ChatHeader';
import { PageTop, PageHistoryNav, CHAT_FRAME } from '../../components/layout/PageHeader';
import { NOTICE_LINE } from './NoticeCard';
import { Composer } from './Composer';
import { useComputerAccessMissing, useRecheckOnFocus } from '../computer/PermissionRows';
import { turnOnNotifications, useNotificationsBlocked } from '../notifications/access';
import { PERMISSIONS_TITLE, settingAnchorId } from '../settings/nav';
import { EmptyThread } from './EmptyThread';
import { FirstBot } from './FirstBot';
import { useBotsInCloud } from '../bring/elsewhere';
import { StartProblem } from './StartProblem';
import { startProblem } from './startProblemState';
import { VoiceView } from '../voice/VoiceView';
import { VoiceDownloadNotice, useVoiceDownload } from '../voice/DownloadNotice';
import { Transcript } from './Transcript';
import { useSponsored } from './SponsoredCard';
import { useDockHeight } from './dockHeight';
import { SetupPill, SuggestionPills } from './Suggestions';
import { ThreadSearch } from './ThreadSearch';
import { QuoteSelection } from './QuoteSelection';
import { useDropZone } from './DropZone';
import { CloudStateNotice, useCloudNoticeKind } from '../cloud/CloudStateNotice';
import { PausedCloud, pausedTitle, usePausedCloud } from '../cloud/CloudPane';
import { BrainChatNotice, BrainOfferNotice, CreditsOutNotice, useBrainOnScreen, useBrainWireOffer, useCreditsOut, useFirstWords } from '../brain/BrainChatNotice';
import { CreditNotice, useCreditExhausted } from '../cloud/CreditNotice';
import { ClaudeSetupNotice, useClaudeSetup } from '../cloud/ClaudeSetupNotice';
import { useCloudLacks } from '../cloud/useCloudLacks';
import { usePassing } from '../bring/passing';
import { machineParams, tn, useT } from '../../lib/i18n';
import { Trans } from '../../lib/Trans';
import { ChatBackground } from './ChatBackground';
import { useChatBackgroundOn } from '../../lib/appearance';

const NONE: PermissionRequest[] = [];

/** Approvals waiting in another thread of the bot: a quiet line above the composer that opens that thread. */
function ElsewhereNotice({ requests }: { requests: PermissionRequest[] }) {
  const t = useT();
  const req = requests[0]!;
  const title = useStore((s) => threadTitle(s.threads.find((t) => t.id === req.threadId)));
  const more = new Set(requests.map((r) => r.threadId)).size - 1;
  return (
    <motion.div
      role="status"
      initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 4 }}
      transition={{ duration: 0.16, ease: 'easeOut' }}
      className={NOTICE_LINE}
    >
      <Icon icon={ShieldQuestion} size={14} className="shrink-0 text-warning" />
      <p className="min-w-0 flex-1 truncate text-fg-2">
        {more > 0
          ? <Trans k="chat.elsewhere.more" params={{ title: <span className="text-fg">{title}</span>, others: <span className="text-muted">{tn('chat.elsewhere.others', more)}</span> }} />
          : <Trans k="chat.elsewhere.one" params={{ title: <span className="text-fg">{title}</span> }} />}
      </p>
      <Button size="xs" variant="secondary" onClick={() => void openThread(req.threadId)}>{t('chat.media.open')}</Button>
    </motion.div>
  );
}

/** notices dismissed for this run of the app ("Not now"), not for good: they come back after a restart */
const dismissedNotices = new Set<'computer' | 'notifications'>();

/**
 * macOS: the bot uses the computer but Accessibility or Screen Recording isn't granted (onboarding's step was skipped,
 * or a new build lost the grant). The pill opens Settings › Permissions, where each one is named with its state.
 */
function ComputerAccessPill({ botName, onDismiss, index }: { botName: string; onDismiss: () => void; index?: number }) {
  const t = useT();
  useRecheckOnFocus();
  return (
    <SetupPill
      index={index}
      icon={MonitorSmartphone} label={t('chat.setup.computerAccess', { name: botName, machine: machineParams().machine })}
      onAction={() => ui.openSettings('permissions', settingAnchorId(PERMISSIONS_TITLE))} onDismiss={onDismiss}
    />
  );
}

/** The OS hides AppuBot's notifications: the user won't hear when a bot finishes, needs approval or asks something. */
function NotificationsPill({ onDismiss, index }: { onDismiss: () => void; index?: number }) {
  const t = useT();
  return <SetupPill index={index} icon={Bell} label={t('chat.setup.notifications')} onAction={() => void turnOnNotifications()} onDismiss={onDismiss} />;
}

/** the top of the card with no chat in it: back and forward, in a narrow window; else the window's row of tabs has them (TabRow.tsx) */
function EmptyTop({ title }: { title: string }) {
  const narrow = useStore((s) => s.narrow);
  return !narrow ? <h1 className="sr-only">{title}</h1> : <PageTop title={title} lead={<PageHistoryNav />} />;
}

/**
 * The chat card: header strip, the thread on screen (its bot at work on the first message while it has none), and the
 * composer with that thread's approvals docked on it. Turns go to the thread on screen; approvals from the bot's
 * other threads show as a notice that opens them.
 */
export function ThreadView() {
  const t = useT();
  const bot = useStore(selectSelectedBot);
  const overPicture = useChatBackgroundOn();
  // every chat's tab closed while bots or rooms remain: none is open, rather than the first bot's welcome
  const anyChat = useStore((s) => s.bots.length > 0 || s.groups.length > 0);
  const inCloud = useBotsInCloud(!anyChat);
  const thread = useStore(selectSelectedThread);
  const threads = useStore((s) => s.threads);
  const allPending = useStore((s) => s.pendingPermissions);
  // docked: the thread on screen's and a Telegram chat's (the same bot asking, answered here); others: a notice
  const [docked, elsewhere] = useMemo(() => {
    if (!bot) return [NONE, NONE];
    // a group thread's approvals show in the room (GroupView) and a workflow thread's on its board, unless it is the one on screen
    const mine = allPending.filter((p) => { const th = threads.find((t) => t.id === p.threadId); return p.botId === bot.id && (!th || ownThread(th) || th.id === thread?.id); }).sort((a, b) => a.createdAt - b.createdAt);
    const here = (p: PermissionRequest) => p.threadId === thread?.id || threads.find((t) => t.id === p.threadId)?.source === 'channel';
    // this chat's own first: a channel chat's request shows only once this one has none waiting
    const docked = mine.filter(here).sort((a, b) => Number(b.threadId === thread?.id) - Number(a.threadId === thread?.id));
    return [docked, mine.filter((p) => !here(p))];
  }, [allPending, bot, thread?.id, threads]);
  // the request docked now is another chat's (the same bot asking from a messaging app): named, and no keys answer it
  const dockedFrom = useStore((s) => {
    const req = docked[0];
    return req && req.threadId !== thread?.id ? threadTitle(s.threads.find((x) => x.id === req.threadId)) : undefined;
  });
  // a bot with other threads that have messages: its empty one is a fresh start
  const accessMissing = useComputerAccessMissing();
  const computerOn = useStore((s) => !!s.settings?.computer.enabled);
  const notificationsBlocked = useNotificationsBlocked();
  // voice mode for this bot's chat takes the column over (it shows the models' download itself); else a download runs
  // in the background
  const reduce = useReducedMotion();
  const voiceHere = useStore((s) => !!bot && s.voiceMode?.botId === bot.id);
  const voiceDownload = useVoiceDownload();
  // on the cloud computer: waking, payment on hold, plan ended (features/cloud)
  const cloudNotice = useCloudNoticeKind();
  const cloudPaused = usePausedCloud();
  const brainScreen = useBrainOnScreen();
  // the brain over its gateway: the prompt to choose a plan (its chats are an ordinary computer's)
  const wireOffer = useBrainWireOffer();
  const creditOut = useCreditExhausted(thread?.providerId);
  const creditsOut = useCreditsOut(thread?.providerId);
  // Claude Code still setting itself up on the cloud computer (its first start)
  const claudeSetup = !!useClaudeSetup(thread?.providerId ?? bot?.providerId);
  // the chat's model at its usage limit, or going on credits (LimitNotice.tsx); a dismissed one draws again without it
  const limitNotice = useLimitNotice(thread);
  const [, limitDismissed] = useReducer((n: number) => n + 1, 0);
  const [dismissed, setDismissed] = useState(() => new Set(dismissedNotices));
  const dismiss = (k: 'computer' | 'notifications') => { dismissedNotices.add(k); setDismissed(new Set(dismissedNotices)); };
  // the cloud computer has no system permissions to give, and its notices are this Mac's own business
  const lacks = useCloudLacks();
  const showAccess = !!bot?.computerUse && computerOn && accessMissing && !lacks.permissions && !dismissed.has('computer');
  // this Mac's own notifications, also with an AppuBot computer on screen (its bots' notices show here)
  const showNotifications = notificationsBlocked && !dismissed.has('notifications');
  const isEmpty = useStore((s) => {
    if (!thread) return true;
    const c = s.convo[thread.id];
    return !!c && c.loaded && c.ids.length === 0;
  });
  // nobody has written in it, known before its messages are read: the list has no last message of it
  const unwritten = useStore((s) => !!thread && !s.convo[thread.id]?.ids.length && (!!s.convo[thread.id]?.loaded || !thread.lastMessagePreview));
  // the chat's last message is a reply that has finished (or there is none yet)
  const lastSettled = useStore((s) => {
    if (!thread) return true;
    const c = s.convo[thread.id];
    const last = c?.ids.length ? c.byId[c.ids[c.ids.length - 1]!] : undefined;
    return !last || (last.role === 'agent' && last.status !== 'streaming');
  });
  // the reply the suggestions sit under: a new one gets a new random few
  const lastId = useStore((s) => {
    const c = thread ? s.convo[thread.id] : undefined;
    return c?.ids.length ? c.ids[c.ids.length - 1]! : '';
  });
  // what the bot offered as the next step with that reply: only while it is the chat's newest message
  const followUps = useStore((s) => {
    const c = thread ? s.convo[thread.id] : undefined;
    const last = c?.ids.length ? c.byId[c.ids[c.ids.length - 1]!] : undefined;
    return last?.role === 'agent' && last.status === 'complete' ? last.followUps : undefined;
  });

  // no model or mode pickers yet (a new bot or thread, or an agent no chat has used): start its agent so they arrive now
  const needsWarm = !!bot && (!thread || !thread.models.length || !thread.modes.length);
  const providers = useStore((s) => s.providers);
  useEffect(() => {
    // (a chat or bot shown before the computer has made it waits for its own id)
    if (needsWarm && bot && !bot.id.startsWith('local:') && !thread?.id.startsWith('local:')) rpc('threads.warm', { botId: bot.id, threadId: thread?.id }).catch(() => undefined);
  }, [needsWarm, bot?.id, bot?.providerId, thread?.id]);

  const send = useCallback(async (text: string, images: { mimeType: string; data: string }[], files?: File[]) => {
    if (!bot) { ui.openModal({ kind: 'new-bot' }); return false; }
    // files for a bot on a remote computer go over first, in the background (lib/outbox.ts)
    return sendMessage(bot.id, thread?.id ?? null, text, images, files?.length ? { blobs: files } : {});
  }, [bot, thread?.id]);
  // a selection's Explain, Improve, Shorten or typed ask: a message of its own, never the answer to a question waiting
  const ask = useCallback(async (text: string) => (bot ? sendMessage(bot.id, thread?.id ?? null, text, [], { asMessage: true }) : false), [bot, thread?.id]);

  // A thread never sits empty: one nobody has written in (made before bots opened their threads, or for a bot another
  // bot made) is opened when it comes on screen. `threads.start` returns the bot's current thread while nobody has
  // written in it and has the bot say the first thing there (core `ChatService.openThread`); a computer from before
  // returns it as it is. Once per thread a run, and only for the bot's current thread: on an older empty one it would
  // start another.
  const connected = useStore((s) => s.conn === 'connected' && s.hydrated);
  const lost = useHeldFor(!connected);
  // a tab opened behind another waits until it is looked at: a chat opened there would start a free week unseen
  const seen = useVisible() || !IS_WEB;
  const passing = usePassing((s) => s.on);
  const greets = useFirstWords(thread?.providerId || bot?.providerId) && !passing;
  /** the chats whose opening was answered: a greeting is on its way then only if the bot is at work */
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set());
  const opened = useRef(new Set<string>());
  /** the chat whose opening the computer refused (its key): the landing says so, with Try again */
  const [openFailed, setOpenFailed] = useState<string | null>(null);
  const [openTries, retryOpen] = useReducer((n: number) => n + 1, 0);
  const botId = bot?.id;
  const threadId = thread?.id;
  const idle = !thread || thread.status === 'idle';
  // the bot's own chat: its main thread, else (an older computer) the one it's on now
  const isCurrent = useStore((s) => { const main = bot?.mainThreadId; return !!botId && (!threadId || (main ? main === threadId : currentChat(s.threads, botId)?.id === threadId)); });
  useEffect(() => {
    if (!botId || !connected || !seen || !greets || !idle || !isCurrent || !(isEmpty || !threadId)) return;
    // a thread still on its way to the computer (New thread just pressed) is opened by that very call
    if (threadId?.startsWith('local:')) return;
    const key = threadId ?? `bot:${botId}`;
    if (opened.current.has(key)) return;
    opened.current.add(key);
    setOpenFailed((k) => (k === key ? null : k));
    // refused or cut off: asked again (when the connection is back, or with Try again); a refusal is said on the landing
    void rpc('threads.start', { botId, locale: getLocale() }).then((made) => {
      upsertThreads([made]);
      setAnswered((a) => new Set([...a, key, made.id]));
    }).catch((e: unknown) => {
      opened.current.delete(key);
      if (!connectionDropped(e)) setOpenFailed(key);
    });
  }, [botId, threadId, connected, seen, greets, idle, isCurrent, isEmpty, openTries]);
  const openProblem = openFailed && openFailed === (threadId ?? `bot:${botId}`) ? (
    <div role="alert" className="flex flex-col items-center gap-3 text-center">
      <span className="text-ui text-muted">{t('app.error.openThread')}</span>
      <Button size="sm" onClick={retryOpen}>{t('chat.failure.retry')}</Button>
    </div>
  ) : null;
  // files dragged over the chat go into this chat's draft (the same key as the composer's below)
  const dropZone = useDropZone(threadId ? `thread:${threadId}` : `bot:${botId ?? ''}`);
  const dock = useDockHeight();
  const said = useSpot('chat', threadId ?? `bot:${botId ?? ''}`);
  const sponsored = useSponsored(thread, bot);

  // no chat open on a cloud its plan has paused: that, not an empty page or a first bot to make
  if (!bot && cloudPaused) {
    return (
      <div className={CHAT_FRAME}>
        <EmptyTop title={t(pausedTitle(cloudPaused))} />
        <div className="page-panel flex min-h-0 flex-1 flex-col overflow-hidden"><PausedCloud /></div>
      </div>
    );
  }
  if (!bot && anyChat) {
    return (
      <div className={CHAT_FRAME}>
        <EmptyTop title={t('chat.tabs.none')} />
        <div className="page-panel flex min-h-0 flex-1 flex-col overflow-hidden">
          <EmptyState className="flex-1 pb-20" title={t('chat.tabs.none')} />
        </div>
      </div>
    );
  }
  if (!bot) {
    return (
      <div className={CHAT_FRAME}>
        <EmptyTop title={inCloud === undefined ? '' : t(inCloud ? 'chat.inCloud.title' : 'chat.firstBot.title')} />
        <div className="page-panel flex min-h-0 flex-1 flex-col overflow-hidden">
          {inCloud === undefined ? null : <FirstBot inCloud={inCloud} />}
        </div>
      </div>
    );
  }

  // an empty chat whose agent can't start says why and what fixes it, never the bot's avatar alone (StartProblem.tsx)
  const problem = startProblem(thread, bot, providers) ? <StartProblem thread={thread} bot={bot} /> : openProblem;
  // the bot writes the first message: at work from the chat's first moment until that lands, or until it won't come
  // (nothing started, it failed, no connection for a while)
  const opening = !!thread && unwritten && !problem && !lost && (thread.status === 'running'
    || (greets && idle && (thread.id.startsWith('local:') || (isCurrent && !answered.has(thread.id)))));
  // what the system still has to allow, as pills under the latest message: only under a reply that has finished
  // (never under the working row, a reply still streaming or your own message waiting for one), and only while
  // nothing else is being said
  const quiet = lastSettled && thread?.status !== 'running' && !docked.length && !elsewhere.length && !cloudNotice && !creditOut && !creditsOut && !claudeSetup && voiceDownload === null;
  // under a finished reply, after those: the bot's own follow-ups for it, then a random few things to try next, from
  // what this person hasn't done yet (chat-core suggestions.ts); never in one waiting on an answer. A chat whose bot
  // writes no first message has them where that message would be, unless nothing can be sent there now
  const room = 5 - (showAccess ? 1 : 0) - (showNotifications ? 1 : 0);
  const pillsFor = lastId || (isEmpty && !opening && wireOffer?.kind !== 'ended' ? thread?.id : undefined);
  const footer = quiet && thread && pillsFor && thread.status !== 'waiting' ? (
    <div className="flex flex-wrap gap-2">
      {showAccess ? <ComputerAccessPill botName={bot.name} onDismiss={() => dismiss('computer')} /> : null}
      {showNotifications ? <NotificationsPill index={showAccess ? 1 : 0} onDismiss={() => dismiss('notifications')} /> : null}
      <SuggestionPills bot={bot} threadId={thread.id} seed={pillsFor} room={room} followUps={followUps} from={5 - room} />
    </div>
  ) : null;

  // one draft per thread (per bot until its first message makes one)
  const draftKey = thread ? `thread:${thread.id}` : `bot:${bot.id}`;
  return (
    // `chat-wallpaper`: the Messages theme's lines behind the whole chat column (themes/messages.css)
    // `bot-accent`: the bot's colour is the chat's accent (index.css), and `--ab-bot` tints a code block's theme (components/rare/codeBlock.css)
    // ChatBackground: the picture behind the chat (Settings › Appearance › Chat background), on its panel under the bot's header
    // `chat-identity-frame`: no bar over the chat, only the bot floating at its top (ChatHeader, chatIdentity.css)
    <div {...said.here} className={cn(CHAT_FRAME, 'chat-float chat-identity-frame bot-accent')} style={botAccentVars(bot.color) as React.CSSProperties}>
    <ChatHeader bot={bot} thread={thread} />
    <div className={cn('page-panel chat-wallpaper relative isolate flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden', overPicture && 'chat-over-picture')}>
      <ChatBackground />
      {/* presenceAffectsLayout off: with it on, motion rebuilds this presence's context on every render of the chat
          card, so every animated element in every message on screen drew again with it (bench/renderer.mjs: ~1000
          renders of the copy and reaction buttons' motion in one streamed reply); nothing inside lays out by presence */}
      <AnimatePresence mode="wait" initial={false} presenceAffectsLayout={false}>
        {voiceHere ? (
          <motion.div
            key="voice"
            className="flex min-h-0 flex-1 flex-col"
            initial={{ opacity: 0, scale: reduce ? 1 : 0.97 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: reduce ? 1 : 0.97 }}
            transition={{ duration: reduce ? 0 : 0.2, ease: 'easeOut' }}
          >
            <VoiceView bot={bot} approvals={docked} />
          </motion.div>
        ) : (
          <motion.div
            key="chat"
            data-chat-column
            onDragEnter={dropZone.onDragEnter}
            className="relative flex min-h-0 flex-1 flex-col"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            transition={{ duration: reduce ? 0 : 0.15, ease: 'easeOut' }}
          >
            {isEmpty && problem ? <EmptyThread key={thread?.id ?? bot.id}>{problem}</EmptyThread> : !thread ? <div className="flex-1" /> : (
              <>
                <Transcript key={thread.id} threadId={thread.id} botName={bot.name} cwd={thread.cwd || bot.workspace} opening={opening} footer={footer} sponsored={quiet ? sponsored : null} />
                <ThreadSearch threadId={thread.id} />
                <QuoteSelection threadId={thread.id} onAsk={ask} />
              </>
            )}
            {/* the composer in the chat's column (the messages' edges), a 20px gutter at least, 16px under it; with the
                glass on (macOS) it floats over the chat's foot, the messages scrolling on under it (index.css) */}
            <div ref={dock} className="chat-dock relative shrink-0 px-5 pb-4">
              <div className="chat-column">
                <AnimatePresence initial={false}>
                  {elsewhere.length && !docked.length ? <ElsewhereNotice key="elsewhere" requests={elsewhere} /> : null}
                  {/* one at a time, below what's waiting for the user: approvals first
                      (what the system still has to allow is a row of pills under the latest message: `setupLine`) */}
                  {!docked.length && !elsewhere.length ? (
                    brainScreen ? <BrainChatNotice key="brain" chatId={thread?.id} />
                      : wireOffer ? <BrainOfferNotice key={`offer-${wireOffer.kind}`} offer={wireOffer} />
                      : cloudNotice ? <CloudStateNotice key={`cloud-${cloudNotice}`} />
                      : creditsOut ? <CreditsOutNotice key="credits" />
                      : creditOut ? <CreditNotice key="credit" providerId={thread?.providerId} />
                      : limitNotice ? <LimitNotice key={`limit-${limitNotice.key}`} state={limitNotice} onDismiss={limitDismissed} />
                      : claudeSetup ? <ClaudeSetupNotice key="claude-setup" providerId={thread?.providerId ?? bot?.providerId} />
                      : voiceDownload !== null ? <VoiceDownloadNotice key="voice-download" progress={voiceDownload} />
                        : null
                  ) : null}
                  {thread?.goal && !docked.length ? <GoalBar key="goal" thread={thread} /> : null}
                  {docked.length ? <ApprovalBar key="approval" requests={docked} botName={bot.name} from={dockedFrom} keys={dockedFrom === undefined} /> : null}
                  {thread?.held && !docked.length ? <HeldBar key={`held-${thread.held.messageId}`} thread={thread} held={thread.held} bot={bot} /> : null}
                </AnimatePresence>
                <SaidHere spot={said} look="bar" />
                <Composer key={draftKey} thread={thread} bot={bot} draftKey={draftKey} onSend={send} docked={docked.length > 0 || !!thread?.held} />
              </div>
            </div>
            {dropZone.panel}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
    </div>
  );
}
