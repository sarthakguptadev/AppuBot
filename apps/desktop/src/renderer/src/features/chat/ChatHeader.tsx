// The bot chat's header: the top bar every page has (PageTop), on the window's colour over the chat's rounded panel.
// Back and forward lead it, then the chats open as tabs (ChatTabs: the bot on screen in the tab joined to the chat),
// then at the end a side thread's way back to its chat, the bot's live browser, and the side panel's button, which
// opens and closes the bot's panel (its threads first, then its settings; ⌥⌘B, Settings › Keyboard). The group room's
// header is the same bar (GroupView).
import { useEffect } from 'react';
import type { Bot, Thread } from '@appubot/protocol';
import { threadTitle } from '@appubot/chat-core';
import { Icon, Tooltip } from '../../components/ui';
import { PageHistoryNav, PageTop } from '../../components/layout/PageHeader';
import { ChatTabs } from '../../components/layout/ChatTabs';
import { botTab } from '../../components/layout/chatTabsModel';
import { ChevronLeft, GlobeSimple, SidebarRight } from '../../components/ui/icons';
import { openThread } from '../../lib/actions';
import { getState, setState, ui, useStore } from '../../lib/store';
import { commandLabel } from '../../lib/keys';
import { playBotAct } from '../../lib/botActs';
import { useT } from '../../lib/i18n';

/** The side panel's button and its keys: the bot on screen's panel opens on its threads, or closes. */
export function toggleBotPanel(): void {
  if (getState().rightOpen) setState({ rightOpen: false });
  else ui.openRight('threads');
}

export function ChatHeader({ bot, thread }: { bot: Bot; thread: Thread | undefined }) {
  const t = useT();
  const panelOpen = useStore((s) => s.rightOpen);
  // its chat opens: the bot waves
  const threadId = thread?.id;
  useEffect(() => { if (threadId) playBotAct(bot.id, 'wave'); }, [threadId]);
  // the bot's own browser is running: one press opens its live view (the side panel's Browser tab)
  const browsing = useStore((s) => !!s.computer?.browsers?.some((b) => b.botId === bot.id) && !(s.rightOpen && s.rightTab === 'browser'));
  const panelLabel = panelOpen ? t('chat.header.hideDetails') : t('chat.header.botDetails');
  const actions = (
    <>
      {thread?.task ? <ParentLink thread={thread} /> : null}
      {browsing ? (
        <Tooltip label={t('nav.panel.browser')} side="bottom">
          <button type="button" aria-label={t('nav.panel.browser')} className="page-top-icon relative" onClick={() => ui.openRight('browser')}>
            <Icon icon={GlobeSimple} size={17} />
            <span aria-hidden className="absolute end-1 top-1 size-1.5 rounded-full bg-accent" />
          </button>
        </Tooltip>
      ) : null}
      <Tooltip label={panelLabel} keys={commandLabel('panel')} side="bottom">
        <button type="button" aria-label={panelLabel} aria-expanded={panelOpen} data-panel-toggle="" onClick={toggleBotPanel} className="page-top-icon">
          <Icon icon={SidebarRight} size={17} className="rtl:-scale-x-100" />
        </button>
      </Tooltip>
    </>
  );

  return <PageTop title={bot.name} lead={<PageHistoryNav />} actions={actions} tabs={<ChatTabs here={botTab(bot.id)} bot={bot} thread={thread} />} />;
}

/** A side thread's way back to the chat it came from, at the bar's end: the chat's name after a back chevron. */
export function ParentLink({ thread }: { thread: Thread }) {
  const t = useT();
  const parentId = thread.task?.parentId;
  const parent = useStore((s) => (parentId ? s.threads.find((x) => x.id === parentId) : undefined));
  if (!parentId) return null;
  const title = parent ? threadTitle(parent) : t('common.back');
  return (
    <button type="button" data-parent-link onClick={() => void openThread(parentId)} title={title} className="page-top-btn min-w-0">
      <Icon icon={ChevronLeft} size={15} className="shrink-0 text-muted" data-rtl-mirror />
      <span className="max-w-[14rem] truncate">{title}</span>
    </button>
  );
}
