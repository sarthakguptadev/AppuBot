/** The pages pinned in the left bar (railPages.ts): all of them until one is unpinned, and the choice is kept. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const kept = new Map<string, string>();
vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });

describe('the left bar\'s pins', () => {
  /** the module as a new start of the app reads it */
  const start = async () => { vi.resetModules(); return import('./railPages'); };
  const pages = (m: Awaited<ReturnType<typeof start>>) => m.railShown(m.useRailPins.getState().pins).map((x) => x.page);
  beforeEach(() => kept.clear());

  it('are every page, in order, with nothing chosen', async () => {
    expect(pages(await start())).toEqual(['dashboard', 'library', 'planning', 'workflows', 'marketplace']);
  });

  it('keep a page unpinned, and pinned again, after a restart', async () => {
    (await start()).setRailPin('planning', false);
    const next = await start();
    expect(pages(next)).toEqual(['dashboard', 'library', 'workflows', 'marketplace']);
    next.setRailPin('planning', true);
    expect(pages(await start())).toContain('planning');
  });

  it('keep what was unpinned before every page was pinned from the start', async () => {
    kept.set('appubot.railPins', '{"dashboard":false,"library":true}');
    expect(pages(await start())).toEqual(['library', 'planning', 'workflows', 'marketplace']);
  });
});
