/**
 * The rail's tabs: what the sidebar beside it shows. One for now, Bots (every computer's bots in one list); a new
 * tab is one more entry here and its view in the sidebar. The tab picked is kept while the app runs.
 */
import { create } from 'zustand';
import type { MessageKey } from '@appubot/chat-core';
import { BotTab, type LucideIcon } from '../ui/icons';

export type RailTab = 'bots';

export interface RailTabItem {
  id: RailTab;
  icon: LucideIcon;
  /** its name, in the tooltip (the rail has no words) */
  label: MessageKey;
}

export const RAIL_TABS: readonly RailTabItem[] = [
  { id: 'bots', icon: BotTab, label: 'sidebar.bots' },
];

export const useRailTab = create<{ tab: RailTab }>()(() => ({ tab: 'bots' }));

export function pickRailTab(tab: RailTab): void {
  useRailTab.setState({ tab });
}
