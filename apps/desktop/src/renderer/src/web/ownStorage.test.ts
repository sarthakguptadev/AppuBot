// @vitest-environment happy-dom
/** Whose the web app's localStorage and sessionStorage are (web/ownStorage.ts): the person's go with them, the browser's stay. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** a browser's Storage: what is stored are its own keys, its methods the prototype's (happy-dom binds them to each one) */
class Kept {
  [key: string]: unknown;
  getItem(k: string): string | null { return Object.hasOwn(this, k) ? String(this[k]) : null; }
  setItem(k: string, v: string): void { this[k] = String(v); }
  removeItem(k: string): void { delete this[k]; }
}
const set = Kept.prototype.setItem;
const page = async (person: string | null) => {
  document.head.innerHTML = person ? `<meta name="appubot-person" content="${person}">` : '';
  vi.resetModules();
  return import('./ownStorage');
};
const PERSONS = ['appubot:tabs:cloud:', 'appubot:drafts', 'appubot:start', 'appubot:lastComputer', 'appubot:library-shapes', 'appubot.pageHeights', 'appubot:palette:picks:v1:cloud', 'appubot:unread:v1', 'appubot:analytics:account', 'appubot:web:support:acc_1', 'appubot:something-new'];
const BROWSERS = ['appubot:app-theme', 'appubot:listWidth', 'appubot.sidebarFolded', 'appubot.railPins', 'appubot:language', 'appubot:web:deviceId', 'appubot:marketplace:add', 'did', '__clerk_db_jwt'];
const keys = () => [...Object.keys(localStorage), ...Object.keys(sessionStorage)].sort();

beforeEach(() => {
  vi.stubGlobal('Storage', Kept);
  vi.stubGlobal('localStorage', new Kept());
  vi.stubGlobal('sessionStorage', new Kept());
  for (const k of [...PERSONS, ...BROWSERS]) localStorage.setItem(k, 'x');
  localStorage.setItem('appubot:web:settings', JSON.stringify({ theme: 'dark', rosterFolders: ['Taxes'] }));
  sessionStorage.setItem('appubot:held', 'x');
  sessionStorage.setItem('appubot:recover', '1');
});
afterEach(() => { Kept.prototype.setItem = set; vi.unstubAllGlobals(); });

describe('what this browser stores', () => {
  const left = [...BROWSERS, 'appubot:web:settings', 'appubot:recover'].sort();

  it('keeps nothing of the person at a sign-out, and the page closing puts nothing back', async () => {
    const own = await page('ada');
    own.claimStorage();
    own.clearStorage();
    localStorage.setItem('appubot:drafts', 'late');
    localStorage.setItem('appubot:listWidth', '300');
    expect(keys()).toEqual(left);
    expect(localStorage.getItem('appubot:listWidth')).toBe('300');
    expect(localStorage.getItem('appubot:web:settings')).toBe('{"theme":"dark"}');
  });

  it('is there for the same person again, and gone for another', async () => {
    (await page('ada')).claimStorage();
    (await page('ada')).claimStorage();
    expect(localStorage.getItem('appubot:drafts')).toBe('x');
    (await page('ben')).claimStorage();
    expect(keys()).toEqual([...left, 'appubot:web:person'].sort());
    expect(localStorage.getItem('appubot:web:person')).toBe('ben');
  });

  it('takes nothing more from a page left open for the person before', async () => {
    const ada = await page('ada');
    ada.claimStorage();
    expect(ada.storageIsMine()).toBe(true);
    localStorage.setItem('appubot:web:person', 'ben');
    localStorage.removeItem('appubot:drafts');
    expect(ada.storageIsMine()).toBe(false);
    localStorage.setItem('appubot:drafts', 'ada’s words');
    expect(localStorage.getItem('appubot:drafts')).toBeNull();
    expect(localStorage.getItem('appubot:web:person')).toBe('ben');
  });
});
