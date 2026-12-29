// @vitest-environment happy-dom
// The web app has no popups: whatever is said there is said in a place on the page (lib/said.ts).
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const build = vi.hoisted(() => ({ web: true }));
vi.mock('./platform', async (orig) => Object.defineProperty({ ...(await orig<typeof import('./platform')>()) }, 'IS_WEB', { get: () => build.web, enumerable: true }));

import { Toaster } from '../features/notifications/Toaster';
import { runConfirm } from '../components/layout/confirmRun';
import { pushDone, pushNews } from './done';
import { APP_SPOT, NOWHERE, watchPresses, closeSaid, failuresOf, pressed, pressedHere, resetSaid, spotShown, tryingAgain, useSaid } from './said';
import { dismissToast, getState, pushToast, setState, toastIsUp, updateToast } from './store';

const list = () => useSaid.getState().list;
const at = (title: string) => list().find((x) => x.title === title)?.at;
const fail = (title: string, more: Partial<Parameters<typeof pushToast>[0]> = {}) => pushToast({ title, level: 'error', ...more });
/** draws `html` in the app's root, and says which of its places are on screen */
function page(html: string): Record<string, () => void> {
  document.body.innerHTML = '<div id="root">' + html + '</div>';
  return Object.fromEntries([...document.querySelectorAll<HTMLElement>('[data-said]')].map((e) => [e.dataset.said!, spotShown(e.dataset.said!, e.dataset.said!.split(':')[0] as 'row')]));
}
const press = (id: string) => pressed(document.getElementById(id));

beforeEach(() => { vi.useRealTimers(); build.web = true; resetSaid(); setState({ toasts: [] }); document.body.innerHTML = ''; });

