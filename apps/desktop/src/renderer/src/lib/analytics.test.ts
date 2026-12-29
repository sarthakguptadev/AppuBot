/** What the window makes of its uncaught errors: reported, except the browser's own chatter and a link no app opens. */
import { afterEach, expect, it, vi } from 'vitest';

const sent: string[] = [];
vi.mock('./native', () => ({ native: () => ({ analytics: { error: (e: { message: string }) => { sent.push(e.message); } } }) }));

const heard = new Map<string, (e: unknown) => void>();
vi.stubGlobal('window', Object.assign(globalThis.window ?? {}, { addEventListener: (n: string, f: (e: unknown) => void) => { heard.set(n, f); }, removeEventListener: (n: string) => { heard.delete(n); } }));
const { watchErrors } = await import('./analytics');
const { getState, setState } = await import('./store');

afterEach(() => { sent.length = 0; setState({ toasts: [] }); });

it('reports what went wrong, not a size that settles in the next frame', () => {
  const off = watchErrors();
  heard.get('error')!({ message: 'ResizeObserver loop completed with undelivered notifications.' });
  heard.get('error')!({ message: 'x is not a function', error: new TypeError('x is not a function') });
  heard.get('unhandledrejection')!({ reason: new Error('nope') });
  off();
  expect(sent).toEqual(['x is not a function', 'nope']);
});

it('says once that no app opens a link, and reports nothing', () => {
  const off = watchErrors();
  const refused = new Error("Error invoking remote method 'appubot:openExternal': Error: Failed to open: No application is associated with the specified file for this operation. (0x483)");
  heard.get('unhandledrejection')!({ reason: refused });
  heard.get('unhandledrejection')!({ reason: refused });
  off();
  expect(sent).toEqual([]);
  expect(getState().toasts.map((x) => x.title)).toEqual(['No app on this computer opens that link']);
});
