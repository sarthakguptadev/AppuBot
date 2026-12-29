/**
 * A teach session lives on the computer: a hello (the window reloaded, the connection came back, the computer came
 * back on screen) asks it again, so a recording still running gets its banner and Stop back. A finished one is said in
 * a notice; the window stays where it is, and the banner stays until dismissed.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Snapshot, TeachSession } from '@appubot/protocol';

vi.mock('./native', () => ({ native: () => ({ version: '1' }) }));
vi.mock('./platform', () => ({ MACHINE: 'Mac', IS_WEB: false }));
const status = vi.fn<() => Promise<TeachSession | null>>();
vi.mock('./gateway', async (orig) => ({
  ...(await orig<typeof import('./gateway')>()),
  activeComputer: () => 'local',
  rpc: (method: string) => (method === 'teach.status' ? status() : Promise.reject(new Error(`unexpected ${method}`))),
}));

const { applyEvent } = await import('./events');
const { getState, setState } = await import('./store');

const snapshot = { bots: [], threads: [], providers: [], pendingPermissions: [], devices: [], routines: [], channels: [], skills: [], computer: null, settings: {}, system: {} } as unknown as Snapshot;
const session = (s: TeachSession['status']): TeachSession => ({ id: 'teach_1', botId: 'bot_a', name: 'File invoices', goal: '', status: s, startedAt: 1, stepCount: 3, threadId: 'thr_t' });
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

beforeEach(() => { status.mockReset(); setState({ teach: null, toasts: [], selectedThreadId: 'thr_open' }); });

describe('teach sessions across a hello', () => {
  it('a recording still running shows again', async () => {
    status.mockResolvedValue(session('recording'));
    applyEvent('hello', snapshot);
    await flush();
    expect(getState().teach).toMatchObject({ id: 'teach_1', status: 'recording' });
  });

  it('one that ended meanwhile leaves no recording banner behind', async () => {
    setState({ teach: session('recording') });
    status.mockResolvedValue(session('done'));
    applyEvent('hello', snapshot);
    await flush();
    expect(getState().teach).toBeNull();
  });

  it('a done banner on screen is left alone', async () => {
    setState({ teach: session('done') });
    status.mockResolvedValue(null);
    applyEvent('hello', snapshot);
    await flush();
    expect(getState().teach?.status).toBe('done');
  });
});

describe('a skill learned', () => {
  it('is said, without opening its chat, and the banner stays until dismissed', async () => {
    vi.useFakeTimers();
    setState({ teach: session('summarizing') });
    applyEvent('teach.updated', { ...session('done'), skillName: 'file-invoices' });
    expect(getState().toasts.some((t) => t.level === 'success')).toBe(true);
    expect(getState().selectedThreadId).toBe('thr_open');
    vi.advanceTimersByTime(10_000);
    expect(getState().teach?.status).toBe('done');
    vi.useRealTimers();
  });
});
