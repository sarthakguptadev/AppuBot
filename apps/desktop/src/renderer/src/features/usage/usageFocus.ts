/**
 * The Usage page (a rail page, UsagePage.tsx) and the bot it opens on: a bot's panel opens it filtered to that bot; a
 * ring in the rail opens it on all bots. `at` tells a second open from the first.
 */
import { create } from 'zustand';
import { ui } from '../../lib/store';

export const useUsageFocus = create<{ botId: string | null; at: number }>()(() => ({ botId: null, at: 0 }));

/** Open the Usage page, filtered to one bot when given. */
export function openUsage(botId?: string): void {
  useUsageFocus.setState({ botId: botId ?? null, at: Date.now() });
  ui.openPage('usage');
}
