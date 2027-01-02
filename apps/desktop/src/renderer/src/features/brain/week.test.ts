/** Who can still begin the free week, and that only a press begins it. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrainStatus, CloudAccountView } from '@appubot/protocol';

const h = vi.hoisted(() => ({ cloud: vi.fn(), asked: vi.fn(), local: vi.fn(), on: 'local', switched: vi.fn(), closed: 0, messengers: ['telegram'] as string[] }));
vi.mock('../cloud/cloudClient', async (real) => ({
  ...(await real<object>()),
  cloudClientReady: async () => ({ call: h.cloud }),
  askCloud: async (ask: (g: unknown) => unknown) => ask({ call: h.asked }),
  switchComputer: h.switched,
  whileCarrying: async (run: () => unknown) => run(),
}));
vi.mock('../../lib/gateway', async (real) => ({ ...(await real<object>()), localGateway: () => ({ call: h.local, onAny: () => () => undefined }), activeComputer: () => h.on }));

const { mayStartWeek } = await import('./week');
const { useBrain } = await import('./brainStore');
const { useCloud } = await import('../cloud/cloudAccount');
const { readBring, runBring, useBring, bringCount } = await import('../bring/bring');
const { openFreeWeek } = await import('../bring/offer');
const { notesOf } = await import('../bring/notes');
const { runInCloud } = await import('../missed/missed');
const { getState, setState } = await import('../../lib/store');

const DAY = 86_400_000;
const view = (o: Record<string, unknown> = {}) => ({ signedIn: true, paired: false, brain: true, brainWire: true, account: { id: 'acc', email: 'a@b.c', status: 'active' }, ...o }) as unknown as CloudAccountView;
const status = (cloudEndsAt: number | null, o: object = {}) => ({ plan: 'free', caps: { cloudEndsAt }, ...o }) as unknown as BrainStatus;
const presence = (f: typeof h.cloud) => f.mock.calls.filter(([m]) => m === 'devices.presence').length;
let begun = false;
let refused = false;

beforeEach(() => {
  vi.clearAllMocks();
  begun = false; refused = false; h.messengers = ['telegram'];
  useCloud.setState({ view: view() });
  useBrain.setState({ view: { on: true, status: status(null) } as never });
  setState({ modal: null, plans: null, bots: [{ id: 'ada', name: 'Ada' }] as never });
  const info = () => ({ transfer: { uploadMax: 1e8, messengers: h.messengers } });
  h.asked.mockImplementation(async (m: string) => (m === 'system.info' ? info() : undefined));
  h.cloud.mockImplementation(async (m: string) => {
    if (m === 'devices.presence') { if (!refused) begun = true; return { ok: true }; }
    if (m === 'system.info') return info();
    throw new Error('no connection');
  });
  h.local.mockImplementation(async (m: string) => {
    if (m === 'brain.view') return { on: true, status: status(begun ? Date.now() + 7 * DAY : null) };
    if (m === 'bots.exportable') return { bots: [{ bot: { id: 'ada', name: 'Ada' } }, { bot: { id: 'bo', name: 'Bo' } }], sharedSkills: [] };
    if (m === 'bots.list') return [{ id: 'ada' }, { id: 'bo' }];
    if (m === 'messengers.list') return [{ id: 'm1', kind: 'whatsapp', enabled: true, signedIn: true, botId: 'bo' }];
    return [];
  });
});

describe('the free week is theirs to begin', () => {
  it('for an account that never had it', () => { expect(mayStartWeek(view(), status(null))).toBe(true); });
  it('not once it began, is over, or can’t be had', () => {
    expect(mayStartWeek(view(), status(Date.now() + DAY))).toBe(false);
    expect(mayStartWeek(view(), status(Date.now() - DAY))).toBe(false);
    expect(mayStartWeek(view(), status(null, { week: 'none' }))).toBe(false);
  });
  it('not on a plan, one on hold, or somebody else’s', () => {
    const plan = (s: string) => view({ account: { id: 'acc', email: 'a@b.c', status: s === 'on_hold' ? 'on_hold' : 'active', subscription: { status: s, plan: 'pro' } } });
    expect(mayStartWeek(plan('active'), status(null, { plan: 'pro' }))).toBe(false);
    expect(mayStartWeek(plan('on_hold'), status(null))).toBe(false);
    expect(mayStartWeek(view({ teams: [{ team: { id: 't' } }] }), status(null))).toBe(false);
    expect(mayStartWeek(view({ account: { id: 'acc', email: 'a@b.c', status: 'active', teams: ['t'] } }), status(null))).toBe(false);
  });
  it('not without the new cloud, signed out, or before it is read', () => {
    expect(mayStartWeek(view({ brain: undefined, brainWire: undefined }), status(null))).toBe(false);
    expect(mayStartWeek(null, status(null))).toBe(false);
    expect(mayStartWeek(view(), null)).toBe(false);
  });
});

describe('a press begins it, nothing else', () => {
  it('looking at Bring your bots begins nothing, its button does', async () => {
    openFreeWeek();
    expect(getState().modal).toEqual({ kind: 'bring-bots' });
    await readBring();
    await vi.waitFor(() => expect(h.asked).toHaveBeenCalledWith('system.info', {}));
    expect(useBring.getState().phase).toBe('ready');
    expect([presence(h.cloud), presence(h.asked), h.cloud.mock.calls.length]).toEqual([0, 0, 0]);
    await runBring();
    expect(presence(h.cloud)).toBe(1);
  });
  it('a missed routine’s Run in the cloud opens that screen and begins nothing', () => {
    runInCloud('start');
    expect(getState().modal).toEqual({ kind: 'bring-bots' });
    expect(h.cloud).not.toHaveBeenCalled();
  });
  it('with no bots of their own the cloud itself opens', () => {
    setState({ bots: [{ id: 'appu', name: 'Appu', starter: true }] as never });
    openFreeWeek();
    expect(getState().modal).toBeNull();
    expect(h.switched).toHaveBeenCalledWith('cloud', undefined);
  });
  it('where it can’t start, the plans, and no bot has moved', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    refused = true;
    await readBring();
    const run = runBring();
    await vi.advanceTimersByTimeAsync(20_000);
    await run;
    vi.useRealTimers();
    expect(getState().plans).toBeTruthy();
    expect(h.cloud.mock.calls.every(([m]) => m === 'devices.presence')).toBe(true);
    expect(useBring.getState().items.map((i) => i.status)).not.toContain('done');
  });
});

describe('a bot on a messenger the cloud can’t connect', () => {
  it('stays, says so before the press, and isn’t sent', async () => {
    await readBring();
    await vi.waitFor(() => expect(useBring.getState().items[1]!.status).toBe('stays'));
    const { items } = useBring.getState();
    expect(bringCount(items)).toBe(1);
    expect(notesOf(items, [], false)).toMatchObject([{ title: expect.stringMatching(/^Bo stays on this /), line: 'WhatsApp can’t be connected in the cloud yet' }]);
    await runBring();
    expect(useBring.getState().items[1]).toMatchObject({ status: 'stays', why: 'WhatsApp can’t be connected in the cloud yet' });
    expect(h.local.mock.calls.filter(([, p]) => JSON.stringify(p ?? {}).includes('"bo"'))).toEqual([]);
  });
  it('comes where the cloud takes it', async () => {
    h.messengers = ['telegram', 'whatsapp'];
    await readBring();
    await vi.waitFor(() => expect(h.asked).toHaveBeenCalled());
    expect(useBring.getState().items[1]!.status).toBe('waiting');
  });
});
