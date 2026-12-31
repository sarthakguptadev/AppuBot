/**
 * The sidebar's computer filter: every computer's bots in one list (All, the default), or one computer's. Kept while
 * the app runs, never saved: the next launch shows All again.
 *
 * Picking a computer also puts it on screen (the one switch, cloudClient `switchComputer`), so its chats, Connect apps,
 * the + and the right panel are that computer's, as the rail's computers were. A computer put on screen some other
 * way while one is picked (a notification, a deep link, a bot moved) shows All again, so what opened is in the list.
 */
import { create } from 'zustand';
import type { CloudAccountView } from '@appubot/protocol';
import { onBrain, planPaused } from '@appubot/chat-core';
import { t } from '../../lib/i18n';
import { ui } from '../../lib/store';
import { cloudPhase, phaseWords, viewOfSlot } from './cloudView';
import { screenComputerKey, useCloudLink } from './cloudClient';
import { pickComputer, type ComputerEntry } from './computers';
import { openOnComputer } from './openOn';

export const useComputerFilter = create<{ key: string | null }>()(() => ({ key: null }));

/** Shows only `c`'s bots and puts it on screen; `c` again, or null, shows All. */
export function filterTo(c: ComputerEntry | null): void {
  const was = useComputerFilter.getState().key;
  if (!c || c.key === was) { useComputerFilter.setState({ key: null }); return; }
  if (c.pending) return;
  useComputerFilter.setState({ key: c.key });
  if (c.current) return;
  // a server that didn't answer stays off screen (serverCheck.ts): the list goes back to what it showed
  void pickComputer(c).then(() => {
    if (c.server && screenComputerKey() !== c.key && useComputerFilter.getState().key === c.key) useComputerFilter.setState({ key: was });
  });
}

/** Shows only \`c\`'s bots and puts it on screen (picked again, it stays); null shows All. */
export function pickFilter(c: ComputerEntry | null): void {
  if (!c) { useComputerFilter.setState({ key: null }); return; }
  if (c.key !== useComputerFilter.getState().key) filterTo(c);
}

/**
 * Why a computer can't answer now (its rows are dimmed, its tooltip and the filter's menu say this): a cloud computer
 * asleep, stopped or held (its phase's word, as Settings says it), a server offline or paused. Null: it can.
 */
export function outOfReach(c: ComputerEntry, view: CloudAccountView | null | undefined): string | null {
  if (c.kind === 'local' || c.pending) return null;
  if (c.server) return c.server === 'offline' ? t('shared.server.offline') : c.server === 'paused' ? t('shared.server.paused') : null;
  // its bots run in the cloud itself: nothing to wake, unless its plan paused them
  if (onBrain(view, c.team) && (c.team || !planPaused(view))) return null;
  const v = c.team ? viewOfSlot(view ?? null, c.team) : view;
  const phase = cloudPhase(v);
  if (phase === 'running' || phase === 'waking' || phase === 'past-due' || phase === 'ending' || phase === 'unknown') return null;
  return phaseWords(phase, v).label;
}

/** A cloud computer asleep now (its rows look as they did last; only its chip says so): opening or sending wakes it. */
export function asleepNow(c: ComputerEntry, view: CloudAccountView | null | undefined): boolean {
  if (c.kind === 'local' || c.pending || c.server || onBrain(view, c.team)) return false;
  return cloudPhase(c.team ? viewOfSlot(view ?? null, c.team) : view) === 'asleep';
}

/** `outOfReach` as a row shows it: an asleep cloud computer's bots aren't dimmed (a click wakes it, as picking it does). */
export function rowOutOfReach(c: ComputerEntry, view: CloudAccountView | null | undefined): string | null {
  return asleepNow(c, view) ? null : outOfReach(c, view);
}

/** The filter as the sidebar draws it: a computer it still lists, among two or more; else All (null). */
export function shownFilter(key: string | null, computers: readonly Pick<ComputerEntry, 'key'>[]): string | null {
  return key && computers.length > 1 && computers.some((c) => c.key === key) ? key : null;
}

/** New bot on `c`: put on screen first when it isn't (a sleeping cloud computer wakes), then the New bot dialog. */
export async function newBotOn(c: Pick<ComputerEntry, 'key' | 'current'>): Promise<void> {
  if (!c.current) {
    await openOnComputer(c.key, {});
    if (screenComputerKey() !== c.key) return;
  }
  ui.openModal({ kind: 'new-bot' });
}

let lastScreen = screenComputerKey();
useCloudLink.subscribe(() => {
  const now = screenComputerKey();
  if (now === lastScreen) return;
  lastScreen = now;
  const key = useComputerFilter.getState().key;
  if (key && key !== now) useComputerFilter.setState({ key: null });
});
