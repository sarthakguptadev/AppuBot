/**
 * Opening a chat that may be on another computer than the one on screen: a clicked notification, or a notice in the
 * window raised for a computer that has since left the screen. The window switches to that computer first (the one
 * switch every picker makes, cloudClient `switchComputer`), then opens the chat: at once when the computer's saved
 * copy lists it, else once the computer has said what it has (a sleeping cloud computer wakes first).
 */
import { CLOUD_READY_TIMEOUT_MS } from '@appubot/client';
import { savedCloudComputer } from '@appubot/chat-core';
import { gateway } from '../../lib/gateway';
import { openBot, openThread } from '../../lib/actions';
import { getState, ui } from '../../lib/store';
import { openGroupChat } from '../groups/groups';
import { screenComputerKey, switchComputer, useCloudLink } from './cloudClient';

/** a bot's chat (`threadId`), a bot with no chat yet (`botId`), or a group's room and the chat in it */
export interface ChatTarget { threadId?: string; botId?: string; groupId?: string; groupChatId?: string }

/** how long a chat waits for its computer to answer after the switch (a cloud computer may be waking) */
const HELLO_WAIT_MS = CLOUD_READY_TIMEOUT_MS + 10_000;

/** The next hello of the computer on screen (after the store took it in); false when none came in time. */
function nextHello(timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const done = (ok: boolean): void => { clearTimeout(timer); off(); setTimeout(() => resolve(ok), 0); };
    const off = gateway().onAny((event) => { if ((event as string) === 'hello') done(true); });
    const timer = setTimeout(() => done(false), timeoutMs);
  });
}

/**
 * Puts the computer `key` names on screen (`local`, `cloud`, `cloud:<team>`; anything else: the one on screen
 * stays) and opens `to` there. A computer that can't be opened (its plan ended, it is still being set up, another
 * switch is under way) says so itself, and nothing opens.
 */
export async function openOnComputer(key: string, to: ChatTarget, opts: { helloWaitMs?: number } = {}): Promise<void> {
  const cloud = savedCloudComputer(key);
  const wanted = cloud ? key : key === 'local' ? 'local' : screenComputerKey();
  let switched = false;
  if (screenComputerKey() !== wanted) {
    await switchComputer(cloud ? 'cloud' : 'local', cloud?.team);
    if (screenComputerKey() !== wanted) return;
    switched = true;
  }
  if (!to.threadId && !to.groupId && !to.botId) return;
  const listed = (): boolean => (to.groupId ? getState().groups.some((g) => g.id === to.groupId)
    : to.threadId ? getState().threads.some((t) => t.id === to.threadId) : getState().bots.some((b) => b.id === to.botId));
  // just switched and its copy doesn't list the chat: the computer's own list first (this Mac reconnects for one on
  // every switch back; a cloud computer's has landed once it is `ready`)
  if (switched && !listed() && !(cloud && useCloudLink.getState().ready)) {
    if (!(await nextHello(opts.helloWaitMs ?? HELLO_WAIT_MS)) || screenComputerKey() !== wanted) return;
  }
  if (to.groupId) {
    ui.selectGroup(to.groupId);
    if (to.groupChatId) await openGroupChat(to.groupId, to.groupChatId);
  } else if (to.threadId) await openThread(to.threadId);
  else if (to.botId) openBot(to.botId);
}
