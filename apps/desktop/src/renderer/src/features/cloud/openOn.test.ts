/**
 * A clicked notification (or a notice in the window) about a chat on a computer that is not on screen: the window
 * switches to that computer, then opens the chat; one about the computer on screen opens it in place.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const log: string[] = [];
let helloFns: ((event: string) => void)[] = [];
/** whether the switch asked for goes through (a computer whose plan ended stays off screen) */
let switches = true;

vi.mock('../../lib/gateway', async (orig) => ({
  ...(await orig<typeof import('../../lib/gateway')>()),
  gateway: () => ({ onAny: (fn: (event: string) => void) => { helloFns.push(fn); return () => { helloFns = helloFns.filter((f) => f !== fn); }; } }),
}));
vi.mock('../../lib/actions', () => ({ openThread: async (id: string) => { log.push(`open ${id}`); } }));
vi.mock('../groups/groups', () => ({ openGroupChat: async (g: string, c: string) => { log.push(`room ${g} ${c}`); } }));
vi.mock('./cloudClient', async () => {
  const { create } = await import('zustand');
  const useCloudLink = create<{ computer: 'local' | 'cloud'; team?: string; ready: boolean }>()(() => ({ computer: 'local', ready: false }));
  const key = () => { const l = useCloudLink.getState(); return l.computer === 'local' ? 'local' : l.team ? `cloud:${l.team}` : 'cloud'; };
  return {
    useCloudLink,
    screenComputerKey: key,
    switchComputer: async (to: 'local' | 'cloud', team?: string) => {
      log.push(`switch ${to}${team ? ` ${team}` : ''}`);
      if (switches) useCloudLink.setState({ computer: to, team, ready: false });
    },
  };
});

const { openOnComputer } = await import('./openOn');
const { useCloudLink } = await import('./cloudClient');
const { getState, pushToast, setState, setToastComputer } = await import('../../lib/store');

const hello = () => helloFns.forEach((f) => f('hello'));
const thread = (id: string) => ({ id, botId: 'b1' }) as never;

describe('openOnComputer', () => {
  beforeEach(() => {
    log.length = 0;
    helloFns = [];
    switches = true;
    useCloudLink.setState({ computer: 'local', team: undefined, ready: false });
    setState({ threads: [], groups: [], toasts: [] });
  });

  it('opens a chat of the computer on screen in place', async () => {
    setState({ threads: [thread('t1')] });
    await openOnComputer('local', { threadId: 't1' });
    expect(log).toEqual(['open t1']);
  });

  it('switches to the person\'s cloud computer first, then opens the chat its saved copy lists', async () => {
    const going = openOnComputer('cloud', { threadId: 't9' });
    // the switch brought the computer's copy with it
    setState({ threads: [thread('t9')] });
    await going;
    expect(log).toEqual(['switch cloud', 'open t9']);
  });

  it('waits for the computer to say what it has when its copy does not list the chat', async () => {
    const going = openOnComputer('cloud:team_acme', { threadId: 't9' });
    await new Promise((r) => setTimeout(r, 5));
    expect(log).toEqual(['switch cloud team_acme']);
    hello();
    await going;
    expect(log).toEqual(['switch cloud team_acme', 'open t9']);
  });

  it('comes back to this Mac for one of its chats while a cloud computer is on screen', async () => {
    useCloudLink.setState({ computer: 'cloud', ready: true });
    const going = openOnComputer('local', { threadId: 't1' });
    await new Promise((r) => setTimeout(r, 5));
    hello();
    await going;
    expect(log).toEqual(['switch local', 'open t1']);
  });

  it('opens a group\'s room on its computer', async () => {
    setState({ groups: [{ id: 'g1' } as never] });
    useCloudLink.setState({ computer: 'cloud', ready: true });
    await openOnComputer('cloud', { groupId: 'g1', groupChatId: 'c2' });
    expect(log).toEqual(['room g1 c2']);
    expect(getState().selectedGroupId).toBe('g1');
  });

  it('opens nothing when the computer could not be put on screen, or never answered', async () => {
    switches = false;
    await openOnComputer('cloud', { threadId: 't9' });
    expect(log).toEqual(['switch cloud']);
    switches = true;
    log.length = 0;
    await openOnComputer('cloud', { threadId: 't9' }, { helloWaitMs: 5 });
    expect(log).toEqual(['switch cloud']);
  });

  it('only switches for a notification that names no chat', async () => {
    await openOnComputer('cloud:team_acme', {});
    expect(log).toEqual(['switch cloud team_acme']);
  });
});

describe('a notice about a chat', () => {
  it('keeps the computer it was raised for, so a click after a switch goes back there', () => {
    setToastComputer(() => 'cloud:team_acme');
    setState({ toasts: [] });
    pushToast({ title: 'Ada finished', level: 'success', threadId: 't1' });
    pushToast({ title: 'Saved', level: 'info' });
    pushToast({ title: 'Scout needs you', level: 'warning', threadId: 't2', computer: 'local' });
    expect(getState().toasts.map((t) => t.computer)).toEqual(['cloud:team_acme', undefined, 'local']);
    setToastComputer(null);
  });
});
