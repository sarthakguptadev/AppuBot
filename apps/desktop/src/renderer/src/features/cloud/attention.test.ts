/**
 * The rail's mark on a computer that is off screen with a bot waiting for the person: this Mac from its own gateway's
 * events, a cloud computer from the notices the backend keeps (read only when its count moved, never asking the
 * computer), cleared when the computer comes on screen.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudAccountView, CloudNotice, CloudSaid } from '@appubot/protocol';

const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); },
};

let macEvents: ((event: string, payload: unknown) => void)[] = [];
let macSnapshot: unknown = null;
const noticeCalls: { after: number; team?: string }[] = [];
let noticeAnswer: (p: { after: number; team?: string }) => { seq: number; items: CloudNotice[] } = () => ({ seq: 0, items: [] });

vi.mock('../../lib/gateway', async (orig) => ({
  ...(await orig<typeof import('../../lib/gateway')>()),
  localGateway: () => ({ get snapshot() { return macSnapshot; }, onAny: (fn: (event: string, payload: unknown) => void) => { macEvents.push(fn); return () => { macEvents = macEvents.filter((f) => f !== fn); }; } }),
}));
vi.mock('./cloudAccount', async (orig) => ({
  ...(await orig<typeof import('./cloudAccount')>()),
  cloudCall: async (method: string, params: { after: number; team?: string }) => {
    if (method !== 'cloudAccount.notices') throw new Error(`unexpected ${method}`);
    noticeCalls.push(params);
    return noticeAnswer(params);
  },
}));

const { NO_MAC_WAITING, macLeft, macNeeds, macWaitingAfter, noticeSources, openNoticesAfter, useAttention, watchAttention } = await import('./attention');
const { useCloud } = await import('./cloudAccount');
const { useCloudLink } = await import('./cloudClient');
const { getState, setState } = await import('../../lib/store');

/** a fresh mock account (the mock keeps its team between calls) */
const mockCloudView = async (state: Parameters<typeof import('../../dev/mockCloud').mockCloudView>[0]): Promise<CloudAccountView> => {
  vi.resetModules();
  return (await import('../../dev/mockCloud')).mockCloudView(state);
};
/** the account with its computers' notice counts set */
const counted = (v: CloudAccountView, own: number, team: number): CloudAccountView => ({
  ...v, computer: v.computer && { ...v.computer, noticeSeq: own },
  teams: v.teams?.map((t) => ({ ...t, paired: true, computer: t.computer && { ...t.computer, noticeSeq: team } })),
} as CloudAccountView);
const notice = (seq: number, kind: CloudNotice['kind'], at: number, threadId = 'thr_1'): CloudNotice => ({ seq, at, bot: 'Scout', kind, threadId });
const settle = () => new Promise((r) => setTimeout(r, 0));
const mac = (event: string, payload: unknown) => macEvents.forEach((f) => f(event, payload));
const show = (computer: 'local' | 'cloud', team?: string) => useCloudLink.setState({ computer, team });

