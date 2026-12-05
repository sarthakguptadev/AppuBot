/**
 * Whether a bot's approval request is on screen (an `ApprovalBar`, in a chat, a group or voice mode): what opens by
 * itself (the update dialog) waits until it's answered instead of covering it.
 */
import { useEffect } from 'react';
import { create } from 'zustand';

const useShown = create<{ count: number }>()(() => ({ count: 0 }));

/** Counts the calling approval bar as on screen while it is mounted. */
export function useApprovalOnScreen(): void {
  useEffect(() => {
    useShown.setState((s) => ({ count: s.count + 1 }));
    return () => useShown.setState((s) => ({ count: Math.max(0, s.count - 1) }));
  }, []);
}

export function useApprovalsOnScreen(): boolean {
  return useShown((s) => s.count > 0);
}
