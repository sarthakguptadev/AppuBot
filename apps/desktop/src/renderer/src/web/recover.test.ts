// @vitest-environment happy-dom
/** The web app's page when its files don't load (recover-v2.js), and an open tab with a part that doesn't (missingPart.ts). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCALES } from '@appubot/chat-core';

const toasts = vi.hoisted(() => [] as { id?: string; sticky?: boolean; title: string; actions?: { onClick: () => void }[] }[]);
vi.mock('../lib/store', () => ({ pushToast: (t: (typeof toasts)[number]) => { toasts.push(t); return ''; } }));
vi.mock('../lib/i18n', () => ({ t: (k: string) => k }));
const { watchMissingParts } = await import('./missingPart');

const SCRIPT = readFileSync(join(import.meta.dirname, 'recover-v2.js'), 'utf8');
const ORIGIN = 'https://appu.bot';
const store = new Map<string, string>();
const storage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, v); },
  removeItem: (k: string) => { store.delete(k); },
};
const reload = vi.fn();
const MAIN = `${ORIGIN}/app/web/assets/web-abc.js`;
const PART = `${ORIGIN}/app/web/assets/part-abc.js`;
/** the files that are missing, the ones the browser remembers as missing, and the main script of the page as it is now */
const gone = new Set<string>();
const kept = new Set<string>();
let main = MAIN;
const fetched = vi.fn(async (url: string, init: RequestInit) => {
  if (url === `${ORIGIN}/app`) return new Response(`<script type="module" src="${main}"></script>`);
  if (init.cache === 'reload' && !gone.has(url)) kept.delete(url);
  return new Response('', { status: gone.has(url) || kept.has(url) ? 404 : 200 });
});
let online = true;
let languages = ['en-US'];
let session: typeof storage = storage;
let listening: [string, EventListener, boolean | undefined][] = [];

/** the page loaded afresh: an empty root and the script run in it */
function load(): void {
  leave();
  document.head.innerHTML = `<script type="module" src="${MAIN}"></script><link rel="modulepreload" href="${PART}">`;
  document.body.innerHTML = '<div id="root"></div>';
  const page = {
    addEventListener: (type: string, fn: EventListener, capture?: boolean) => { listening.push([type, fn, capture]); window.addEventListener(type, fn, capture); },
  };
  new Function('window', 'location', 'navigator', 'sessionStorage', 'localStorage', 'fetch', SCRIPT)(page, { origin: ORIGIN, href: `${ORIGIN}/app`, reload }, { get onLine() { return online; }, languages, language: languages[0] }, session, storage, fetched);
}
function leave(): void {
  for (const [type, fn, capture] of listening) window.removeEventListener(type, fn, capture);
  listening = [];
  vi.clearAllTimers();
}
function scriptFails(src = `${ORIGIN}/app/web/assets/web-abc.js`): void {
  const el = document.createElement('script');
  Object.defineProperty(el, 'src', { value: src });
  document.head.appendChild(el);
  el.dispatchEvent(new Event('error'));
  el.remove();
}
const partFails = () => window.dispatchEvent(new Event('vite:preloadError', { cancelable: true }));
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const drawn = () => { document.getElementById('root')!.innerHTML = '<main></main>'; };
const said = () => document.getElementById('recover');

beforeEach(() => { vi.useFakeTimers(); store.clear(); toasts.length = 0; reload.mockClear(); online = true; languages = ['en-US']; session = storage; gone.clear(); kept.clear(); main = MAIN; fetched.mockClear(); });
afterEach(() => { leave(); vi.useRealTimers(); });

