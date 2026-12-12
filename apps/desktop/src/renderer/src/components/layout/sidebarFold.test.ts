/** The sidebar folded to its strip of avatars: kept in this window across restarts. */
import { afterEach, describe, expect, it, vi } from 'vitest';

const stored = new Map<string, string>();
const storage = { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v) };

describe('the folded sidebar', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); stored.clear(); });

  it('starts open, folds and opens again, and is remembered', async () => {
    vi.stubGlobal('localStorage', storage);
    const first = await import('./sidebarFold');
    expect(first.useSidebarFold.getState().folded).toBe(false);
    first.toggleSidebar();
    expect(first.useSidebarFold.getState().folded).toBe(true);
    expect(stored.get('appubot.sidebarFolded')).toBe('1');
    vi.resetModules();
    const again = await import('./sidebarFold');
    expect(again.useSidebarFold.getState().folded).toBe(true);
    again.setSidebarFolded(false);
    expect(stored.get('appubot.sidebarFolded')).toBe('0');
  });

  it('works where nothing can be stored', async () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('off'); }, setItem: () => { throw new Error('off'); } });
    const { toggleSidebar, useSidebarFold } = await import('./sidebarFold');
    expect(useSidebarFold.getState().folded).toBe(false);
    toggleSidebar();
    expect(useSidebarFold.getState().folded).toBe(true);
  });
});
