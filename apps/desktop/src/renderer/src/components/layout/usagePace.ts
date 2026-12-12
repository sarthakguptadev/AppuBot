/** Pace lines on an account's limit bars and ring: off by default, kept on this device per account. */
import { create } from 'zustand';

const KEY = 'appubot:usagePace';

function load(): Record<string, true> {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}

export const useUsagePace = create<{ on: Record<string, true> }>()(() => ({ on: load() }));

export function togglePace(accountId: string): void {
  const on = { ...useUsagePace.getState().on };
  if (on[accountId]) delete on[accountId]; else on[accountId] = true;
  useUsagePace.setState({ on });
  try { localStorage.setItem(KEY, JSON.stringify(on)); } catch { /* private mode: for this session only */ }
}