describe('no popups on the web', () => {
  it('keeps the stack empty whatever is said, and draws none', () => {
    fail('Failed'); pushToast({ title: 'Told', level: 'info' }); pushDone({ title: 'Done', level: 'success' }); pushNews({ title: 'News', level: 'warning' });
    expect(getState().toasts).toEqual([]);
    expect(list().map((x) => x.title)).toEqual(['Failed', 'Told']);
    setState({ toasts: [{ id: 'x', title: 'Slipped in', level: 'error', ts: 1 }] });
    expect(renderToStaticMarkup(createElement(Toaster))).toBe('');
  });

  it('has one stack in the code, which the web build does not draw, and one way into it', () => {
    const root = join(__dirname, '..');
    const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f)).map((f) => join(root, f));
    const having = (re: RegExp) => files.filter((f) => re.test(readFileSync(f, 'utf8'))).map((f) => relative(root, f).replaceAll('\\', '/')).sort();
    expect(having(/<ToastSurface\b|data-toast-stack=|data-toast-stack\b(?=[^\]]*>)/)).toEqual(['features/notifications/Toaster.tsx']);
    expect(having(/\btoasts:\s*\[\.\.\./)).toEqual(['lib/store.ts']);
    expect(having(/from ['"](sonner|react-hot-toast|react-toastify|notistack|@radix-ui\/react-toast)['"]/)).toEqual([]);
  });

  it('leaves the desktop app its notices', () => {
    build.web = false;
    fail('Failed'); pushDone({ title: 'Done', level: 'success' }); pushNews({ title: 'News', level: 'warning' });
    expect(getState().toasts.map((x) => x.title)).toEqual(['Failed', 'Done', 'News']);
    expect(list()).toEqual([]);
  });
});

describe('where it is said', () => {
  it('is the nearest place around the press', () => {
    page('<main data-said="page:a"><div data-said="row:1"><button id="b"></button></div><button id="c"></button></main>');
    press('b'); fail('Row'); press('c'); fail('Page');
    expect([at('Row'), at('Page')]).toEqual(['row:1', 'page:a']);
  });

  it('is the open dialog, never the page behind it', () => {
    page('<main data-said="page:a"><button id="b"></button></main><div data-said="layer:d"></div>');
    press('b'); fail('Late'); fail('Unasked', { from: NOWHERE });
    expect([at('Late'), at('Unasked')]).toEqual(['layer:d', 'layer:d']);
  });

  it('is where a menu was opened from, for a press in the menu', () => {
    page('<div data-said="row:1"><button id="b"></button></div>');
    document.body.insertAdjacentHTML('beforeend', '<div><button id="item"></button></div>');
    press('b'); press('item'); fail('Menu');
    expect(at('Menu')).toBe('row:1');
  });

  it('is the strip over the page when nothing else is there, and waits when not even that is', () => {
    fail('Early');
    expect(at('Early')).toBe(null);
    spotShown(APP_SPOT, 'app');
    expect(at('Early')).toBe(APP_SPOT);
  });

  it('moves out with a dialog that closes as its press fails', async () => {
    const places = page('<main data-said="page:a"><button id="b"></button></main><div data-said="layer:d"><button id="s"></button></div>');
    press('b'); press('s'); fail('Save');
    places['layer:d']!();
    await Promise.resolve();
    expect(at('Save')).toBe('page:a');
  });

  it('goes with a dialog the person closes, and never to a chat it is not about', async () => {
    watchPresses();
    const key = (id: string, k: string) => document.getElementById(id)!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
    vi.useFakeTimers();
    const places = page('<div data-said="row:bot"><button id="b"></button></div><div data-said="chat:other"></div><div data-said="layer:d"><input id="s"></div>');
    press('b'); vi.advanceTimersByTime(10);
    for (const k of [' ', ' ', ' ', ' ', 'Enter']) key('s', k);
    expect(pressedHere().ids).toEqual(['layer:d', 'row:bot']);
    fail('Rename'); vi.advanceTimersByTime(10); key('s', 'Escape'); places['layer:d']!();
    await Promise.resolve();
    expect(list()).toEqual([]);
  });

  it('goes back to a row that left as it was pressed', () => {
    const places = page('<aside data-said="row:list"><div data-said="row:bot"><button id="b"></button></div></aside>');
    press('b'); places['row:bot']!(); fail('Delete');
    expect(at('Delete')).toBe('row:list');
    spotShown('row:bot', 'row');
    expect(at('Delete')).toBe('row:bot');
  });

  it('stays with a chat that is off screen until it is back', async () => {
    const places = page('<div data-said="chat:1"><button id="b"></button></div>');
    press('b'); const from = pressedHere(); places['chat:1']!(); spotShown('chat:2', 'chat');
    await Promise.resolve();
    fail('Not sent', { from });
    expect(at('Not sent')).toBe('chat:1');
  });
});

describe('how long it stays', () => {
  it('goes when the person tries again there, and stays when they press elsewhere', () => {
    vi.useFakeTimers();
    page('<div data-said="row:1"><button id="b"></button></div><div data-said="row:2"><button id="c"></button></div>');
    press('b'); fail('Pin'); vi.advanceTimersByTime(50);
    press('c'); tryingAgain(); expect(at('Pin')).toBe('row:1');
    vi.advanceTimersByTime(50); press('b'); tryingAgain(); expect(list()).toEqual([]);
  });

  it('can be changed and closed by its id', () => {
    const closed = vi.fn();
    const id = pushToast({ title: 'Working', level: 'info', busy: true, onClose: closed });
    expect(toastIsUp(id)).toBe(true);
    expect(updateToast(id, { title: 'Failed', level: 'error', busy: false })).toBe(true);
    expect(list()[0]).toMatchObject({ title: 'Failed', busy: false, at: null });
    closeSaid(list()[0]!); expect(closed).toHaveBeenCalledOnce();
    dismissToast(id); expect(toastIsUp(id)).toBe(false);
  });
});

describe('a confirm dialog', () => {
  it('stays open when what it did failed', async () => {
    page('<div data-said="layer:d"><button id="b"></button></div>');
    press('b');
    expect((await failuresOf(() => { fail('Delete'); })).map((x) => x.title)).toEqual(['Delete']);
    expect(await runConfirm(() => { fail('Delete again'); }, 'x')).toEqual({ ok: false, error: '' });
    expect(await runConfirm(() => undefined, 'x')).toEqual({ ok: true });
  });
});
