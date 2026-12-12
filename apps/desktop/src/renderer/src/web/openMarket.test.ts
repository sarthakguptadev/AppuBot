/** Add on a bot's or skill's page at appu.bot, in the web app: /app?bot=<slug>, or the Add the site saved before sign-in. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ opened: [] as unknown[], href: 'https://appu.bot/app/', store: new Map<string, string>() }));
vi.mock('../features/cloud/cloudClient', () => ({ whenPlaced: (fn: () => void) => fn() }));
vi.mock('../features/marketplace/marketplaceStore', () => ({ openMarketItem: (item: unknown) => { h.opened.push(item); } }));
vi.mock('../lib/store', () => ({ ui: {} }));

const at = (href: string) => {
  h.href = href;
  const u = new URL(href);
  vi.stubGlobal('location', { href, search: u.search, pathname: u.pathname, hash: u.hash });
};
vi.stubGlobal('history', { state: null, replaceState: (_s: unknown, _t: string, url: string) => at(new URL(url, 'https://appu.bot').href) });
vi.stubGlobal('localStorage', { getItem: (k: string) => h.store.get(k) ?? null, setItem: (k: string, v: string) => h.store.set(k, v), removeItem: (k: string) => h.store.delete(k) });

const { openMarketFromAddress } = await import('./openApp');
const { PENDING_ADD_KEY } = await import('@appubot/protocol');

beforeEach(() => { h.opened.length = 0; h.store.clear(); });

describe('a Marketplace item the web app is asked for', () => {
  it('opens the one in the address, then leaves the address plain', () => {
    at('https://appu.bot/app/?bot=news-brief');
    openMarketFromAddress();
    expect(h.opened).toEqual([{ kind: 'bot', slug: 'news-brief' }]);
    expect(h.href).toBe('https://appu.bot/app/');
  });

  it('opens the one the site saved before sign-in, once', () => {
    at('https://appu.bot/app/');
    h.store.set(PENDING_ADD_KEY, JSON.stringify({ kind: 'skill', slug: 'pdf', at: Date.now() - 60_000 }));
    openMarketFromAddress();
    openMarketFromAddress();
    expect(h.opened).toEqual([{ kind: 'skill', slug: 'pdf' }]);
  });

  it('opens nothing for a bad slug or a stale save', () => {
    at('https://appu.bot/app/?skill=../x');
    h.store.set(PENDING_ADD_KEY, JSON.stringify({ kind: 'skill', slug: 'pdf', at: Date.now() - 24 * 3600_000 }));
    openMarketFromAddress();
    expect(h.opened).toEqual([]);
    expect(h.href).toBe('https://appu.bot/app/');
  });
});
