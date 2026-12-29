// @vitest-environment happy-dom
/**
 * Planning with no routines: its button makes a routine for the one bot, asks which when there are more, and opens New
 * bot with none. With a routine the calendar shows instead.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { BotSchema, RoutineSchema } from '@appubot/protocol';

const rpc = vi.hoisted(() => vi.fn(async (_method: string): Promise<unknown> => undefined));
vi.mock('../../lib/gateway', async (real) => ({ ...(await real<object>()), rpc }));

const { getState, setState } = await import('../../lib/store');
const { PlanningView } = await import('./PlanningView');

const bot = (id: string, name: string) => BotSchema.parse({ id, slug: id, name, providerId: 'claude-code', workspace: '/w', createdAt: 1, updatedAt: 1 });
const routine = RoutineSchema.parse({ id: 'r1', botId: 'b1', name: 'Morning note', prompt: 'Say hello', schedule: '0 9 * * *', createdAt: 1, updatedAt: 1 });

let root: Root;
let host: HTMLDivElement;
const show = async (routines: unknown[], bots: unknown[]) => {
  rpc.mockImplementation(async (m) => (m === 'routines.list' ? routines : m === 'routines.runs' ? [] : undefined));
  setState({ conn: 'connected', remembered: { 'loaded:routines': { at: 1, value: true } }, routines, bots, mainPage: 'planning', modal: null } as never);
  await act(async () => { root.render(createElement(PlanningView)); });
};
const button = () => host.querySelector<HTMLButtonElement>('.empty-page button')!;
const press = async (el: HTMLElement) => { await act(async () => { el.click(); }); };

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('Planning with no routines', () => {
  it('makes a routine for the only bot', async () => {
    await show([], [bot('b1', 'Appu')]);
    expect(button().textContent).toBe('Create routine');
    await press(button());
    expect(getState().modal).toEqual({ kind: 'routine', botId: 'b1' });
  });

  it('asks which bot when there are more', async () => {
    await show([], [bot('b1', 'Appu'), bot('b2', 'Ledger')]);
    await press(button());
    expect(getState().modal).toBeNull();
    const ledger = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((e) => e.textContent?.includes('Ledger'))!;
    await press(ledger);
    expect(getState().modal).toEqual({ kind: 'routine', botId: 'b2' });
  });

  it('offers a new bot when there is none', async () => {
    await show([], []);
    expect(button().textContent).toBe('New bot');
    await press(button());
    expect(getState().modal).toEqual({ kind: 'new-bot' });
  });

  it('is the calendar once there is a routine', async () => {
    await show([routine], [bot('b1', 'Appu')]);
    expect(host.querySelector('.empty-page')).toBeNull();
    expect(host.querySelectorAll('.plan-day').length).toBeGreaterThan(27);
  });
});