describe('this Mac off screen', () => {
  it('counts a chat that starts waiting, or an approval asked, after the Mac left the screen', () => {
    let w = macWaitingAfter(NO_MAC_WAITING, 'hello', { threads: [{ id: 'a', status: 'waiting' }, { id: 'b', status: 'idle' }], pendingPermissions: [{ id: 'p1' }] });
    expect(macNeeds(w)).toBe(true);
    // what was waiting when the person left has been seen
    w = macLeft(w);
    expect(macNeeds(w)).toBe(false);
    w = macWaitingAfter(w, 'thread.updated', { id: 'b', status: 'waiting' });
    expect(macNeeds(w)).toBe(true);
    w = macWaitingAfter(w, 'thread.updated', { id: 'b', status: 'idle' });
    expect(macNeeds(w)).toBe(false);
    w = macWaitingAfter(w, 'permission.requested', { id: 'p2', threadId: 'b' });
    expect(macNeeds(w)).toBe(true);
    w = macWaitingAfter(w, 'permission.resolved', { id: 'p2' });
    expect(macNeeds(w)).toBe(false);
  });

  it('counts a chat seen waiting again once it stopped and waits anew', () => {
    let w = macLeft(macWaitingAfter(NO_MAC_WAITING, 'hello', { threads: [{ id: 'a', status: 'waiting' }], pendingPermissions: [] }));
    w = macWaitingAfter(w, 'thread.updated', { id: 'a', status: 'working' });
    w = macWaitingAfter(w, 'thread.updated', { id: 'a', status: 'waiting' });
    expect(macNeeds(w)).toBe(true);
    expect(macNeeds(macWaitingAfter(w, 'thread.deleted', { id: 'a' }))).toBe(false);
  });

  it('takes a fresh hello as the whole list and ignores every other event', () => {
    let w = macLeft(macWaitingAfter(NO_MAC_WAITING, 'hello', { threads: [{ id: 'a', status: 'waiting' }], pendingPermissions: [] }));
    expect(macWaitingAfter(w, 'message.created', { id: 'm' })).toBe(w);
    w = macWaitingAfter(w, 'hello', { threads: [{ id: 'a', status: 'waiting' }, { id: 'c', status: 'waiting' }], pendingPermissions: [] });
    expect([...w.now].sort()).toEqual(['t:a', 't:c']);
    expect(macNeeds(w)).toBe(true);
    expect(macNeeds(macWaitingAfter(w, 'hello', { threads: [{ id: 'a', status: 'waiting' }], pendingPermissions: [] }))).toBe(false);
  });
});

describe('a cloud computer\'s notices', () => {
  it('opens a chat on "needs you" and closes it when that chat finishes or fails', () => {
    let open = openNoticesAfter({}, [notice(5, 'needs-you', 200), notice(6, 'done', 210, 'thr_2')], 100);
    expect(open).toEqual({ thr_1: 5 });
    open = openNoticesAfter(open, [notice(7, 'done', 300)], 100);
    expect(open).toEqual({});
    expect(openNoticesAfter({}, [notice(9, 'failed', 300), notice(8, 'needs-you', 290)], 100)).toEqual({});
  });

  it('leaves out what was asked while the computer was still on screen', () => {
    expect(openNoticesAfter({}, [notice(5, 'needs-you', 90)], 100)).toEqual({});
  });

  it('tells chats without a thread apart by their bot', () => {
    const n: CloudNotice = { seq: 3, at: 200, bot: 'Ada', kind: 'needs-you' };
    expect(openNoticesAfter({}, [n], 0)).toEqual({ 'bot:Ada': 3 });
  });

  it('follows the person\'s own computer and the teams this Mac is paired with', async () => {
    const view = counted(await mockCloudView('personal-team'), 4, 2);
    expect(noticeSources(view)).toEqual([{ key: 'cloud', noticeSeq: 4 }, { key: 'cloud:team_acme', team: 'team_acme', noticeSeq: 2 }]);
    const unpaired = { ...view, teams: view.teams!.map((t) => ({ ...t, paired: false })) } as CloudAccountView;
    expect(noticeSources(unpaired).map((s) => s.key)).toEqual(['cloud']);
    expect(noticeSources(await mockCloudView('signed-out'))).toEqual([]);
  });

  it('follows each more computer of the person\'s own this Mac is paired with, by its own key', async () => {
    const view = counted(await mockCloudView('personal-team'), 4, 2);
    const { mockComputerView } = await import('../../dev/mockCloud');
    const extra = (id: string, paired: boolean, noticeSeq: number) => { const c = mockComputerView({ id, name: id, plan: 'starter', interval: 'monthly', phase: 'asleep', paired }); return { ...c, computer: { ...c.computer!, noticeSeq } }; };
    const more = { ...view, computers: [extra('ws_1', true, 7), extra('ws_2', false, 9), { id: 'srv_1', name: 'Home server', kind: 'server', paired: true }] } as CloudAccountView;
    expect(noticeSources(more)).toEqual([{ key: 'cloud', noticeSeq: 4 }, { key: 'cloud:c:ws_1', team: 'c:ws_1', noticeSeq: 7 }, { key: 'cloud:team_acme', team: 'team_acme', noticeSeq: 2 }]);
  });
});