describe('a page left blank', () => {
  it('waits two seconds, then reloads once, however many of its files fail', async () => {
    load();
    scriptFails();
    partFails();
    await wait(1999);
    expect(fetched).not.toHaveBeenCalled();
    await wait(1);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(said()).toBeNull();
  });

  it('asks for a missing file until it is there, and only then reloads', async () => {
    gone.add(PART);
    load();
    partFails();
    await wait(60_000);
    expect(reload).not.toHaveBeenCalled();
    expect([said(), document.getElementById('recovering')]).toEqual([null, expect.anything()]);
    // the ones that are there aren't asked for again
    expect(fetched.mock.calls.filter(([url]) => url === MAIN)).toHaveLength(1);
    gone.clear();
    await wait(5000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('gets past a file the browser remembers as missing', async () => {
    kept.add(PART);
    load();
    partFails();
    await wait(2000);
    expect([kept.size, reload.mock.calls.length]).toEqual([0, 1]);
  });

  it('goes to the new version’s page when the missing file was the old one’s', async () => {
    gone.add(MAIN);
    load();
    scriptFails();
    await wait(10_000);
    expect(reload).not.toHaveBeenCalled();
    main = `${ORIGIN}/app/web/assets/web-new.js`;
    await wait(5000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('says so after three minutes, and Reload asks for the file again first', async () => {
    gone.add(PART);
    load();
    partFails();
    await wait(170_000);
    expect(said()).toBeNull();
    await wait(20_000);
    expect(said()?.querySelector('p')?.textContent).toBe('AppuBot didn’t load');
    expect([document.getElementById('recovering'), reload.mock.calls.length]).toEqual([null, 0]);
    gone.clear();
    kept.add(PART);
    said()!.querySelector('button')!.click();
    await wait(0);
    expect([kept.size, reload.mock.calls.length]).toEqual([0, 1]);
  });

  it('reloads five times at most while every file is there, then says so; Reload starts the count again', async () => {
    for (let i = 0; i < 8; i++) { load(); partFails(); await wait(15_000); }
    expect(reload).toHaveBeenCalledTimes(5);
    expect(said()).not.toBeNull();
    said()!.querySelector('button')!.click();
    await wait(0);
    expect([store.has('appubot:recover'), reload.mock.calls.length]).toEqual([false, 6]);
  });

  it('counts from the start once the app has stood for a minute, not before', async () => {
    load(); scriptFails(); await wait(2000);
    load(); drawn(); await wait(59_000);
    expect(store.get('appubot:recover')).toBe('1');
    await wait(1000);
    expect(store.has('appubot:recover')).toBe(false);
  });

  it('never reloads offline, or where nothing can be counted', async () => {
    online = false;
    load(); scriptFails(); await wait(5000);
    expect(said()).not.toBeNull();
    online = true;
    session = { ...storage, getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    load(); scriptFails(); await wait(5000);
    expect(said()).not.toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });

  it('leaves alone a file that isn’t the app’s, and a page that is fine', async () => {
    load();
    scriptFails('https://example.com/x.js');
    await wait(5000);
    expect(reload).not.toHaveBeenCalled();
    expect(said()).toBeNull();
  });

  it('says it in every language the app has, the one picked in Settings first', async () => {
    for (const { code } of LOCALES) expect(SCRIPT).toMatch(new RegExp(`^    '?${code}'?: \\[`, 'm'));
    online = false;
    languages = ['pt-PT', 'en'];
    load(); scriptFails(); await wait(2000);
    expect(said()?.lang).toBe('pt-BR');
    store.set('appubot:language', 'ar');
    load(); scriptFails(); await wait(2000);
    expect(said()?.dir).toBe('rtl');
  });
});

describe('an open tab with a part that doesn’t load', () => {
  let stop: () => void;
  beforeEach(() => { stop = watchMissingParts(); });
  afterEach(() => { stop(); vi.unstubAllGlobals(); });

  it('shows one notice with Reload and is never reloaded by itself', () => {
    vi.stubGlobal('location', { reload });
    load();
    drawn();
    partFails();
    vi.advanceTimersByTime(120_000);
    expect(reload).not.toHaveBeenCalled();
    expect(said()).toBeNull();
    expect(toasts).toMatchObject([{ id: 'missing-part', sticky: true, title: 'app.partFailed' }]);
    toasts[0]!.actions![0]!.onClick();
    expect(reload).toHaveBeenCalledTimes(1);
    // with the page's recovery there, that asks for the files first
    const again = vi.fn();
    vi.stubGlobal('appubotReload', again);
    toasts[0]!.actions![0]!.onClick();
    expect([again.mock.calls.length, reload.mock.calls.length]).toEqual([1, 1]);
  });

  it('says nothing offline', () => {
    vi.stubGlobal('navigator', { onLine: false });
    partFails();
    expect(toasts).toEqual([]);
  });
});
