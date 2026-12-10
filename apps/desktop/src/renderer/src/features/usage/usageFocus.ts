/**
 * The Usage page (a rail page, UsagePage.tsx) and the agent it opens on: a ring in the rail opens it on its agent, whose
 * card the page scrolls to and marks for a moment. `at` tells a second click on the same ring from the first.
 */
import { create } from 'zustand';
import { ui } from '../../lib/store';

export const useUsageFocus = create<{ providerId: string | null; at: number }>()(() => ({ providerId: null, at: 0 }));

/** Open the Usage page, on one agent's card when given. */
export function openUsage(providerId?: string): void {
  useUsageFocus.setState({ providerId: providerId ?? null, at: Date.now() });
  ui.openPage('usage');
}

/** an agent's card on the page, as an element id */
export const usageCardId = (providerId: string): string => `usage-agent-${providerId.replace(/[^\w-]/g, '_')}`;
