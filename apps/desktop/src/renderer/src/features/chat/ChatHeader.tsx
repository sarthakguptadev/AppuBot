// The bot chat's header: no bar, only the bot itself floating at the top centre of the chat, its live face in a round
// disc with its name in a pill under it, both solid; on the web the bot itself, larger, stands on the pill with no disc
// (chatIdentity.css). Pressing it opens or closes the bot's side panel (⌥⌘B, Settings › Keyboard). The bot's live browser sits at the end. The strip it sits in drags the window. A right click on the bot opens its menu (Bot
// settings, Rename, Pin, Find in chat, Copy bot ID), and a dot on it marks a reply unread in another thread.
import { useEffect, type MouseEvent } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import type { Bot, Thread } from '@appubot/protocol';
import { BotAvatar, Icon, Tooltip, claimContextMenu, openContextMenu } from '../../components/ui';
import { useWorkKind, useWorkMood } from '../../lib/workMood';
import './chatIdentity.css';
import { ChevronRight, GlobeSimple } from '../../components/ui/icons';
import { setPinned } from '../../lib/actions';
import { getState, ui, useStore } from '../../lib/store';
import { closeRightPanel } from '../../components/layout/closeRightPanel';
import { ChatBack } from '../../components/layout/ChatBack';
import { commandLabel } from '../../lib/keys';
import { playBotAct } from '../../lib/botActs';
import { useT } from '../../lib/i18n';
import { IS_WEB } from '../../lib/platform';
import { headerMenuItems } from './chatMenus';
import { openFind } from './ThreadSearch';

/** The side panel's button and its keys: the bot on screen's panel opens, or closes. */
export function toggleBotPanel(): void {
  if (getState().rightOpen) closeRightPanel();
  else ui.openRight('overview');
}

export function ChatHeader({ bot, thread }: { bot: Bot; thread: Thread | undefined }) {
  const t = useT();
  // on the web chatIdentity.css has the press
  const still = useReducedMotion() || IS_WEB;
  const panelOpen = useStore((s) => s.rightOpen);
  const work = useWorkMood(bot.id);
  const kind = useWorkKind(bot.id);
  const needsYou = useStore((s) => !!thread && (thread.status === 'waiting' || s.pendingPermissions.some((p) => p.threadId === thread.id)));
  // a bot with a main thread: its threads carry their own marks in the lists, so none dots its name
  const othersUnread = useStore((s) => !bot.mainThreadId && s.threads.some((x) => x.botId === bot.id && x.id !== thread?.id && !!s.unread[x.id]));
  // its chat opens: the bot waves
  const threadId = thread?.id;
  useEffect(() => { if (threadId) playBotAct(bot.id, 'wave'); }, [threadId]);
  // the bot's own browser is running: one press opens its live view (the side panel's Browser tab)
  const browsing = useStore((s) => !!s.computer?.browsers?.some((b) => b.botId === bot.id) && !(s.rightOpen && s.rightTab === 'browser'));
  const open = () => { playBotAct(bot.id, 'wave'); toggleBotPanel(); };
  const menu = (e: MouseEvent) => {
    claimContextMenu(e);
    openContextMenu(headerMenuItems({
      pinned: !!bot.pinned,
      on: {
        settings: () => ui.openRight('bot'),
        rename: () => ui.openModal({ kind: 'rename-bot', botId: bot.id }),
        pin: () => void setPinned(bot, !bot.pinned),
        find: openFind,
        copyId: () => void navigator.clipboard.writeText(bot.id),
      },
    }), { x: e.clientX, y: e.clientY }, bot.name);
  };
  const dot = othersUnread ? <span role="img" aria-label={t('chat.header.unreadElsewhere')} className="chat-identity-dot ab-dot rounded-full bg-unread" /> : null;
  return (
    <header className="app-header chat-identity drag">
      <h1 className="sr-only">{bot.name}</h1>
      <div className="chat-identity-side no-drag"><ChatBack /></div>
      <Tooltip label={t('chat.header.botDetails')} keys={commandLabel('panel')} side="bottom">
        <motion.button
          type="button"
          aria-label={t('chat.header.botDetails')}
          aria-expanded={panelOpen}
          data-panel-toggle={panelOpen ? undefined : ''}
          onClick={open}
          onContextMenu={menu}
          className="chat-identity-btn chat-identity-bot no-drag"
          whileHover={still ? undefined : { scale: 1.05 }}
          whileTap={still ? undefined : { scale: 0.9 }}
          transition={{ type: 'spring', stiffness: 520, damping: 24 }}
        >
          <span className="chat-identity-orb">
            <BotAvatar bot={bot} size={IS_WEB ? 52 : 34} mood={needsYou ? 'needs-you' : work ?? 'rest'} work={kind}>{IS_WEB ? dot : null}</BotAvatar>
            {IS_WEB ? null : dot}
          </span>
          <span className="chat-identity-name"><span className="chat-identity-label">{bot.name}</span><Icon icon={ChevronRight} size={10} className="chat-identity-chev" aria-hidden /></span>
        </motion.button>
      </Tooltip>
      <div className="chat-identity-side end no-drag">
        {browsing ? (
          <Tooltip label={t('nav.panel.browser')} side="bottom">
            <button type="button" aria-label={t('nav.panel.browser')} className="chat-identity-mini relative" onClick={() => ui.openRight('browser')}>
              <Icon icon={GlobeSimple} size={16} />
              <span aria-hidden className="absolute end-1 top-1 size-1.5 rounded-full bg-accent" />
            </button>
          </Tooltip>
        ) : null}
      </div>
    </header>
  );
}
