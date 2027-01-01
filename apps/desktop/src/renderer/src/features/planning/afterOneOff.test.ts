// @vitest-environment happy-dom
/** A routine that ran once, and a page that comes back from behind the others. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Activity, act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { BotSchema, RoutineSchema, type Routine } from '@appubot/protocol';

const rpc = vi.hoisted(() => vi.fn(async (_m: string, _p?: Record<string, unknown>): Promise<unknown> => undefined));
vi.mock('../../lib/gateway', async (real) => ({ ...(await real<object>()), rpc }));
const { setState } = await import('../../lib/store');
const { useNow } = await import('../../lib/hooks');
const { RoutineDialog } = await import('../routines/RoutineDialog');

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); vi.useRealTimers(); });

it('a page shown again has the time it is now, not the time it was left at', async () => {
  vi.useFakeTimers({ now: 1_000_000 });
  let now = 0;
  const Page = () => { now = useNow(60_000); return null; };
  const draw = (mode: 'visible' | 'hidden') => act(async () => { root.render(createElement(Activity, { mode, children: createElement(Page) })); });
  await draw('visible');
  await draw('hidden');
  vi.setSystemTime(9_000_000);
  await draw('visible');
  expect(now).toBe(9_000_000);
});

const press = async (el: Element | undefined) => { await act(async () => { (el as HTMLElement).click(); }); await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
const named = (text: string) => [...document.querySelectorAll('button, [role="menuitem"], [role="menuitemradio"]')].filter((b) => b.textContent?.trim() === text || b.getAttribute('aria-label') === text).at(-1);
const edited = async (r: Partial<Routine>) => {
  const routine = RoutineSchema.parse({ id: 'r1', botId: 'b1', name: 'Word', prompt: 'One word', schedule: '38 17 1 1 *', createdAt: 1, updatedAt: 1, ...r });
  rpc.mockImplementation(async (m) => (m === 'routines.update' ? routine : m === 'routines.runs' ? [] : undefined));
  rpc.mockClear();
  setState({ conn: 'connected', routines: [routine], bots: [BotSchema.parse({ id: 'b1', slug: 'b', name: 'Bo', providerId: 'claude-code', workspace: '/w', createdAt: 1, updatedAt: 1 })] } as never);
  await act(async () => { root.render(createElement(RoutineDialog, { open: true, onClose: () => undefined, routineId: 'r1' })); });
  await press(document.querySelector('[aria-label^="How often"]')!);
  await press(named('Hourly'));
  await press(named('Save'));
  return (rpc.mock.calls.find(([m]) => m === 'routines.update')?.[1] as { patch: Partial<Routine> }).patch.enabled;
};
it('one that ran once is on again when it is given another time', async () => {
  expect(await edited({ enabled: false, once: Date.now() - 60_000 })).toBe(true);
});
it('one switched off by hand stays off', async () => {
  expect(await edited({ enabled: false, once: Date.now() + 3_600_000 })).toBe(false);
});
it('a repeating one switched off stays off', async () => {
  expect(await edited({ enabled: false, schedule: '0 9 * * *' })).toBe(false);
});