describe('watchAttention', () => {
  let clock = 1000;
  let stop: () => void = () => {};
  beforeEach(() => {
    stop();
    store.clear();
    macEvents = [];
    macSnapshot = null;
    noticeCalls.length = 0;
    noticeAnswer = () => ({ seq: 0, items: [] });
    clock = 1000;
    useCloud.setState({ view: null, supported: true });
    show('local');
  });
  const start = () => { stop = watchAttention(() => clock); };

  it('marks this Mac while a cloud computer is on screen, and clears it when the Mac comes back', async () => {
    macSnapshot = { threads: [{ id: 'a', status: 'waiting' }], pendingPermissions: [] };
    useCloud.setState({ view: counted(await mockCloudView('running'), 4, 0) });
    start();
    expect(useAttention.getState().needs).toEqual({});
    show('cloud');
    // what already waited when the person left is not news
    expect(useAttention.getState().needs).toEqual({});
    mac('permission.requested', { id: 'p1', threadId: 'b' });
    expect(useAttention.getState().needs).toEqual({ local: true });
    show('local');
    expect(useAttention.getState().needs).toEqual({});
    // nothing was read from the backend for it
    expect(noticeCalls).toEqual([]);
  });

  it('reads a cloud computer\'s notices only once its count moves, and marks it for a bot that needs the person', async () => {
    const view = counted(await mockCloudView('personal-team'), 4, 2);
    useCloud.setState({ view });
    start();
    await settle();
    // met for the first time: what it counted so far is seen, nothing is read
    expect(noticeCalls).toEqual([]);
    clock = 2000;
    noticeAnswer = () => ({ seq: 3, items: [notice(3, 'needs-you', 1500)] });
    useCloud.setState({ view: counted(view, 4, 3) });
    await settle();
    expect(noticeCalls).toEqual([{ after: 2, team: 'team_acme' }]);
    expect(useAttention.getState().needs).toEqual({ 'cloud:team_acme': true });
    // the same account again: nothing new to read
    useCloud.setState({ view: counted(view, 4, 3) });
    await settle();
    expect(noticeCalls).toHaveLength(1);
    // the chat finished (answered from the phone): the mark goes
    noticeAnswer = () => ({ seq: 4, items: [notice(4, 'done', 2500)] });
    useCloud.setState({ view: counted(view, 4, 4) });
    await settle();
    expect(noticeCalls.at(-1)).toEqual({ after: 3, team: 'team_acme' });
    expect(useAttention.getState().needs).toEqual({});
  });

  it('reads the notices of one more computer of the person\'s own by its id, and marks it under its own key', async () => {
    const base = counted(await mockCloudView('running'), 4, 0);
    const { mockComputerView } = await import('../../dev/mockCloud');
    const withExtra = (noticeSeq: number): CloudAccountView => { const c = mockComputerView({ id: 'ws_1', name: 'Research', plan: 'starter', interval: 'monthly', phase: 'asleep', paired: true }); return { ...base, computers: [{ ...c, computer: { ...c.computer!, noticeSeq } }] }; };
    useCloud.setState({ view: withExtra(2) });
    start();
    await settle();
    expect(noticeCalls).toEqual([]);
    clock = 2000;
    noticeAnswer = () => ({ seq: 3, items: [notice(3, 'needs-you', 1500)] });
    useCloud.setState({ view: withExtra(3) });
    await settle();
    expect(noticeCalls).toEqual([{ after: 2, computer: 'ws_1' }]);
    expect(useAttention.getState().needs).toEqual({ 'cloud:c:ws_1': true });
    show('cloud', 'c:ws_1');
    expect(useAttention.getState().needs).toEqual({});
  });

  it('clears a cloud computer\'s mark when it comes on screen, and keeps what was seen across a restart', async () => {
    const view = counted(await mockCloudView('personal-team'), 4, 2);
    useCloud.setState({ view });
    start();
    noticeAnswer = () => ({ seq: 5, items: [notice(5, 'needs-you', 1500)] });
    useCloud.setState({ view: counted(view, 5, 2) });
    await settle();
    expect(useAttention.getState().needs).toEqual({ cloud: true });
    clock = 3000;
    show('cloud');
    expect(useAttention.getState().needs).toEqual({});
    show('local');
    await settle();
    expect(useAttention.getState().needs).toEqual({});
    // the next run starts from what was seen: nothing to read, nothing marked
    stop();
    noticeCalls.length = 0;
    start();
    await settle();
    expect(noticeCalls).toEqual([]);
    expect(useAttention.getState().needs).toEqual({});
    // and a notice from while the app was closed is read from the seen count on
    stop();
    noticeAnswer = () => ({ seq: 6, items: [notice(6, 'needs-you', 3500)] });
    useCloud.setState({ view: counted(view, 6, 2) });
    start();
    await settle();
    expect(noticeCalls).toEqual([{ after: 5 }]);
    expect(useAttention.getState().needs).toEqual({ cloud: true });
  });

  it('never marks the computer on screen, and reads nothing for it', async () => {
    const view = counted(await mockCloudView('running'), 4, 0);
    useCloud.setState({ view });
    show('cloud');
    start();
    noticeAnswer = () => ({ seq: 5, items: [notice(5, 'needs-you', 1500)] });
    useCloud.setState({ view: counted(view, 5, 0) });
    await settle();
    expect(noticeCalls).toEqual([]);
    expect(useAttention.getState().needs).toEqual({});
  });

  describe('a cloud the core is connected to', () => {
    const view = { signedIn: true, paired: false, brain: true, brainWire: true, teams: [{ team: { id: 'acc_sam', name: 'Sam' }, computer: { state: 'stopped', noticeSeq: 0 }, paired: false, brain: true }] } as unknown as CloudAccountView;
    const said = (over: Partial<CloudSaid> = {}): CloudSaid => ({ computer: 'cloud', id: 'ntf_1', title: 'Scout', body: 'Which one?', level: 'warning', kind: 'question', threadId: 'thr_1', hidden: false, ...over });
    beforeEach(() => { setState({ toasts: [] }); useCloud.setState({ view }); });

    it('its notice shows while another computer is on screen, and opens that chat there', () => {
      start();
      mac('cloudAccount.notice', said());
      expect(getState().toasts).toMatchObject([{ id: 'ntf_1', title: 'Scout', body: 'Which one?', level: 'warning', threadId: 'thr_1', computer: 'cloud' }]);
      mac('cloudAccount.notice', said({ id: 'ntf_2', computer: 'cloud:acc_sam', groupId: 'g_1', threadId: undefined }));
      expect(getState().toasts.at(-1)).toMatchObject({ id: 'ntf_2', groupId: 'g_1', computer: 'cloud:acc_sam' });
      expect(useAttention.getState().needs).toEqual({ cloud: true, 'cloud:acc_sam': true });
    });

    it('one asking marks it until that chat says something else', () => {
      start();
      mac('cloudAccount.notice', said());
      mac('cloudAccount.notice', said({ id: 'ntf_2', kind: undefined, level: 'success', threadId: 'thr_2' }));
      expect(useAttention.getState().needs).toEqual({ cloud: true });
      mac('cloudAccount.notice', said({ id: 'ntf_3', kind: undefined, level: 'success' }));
      expect(useAttention.getState().needs).toEqual({});
    });

    it('a notice about no chat marks nothing', () => {
      start();
      mac('cloudAccount.notice', said({ kind: undefined, threadId: undefined, title: 'AppuBot' }));
      expect(useAttention.getState().needs).toEqual({});
      expect(getState().toasts).toHaveLength(1);
    });

    it('with the window hidden the OS has it: only the mark', () => {
      start();
      mac('cloudAccount.notice', said({ hidden: true }));
      expect(getState().toasts).toEqual([]);
      expect(useAttention.getState().needs).toEqual({ cloud: true });
    });

    it('the cloud on screen says its own, and coming on screen clears its mark', () => {
      start();
      mac('cloudAccount.notice', said());
      show('cloud');
      expect(useAttention.getState().needs).toEqual({});
      setState({ toasts: [] });
      mac('cloudAccount.notice', said({ id: 'ntf_2' }));
      expect(getState().toasts).toEqual([]);
      show('local');
      expect(useAttention.getState().needs).toEqual({});
    });

    it('signed out, nothing waits there', () => {
      start();
      mac('cloudAccount.notice', said());
      useCloud.setState({ view: { signedIn: false, paired: false } as never });
      expect(useAttention.getState().needs).toEqual({});
    });
  });
});
