/**
 * A bot that is gone (deleted here or elsewhere, moved to another computer): what is on screen moves on (`leaveBot`),
 * and nothing of it stays in the window (its chats and the drafts in them, messages still waiting to go, its
 * skills, routines and files).
 */
import type { Bot } from '@appubot/protocol';
import { byPlace } from '@appubot/chat-core';
import { drafts } from '../features/chat/attachments';
import { discardSend, useOutbox } from './outbox';
import { dropThreads, getState, setState, ui } from './store';
import { botTab, closeChatTab, tabShowing, tabsNow } from '../components/layout/chatTabState';

/** The bot shown in place of `id`: the next one down the sidebar (pinned first, then the list, each in its order), else the one above it. */
export function nextBotAfter(bots: readonly Bot[], id: string): Bot | undefined {
  const order = [...bots.filter((b) => b.pinned).sort(byPlace), ...bots.filter((b) => !b.pinned).sort(byPlace)];
  const at = order.findIndex((b) => b.id === id);
  if (at < 0) return order[0];
  return order[at + 1] ?? order[at - 1];
}

/**
 * When `id` is the bot on screen: with its chat shown among other tabs, its tab closes and the tab beside it shows;
 * otherwise (its tab the only one, or behind a room or a page) the next bot down the sidebar takes its place.
 */
export function leaveBot(id: string): void {
  const s = getState();
  if (s.selectedBotId !== id) return;
  const tab = tabShowing(botTab(id));
  if (s.selectedGroupId === null && !s.mainPage && tab && tabsNow(s).ids.some((x) => x !== tab)) { closeChatTab(tab); if (s.narrow) ui.showList(); return; }
  const next = nextBotAfter(s.bots, id);
  if (next) ui.selectBot(next.id);
  else setState({ selectedBotId: null, selectedThreadId: null, rightOpen: false });
  // a narrow window goes back to the list, never on into another bot's chat
  if (s.narrow) ui.showList();
}

/** Forgets everything the window holds of a bot that is gone. */
export function forgetBot(id: string): void {
  leaveBot(id);
  const threads = getState().threads.filter((t) => t.botId === id).map((t) => t.id);
  for (const q of Object.values(useOutbox.getState().sends)) if (q.botId === id) discardSend(q.localId);
  drafts.delete(`bot:${id}`);
  for (const t of threads) drafts.delete(`thread:${t}`);
  dropThreads(threads);
  setState((s) => {
    const threadPick = { ...s.threadPick };
    delete threadPick[id];
    return {
      bots: s.bots.filter((b) => b.id !== id), threadPick,
      skills: s.skills.filter((k) => k.botId !== id),
      routines: s.routines.filter((r) => r.botId !== id),
      ...(s.filesBot === id ? { files: [], filesBot: null } : {}),
    };
  });
  ui.syncSelection();
}
