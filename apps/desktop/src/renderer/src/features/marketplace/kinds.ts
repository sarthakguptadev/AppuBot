// What the Marketplace holds, for its tabs and All's sections: each kind's icon, name and colour.
import { BookOpen, Bot, LayoutGrid, Store, type IconComponent } from '../../components/ui/icons';
import type { MessageKey } from '@appubot/chat-core';
import type { MarketTab } from './marketplaceStore';

export type Kind = Exclude<MarketTab, 'all'>;

interface Look { icon: IconComponent; label: MessageKey; tone: string }

export const KINDS: Record<Kind, Look> = {
  apps: { icon: LayoutGrid, label: 'marketplace.apps', tone: 'text-[var(--page-blue)]' },
  bots: { icon: Bot, label: 'marketplace.bots', tone: 'text-[var(--page-orange)]' },
  skills: { icon: BookOpen, label: 'marketplace.skills', tone: 'text-[var(--page-success)]' },
};
export const TAB_LOOKS: Record<MarketTab, Look> = { all: { icon: Store, label: 'marketplace.all', tone: 'text-[var(--page-done)]' }, ...KINDS };
