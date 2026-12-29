/**
 * A bot's or chat's actions on a row whose computer isn't on screen (the sidebar under All): the same actions as when
 * that computer is picked. What its link takes now goes at once (this Mac through its own gateway, an awake computer
 * through its watch: `watchList.ts` `watchCall`); anything else puts that computer on screen first, as opening the row
 * does (a sleeping cloud computer wakes), then runs there as it would have.
 */
import type { Bot } from '@appubot/protocol';
import { setPinned } from '../../lib/actions';
import { localGateway } from '../../lib/gateway';
import { dismissToast, pushToast } from '../../lib/store';
import { t } from '../../lib/i18n';
import { openOnComputer, type ChatTarget } from './openOn';
import { screenComputerKey } from './cloudClient';
import { MAC } from './rosters';
import { watchCall } from './watchList';
import { pushNews } from '../../lib/done';

/** a switch that takes longer than this (a computer waking) says so while the action waits */
const SLOW_SWITCH_MS = 800;

/** Puts `key`'s computer on screen with `to` open, then runs `fn` there (nothing when the switch didn't happen). */
export async function actOn(key: string, to: ChatTarget, fn: () => unknown): Promise<void> {
  let waking: string | null = null;
  const slow = setTimeout(() => { waking = pushNews({ title: t('cloud.view.waking'), body: t('cloud.view.waking.line'), level: 'info' }); }, SLOW_SWITCH_MS);
  try {
    await openOnComputer(key, to);
  } finally {
    clearTimeout(slow);
    if (waking) dismissToast(waking);
  }
  if (screenComputerKey() === key) await fn();
}

/** A bot's pin on a computer not on screen. */
export function pinAway(key: string, bot: Pick<Bot, 'id' | 'name'>, pinned: boolean): void {
  const patch = { id: bot.id, patch: { pinned } };
  const sent = key === MAC ? localGateway().call('bots.update', patch) : watchCall(key, 'bots.update', patch);
  if (!sent) { void actOn(key, { botId: bot.id }, () => setPinned(bot, pinned)); return; }
  void sent.catch(() => pushToast({ title: pinned ? t('app.error.pin', { name: bot.name }) : t('app.error.unpin', { name: bot.name }), level: 'error' }));
}
