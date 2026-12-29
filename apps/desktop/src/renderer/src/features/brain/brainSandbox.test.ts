/**
 * The computer on demand as the computer entry shows it (brainSandbox.ts): its phases in a computer's words for the
 * Computer tab's card and preview, the brain's connection standing for the screen's only while it is ready, and its
 * status read on connect and then kept by its events.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SandboxComputer, SandboxComputers, SandboxStatus } from '@appubot/protocol';

const calls: string[] = [];
let answer: SandboxStatus = { phase: 'none' };
let computers: SandboxComputers | null = null;
/** a call answered another way (its params), for one test */
let other: ((method: string, params: Record<string, unknown>) => unknown) | null = null;
vi.mock('../cloud/cloudAccount', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../cloud/cloudAccount')>()),
  cloudCall: vi.fn(async (method: string, params: Record<string, unknown>) => { calls.push(method); const o = other?.(method, params); if (o !== undefined) return o; return method === 'cloudAccount.sandboxComputers' ? computers : answer; }),
}));

const { brainOwnView, computerOfBot, followSandbox, loadSandbox, sandboxGone, sandboxLink, sandboxReady, sandboxScreenState, sandboxStopped, startSandbox, useSandbox } = await import('./brainSandbox');
const { useCloud } = await import('../cloud/cloudAccount');
const { GatewayError } = await import('../../lib/gateway');
const { mayStream, screenCard } = await import('../cloud/screenView');

const card = (s: SandboxStatus | null, conn = 'connected') => screenCard({ ...sandboxScreenState(s, conn), phase: 'idle' }).kind;

beforeEach(() => {
  calls.length = 0;
  answer = { phase: 'none' };
  computers = null;
  other = null;
  useSandbox.setState({ status: null, computers: null });
  useCloud.setState({ view: { signedIn: true, paired: false, brain: true, brainWire: true } });
});

describe('the computer on demand in the Computer tab', () => {
  it('none or being saved sleeps (Wake), being made or brought back wakes, ready streams', () => {
    expect(card({ phase: 'none' })).toBe('asleep');
    expect(card({ phase: 'saving' })).toBe('asleep');
    expect(card({ phase: 'starting' })).toBe('waking');
    expect(card({ phase: 'restoring' })).toBe('waking');
    expect(screenCard({ ...sandboxScreenState({ phase: 'starting' }, 'connected'), phase: 'idle' }).title).toBe('Starting');
    expect(screenCard({ ...sandboxScreenState({ phase: 'restoring' }, 'connected'), phase: 'idle' }).title).toBe('Starting');
    expect(mayStream(sandboxScreenState({ phase: 'none' }, 'connected'))).toBe(false);
    expect(mayStream(sandboxScreenState({ phase: 'ready' }, 'connected'))).toBe(true);
  });

  it('the brain unreachable is said as it is, whatever the computer', () => {
    expect(card({ phase: 'ready' }, 'closed')).toBe('unreachable');
    expect(mayStream(sandboxScreenState({ phase: 'ready' }, 'closed'))).toBe(false);
  });

  it('only for an account whose cloud is its brain, reached as a gateway, with no computer of its own', () => {
    expect(brainOwnView({ signedIn: true, paired: false, brain: true, brainWire: true })).toBe(true);
    expect(brainOwnView({ signedIn: true, paired: false, brain: true })).toBe(false);
    expect(brainOwnView(null)).toBe(false);
  });

  it('read on each connect, then kept by its events; a start keeps its answer', async () => {
    let onState: ((s: string) => void) | null = null;
    let onAny: ((e: string, p: unknown) => void) | null = null;
    const off = followSandbox({ onAny: (fn) => { onAny = fn as never; return () => undefined; }, onState: (fn) => { onState = fn as never; return () => undefined; } });
    onState!('connected');
    await vi.waitFor(() => expect(useSandbox.getState().status).toEqual({ phase: 'none' }));
    expect(calls).toEqual(['cloudAccount.sandbox', 'cloudAccount.sandboxComputers']);
    onAny!('sandbox.status', { phase: 'restoring' });
    expect(useSandbox.getState().status?.phase).toBe('restoring');
    answer = { phase: 'starting' };
    await startSandbox();
    expect(useSandbox.getState().status?.phase).toBe('starting');
    off();
    expect(useSandbox.getState().status).toBeNull();
  });

  it('ready and gone are said only of an account whose computer it is; one that can’t start says why in the cloud’s words, with Try again', async () => {
    useSandbox.setState({ status: { phase: 'ready' } });
    expect([sandboxReady(), sandboxGone()]).toEqual([true, false]);
    useSandbox.setState({ status: { phase: 'saving' } });
    expect([sandboxReady(), sandboxGone()]).toEqual([false, true]);
    answer = { phase: 'none', error: { code: 'limit', message: 'This month’s computer time is used up.' } };
    await startSandbox();
    expect(sandboxStopped()).toBe('This month’s computer time is used up.');
    expect(screenCard({ ...sandboxScreenState(useSandbox.getState().status, 'connected'), phase: 'idle' })).toEqual({ kind: 'unreachable', title: 'This month’s computer time is used up.' });
    // a start clears it: it wakes
    answer = { phase: 'starting' };
    await startSandbox();
    expect([sandboxStopped(), card(useSandbox.getState().status)]).toEqual([undefined, 'waking']);
    useSandbox.setState({ status: { phase: 'none', error: { code: 'failed', message: 'x' } } });
    useCloud.setState({ view: { signedIn: true, paired: false, brain: true } });
    expect([sandboxReady(), sandboxGone(), sandboxStopped()]).toEqual([false, false, undefined]);
  });

  it('several: each bot has its own, read with the account’s one and kept by their event', async () => {
    let onAny: ((e: string, p: unknown) => void) | null = null;
    const at = 1_800_000_000_000;
    computers = { max: 3, computers: [{ id: 'c1', size: '2x4', phase: 'ready', startedAt: at, botId: 'ada' }, { id: 'c2', size: '2x4', phase: 'ready', startedAt: at }] };
    const off = followSandbox({ onAny: (fn) => { onAny = fn as never; return () => undefined; }, onState: () => () => undefined });
    await loadSandbox();
    const list = useSandbox.getState().computers!;
    expect([computerOfBot(list, 'ada')?.id, computerOfBot(list, null)?.id, computerOfBot(list, 'scout')?.id]).toEqual(['c1', 'c2', undefined]);
    expect([sandboxGone('c1'), sandboxGone('c9')]).toEqual([false, true]);
    onAny!('sandbox.computers', { max: 3, computers: [{ id: 'c1', size: '2x4', phase: 'none', startedAt: at, botId: 'ada', error: { code: 'no_credits', message: 'You’re out of credits.' } }] });
    expect([sandboxGone('c1'), sandboxStopped('c1')]).toEqual([true, 'You’re out of credits.']);
    off();
    expect(useSandbox.getState().computers).toBeNull();
  });

  it('Try again on a bot’s computer that didn’t start, or that went, starts that bot’s next one and opens its screen', async () => {
    const at = 1_800_000_000_000;
    const list = (id: string, o: Partial<SandboxComputer>): SandboxComputers => ({ max: 3, computers: [{ id, size: '2x4', phase: 'ready', startedAt: at, botId: 'ada', ...o }] });
    const started: unknown[] = [];
    let next = 'c2';
    other = (method, params) => {
      if (method === 'cloudAccount.sandboxStart') { started.push(params); computers = list(next, {}); return computers.computers[0]; }
      if (method !== 'cloudAccount.sandboxScreen') return undefined;
      if (computers?.computers.some((c) => c.id === params.id && c.phase === 'ready')) return { desktop: `wss://x/${String(params.id)}`, live: 'wss://x/live', expiresAt: at };
      throw new GatewayError('cloud_error', 'No such computer.');
    };
    computers = list('c1', { phase: 'none', error: { code: 'failed', message: 'It didn’t start.' } });
    await loadSandbox();
    expect(sandboxStopped('c1')).toBe('It didn’t start.');
    expect(await sandboxLink('c1')).toMatchObject({ websocketUrl: 'wss://x/c2' });
    expect([sandboxReady('c1'), sandboxStopped('c1')]).toEqual([true, undefined]);
    // stopped from the list while its screen was open
    computers = { max: 3, computers: [] };
    next = 'c3';
    await loadSandbox();
    expect(sandboxGone('c1')).toBe(true);
    expect(await sandboxLink('c1')).toMatchObject({ websocketUrl: 'wss://x/c3' });
    expect(started).toEqual([{ botId: 'ada' }, { botId: 'ada' }]);
  });

  it('a bot’s second computer is its own: its screen never goes on to the first one’s, and only the bot starts it', async () => {
    const at = 1_800_000_000_000;
    const first: SandboxComputer = { id: 'c1', size: '2x4', phase: 'ready', startedAt: at, botId: 'ada' };
    const second: SandboxComputer = { id: 'c2', size: '4x8', phase: 'ready', startedAt: at, botId: 'ada', number: 2 };
    const started: unknown[] = [];
    other = (method, params) => {
      if (method === 'cloudAccount.sandboxStart') { started.push(params); return first; }
      if (method !== 'cloudAccount.sandboxScreen') return undefined;
      if (computers?.computers.some((c) => c.id === params.id)) return { desktop: `wss://x/${String(params.id)}`, live: 'wss://x/live', expiresAt: at };
      throw new GatewayError('cloud_error', 'No such computer.');
    };
    computers = { max: 3, computers: [first, second] };
    await loadSandbox();
    expect([computerOfBot(computers, 'ada')?.id, computerOfBot(computers, 'ada', 1)?.id, computerOfBot(computers, 'ada', 2)?.id]).toEqual(['c1', 'c1', 'c2']);
    expect(await sandboxLink('c2')).toMatchObject({ websocketUrl: 'wss://x/c2' });
    // it stopped, its first still on
    computers = { max: 3, computers: [first] };
    await loadSandbox();
    expect([sandboxGone('c2'), sandboxGone('c1')]).toEqual([true, false]);
    expect(await sandboxLink('c2')).toBeUndefined();
    expect(started).toEqual([]);
    // the bot started its second again
    computers = { max: 3, computers: [first, { ...second, id: 'c5' }] };
    await loadSandbox();
    expect(await sandboxLink('c2')).toMatchObject({ websocketUrl: 'wss://x/c5' });
    // only the second on: a bot's browser isn't there
    expect(computerOfBot({ max: 3, computers: [second] }, 'ada', 1)).toBeUndefined();
  });

  it('a start that is refused says so, not why the last one failed', async () => {
    computers = { max: 1, computers: [{ id: 'c1', size: '2x4', phase: 'none', startedAt: 1, botId: 'ada', error: { code: 'failed', message: 'It didn’t start.' } }] };
    other = (method) => {
      if (method === 'cloudAccount.sandboxStart') throw new GatewayError('cloud_error', 'All your computers are in use.');
      if (method === 'cloudAccount.sandboxScreen') throw new GatewayError('not_ready', 'Not yet.');
      return undefined;
    };
    await loadSandbox();
    await expect(sandboxLink('c1')).rejects.toThrow('All your computers are in use.');
  });
});
