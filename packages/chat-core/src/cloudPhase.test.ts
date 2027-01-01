import { describe, expect, it } from 'vitest';
import type { CloudAccountView, CloudComputer, CloudSubscription, CloudTeamView, CloudWorkspaceView } from '@appubot/protocol';
import {
  EXTRA_COMPUTERS_MAX, cloudPhase, computerAsView, extraComputers, firstComputerName, hasComputer, heldComputers, launchCloud, launchComputer, mayAddComputer, onBrain, ownCloudPaused, ownCloudState, planAlone, planPaused,
  savedCloudComputer, teamAsView, viewOfSlot, workingClouds,
} from './cloudPhase';

const NOW = Date.UTC(2026, 10, 15);
const DAY = 86_400_000;

const sub = (o: Partial<CloudSubscription> = {}): CloudSubscription => ({
  status: 'active', plan: 'pro', interval: 'monthly', periodStart: NOW - DAY, periodEnd: NOW + 29 * DAY, cancelAtPeriodEnd: false, ...o,
});
const computer = (state: CloudComputer['state'] = 'asleep'): CloudComputer => ({
  state, noticeSeq: 0,
  computer: { id: 'i1', region: 'us', publicUrl: 'https://x.agent37.app', hostName: 'Sarthak’s Cloud Computer', recentWakes: [] },
});
/** someone signed in with a plan of their own whose computer is in `state` */
function view(o: { state?: CloudComputer['state'] | 'none'; sub?: Partial<CloudSubscription> | null; status?: 'active' | 'ended'; teams?: CloudTeamView[]; signedIn?: boolean } = {}): CloudAccountView {
  const state = o.state ?? 'asleep';
  return {
    signedIn: o.signedIn ?? true, paired: true,
    account: {
      id: 'acc', email: 'a@b.co', createdAt: 0, signupsOpen: true,
      ...(o.status ? { status: o.status } : {}),
      ...(o.sub === null ? {} : { subscription: sub(o.sub ?? {}) }),
    },
    ...(state === 'none' ? {} : { computer: computer(state) }),
    ...(o.teams ? { teams: o.teams } : {}),
  };
}
const team = (id: string, state: CloudComputer['state'] | 'none' = 'running', s: Partial<CloudSubscription> = {}): CloudTeamView => ({
  team: { id, name: id, role: 'member', members: 3, used: 3, minMembers: 2, maxMembers: 5, people: [], canManage: false, subscription: sub({ plan: 'team', ...s }) },
  ...(state === 'none' ? {} : { computer: computer(state) }),
  paired: false,
});
/** no plan of their own, on a team */
const teamOnly = (...teams: CloudTeamView[]): CloudAccountView => view({ state: 'none', sub: null, teams });

describe('workingClouds', () => {
  it('lists the person’s own computer first, then each team’s that can work', () => {
    expect(workingClouds(view({ teams: [team('acme'), team('beta', 'on-hold')] }))).toEqual([{}, { team: 'acme' }]);
    expect(workingClouds(teamOnly(team('acme')))).toEqual([{ team: 'acme' }]);
  });

  it('counts an asleep, stopped, ending or past-due computer: a message wakes it', () => {
    for (const state of ['asleep', 'running', 'stopped', 'waking'] as const) expect(workingClouds(view({ state }))).toEqual([{}]);
    expect(workingClouds(view({ sub: { cancelAtPeriodEnd: true } }))).toEqual([{}]);
    expect(workingClouds(view({ sub: { status: 'past_due' } }))).toEqual([{}]);
  });

  it('leaves out one that can’t work: on hold, kept-until, suspended, being set up, gone, signed out', () => {
    expect(workingClouds(view({ sub: { status: 'on_hold' } }))).toEqual([]);
    expect(workingClouds(view({ state: 'on-hold' }))).toEqual([]);
    expect(workingClouds(view({ state: 'export-only' }))).toEqual([]);
    expect(workingClouds(view({ state: 'suspended' }))).toEqual([]);
    expect(workingClouds(view({ state: 'provisioning' }))).toEqual([]);
    expect(workingClouds(view({ state: 'failed' }))).toEqual([]);
    expect(workingClouds(view({ state: 'none', sub: null, status: 'ended' }))).toEqual([]);
    expect(workingClouds(view({ signedIn: false }))).toEqual([]);
    expect(workingClouds(null)).toEqual([]);
    expect(workingClouds(teamOnly(team('acme', 'none')))).toEqual([]);
  });
});

describe('a plan with no computer', () => {
  const on = (s: Partial<CloudSubscription> = {}, more: object = {}) => cloudPhase({ ...view({ state: 'none', sub: s }), brain: true, ...more }, NOW);
  it('is the plan it is while its bots run in the cloud itself', () => {
    expect(on()).toBe('running');
    expect(on({ cancelAtPeriodEnd: true })).toBe('ending');
    expect(on({ status: 'past_due' })).toBe('past-due');
    expect(cloudPhase({ ...view({ state: 'none', sub: null }), brain: true }, NOW)).toBe('no-plan');
    expect(cloudPhase(teamAsView(view(), { ...team('acme', 'none'), brain: true }), NOW)).toBe('running');
  });
  it('says a payment on hold, which stops them, and has no computer to open', () => {
    const held = view({ state: 'none', sub: { status: 'on_hold' } });
    expect(cloudPhase(held, NOW)).toBe('on-hold');
    expect(workingClouds(held)).toEqual([]);
    expect(hasComputer(held)).toBe(false);
  });
  it('is none yet where a computer is still to be made', () => { expect(cloudPhase(view({ state: 'none' }), NOW)).toBe('no-plan'); });
});

describe('a plan with no computer, paused by its payment or its end', () => {
  const held = view({ state: 'none', sub: { status: 'on_hold' } });
  const ended = { ...view({ state: 'none', sub: null, status: 'ended' }), account: { ...view({ sub: null, status: 'ended' }).account!, exportUntil: NOW + DAY } };
  it('is known by its plan, never where a computer stands behind it', () => {
    expect(planPaused(held, NOW)).toBe('on-hold');
    expect(planPaused(ended, NOW)).toBe('export-only');
    expect(planPaused(ended, NOW + 2 * DAY)).toBeNull();
    for (const v of [view({ state: 'on-hold', sub: { status: 'on_hold' } }), view({ state: 'export-only' }), view({ state: 'none' }), view({ state: 'none', sub: null }), { ...held, signedIn: false }, null]) expect(planPaused(v, NOW)).toBeNull();
  });
  it('still opens as the person’s own cloud, to say so, and keeps its saved chats', () => {
    expect(onBrain(held)).toBe(true);
    expect(onBrain(view({ state: 'on-hold', sub: { status: 'on_hold' } }))).toBe(false);
    expect(launchCloud(held, null, { web: true, wire: onBrain(held) })).toEqual({});
    expect(launchCloud(held, 'cloud', { web: false, wire: onBrain(held) })).toEqual({});
    expect(ownCloudState(held)).toBe('running');
    expect(ownCloudState({ ...view({ state: 'none' }), brain: true })).toBe('running');
    expect(ownCloudState(view({ state: 'none' }))).toBeNull();
    expect(ownCloudState(view({ state: 'on-hold' }))).toBe('on-hold');
  });
  it('a computer on hold opens to say so too, once paired with this app and with nothing else to work on', () => {
    const onHold = view({ state: 'on-hold', sub: { status: 'on_hold' } });
    expect(ownCloudPaused(onHold, NOW)).toBe('on-hold');
    expect(ownCloudPaused(held, NOW)).toBe('on-hold');
    expect(ownCloudPaused(ended, NOW)).toBe('export-only');
    for (const v of [view(), view({ sub: { status: 'past_due' } }), view({ state: 'export-only' }), view({ state: 'suspended' }), { ...onHold, brain: true }, { ...onHold, signedIn: false }, null]) expect(ownCloudPaused(v, NOW)).toBeNull();
    expect(launchCloud(onHold, null, { web: true, wire: false })).toEqual({});
    expect(launchCloud(onHold, 'cloud', { web: false, wire: false })).toEqual({});
    expect(launchCloud(onHold, 'local', { web: false, wire: false })).toBeNull();
    expect(launchCloud({ ...onHold, paired: false }, null, { web: true, wire: false })).toBeNull();
    expect(launchCloud({ ...onHold, teams: [team('acme', 'running')] }, 'cloud', { web: true, wire: false })).toEqual({ team: 'acme' });
    expect(launchCloud(view({ state: 'export-only' }), null, { web: true, wire: false })).toBeNull();
  });
  it('is the plan alone, whatever its payment says', () => {
    expect(planAlone(held)).toBe(true);
    expect(planAlone(view())).toBe(false);
    expect(planAlone(view({ state: 'none', sub: null }))).toBe(false);
  });
});

describe('launchCloud, with the person’s own cloud and a shared plan’s both the brain', () => {
  const view = (plan: boolean, more: object = {}) => ({ signedIn: true, paired: false, brain: true, account: { id: 'acc', ...(plan ? { subscription: { status: 'active', plan: 'pro' } } : {}) }, teams: [{ team: { id: 'sam', name: 'Sam' }, paired: false, brain: true }], ...more }) as never;
  const app = { web: false, wire: true };
  const web = { web: true, wire: true };

  it('opens the one used last; else that of their own plan; else the shared one', () => {
    for (const o of [app, web]) {
      expect(launchCloud(view(true), 'cloud:sam', o)).toEqual({ team: 'sam' });
      expect(launchCloud(view(false), 'cloud', o)).toEqual({});
      expect(launchCloud(view(true), null, o)).toEqual({});
      expect(launchCloud(view(false), null, o)).toEqual({ team: 'sam' });
      expect(launchCloud(view(false, { brain: undefined }), 'cloud', { ...o, wire: false })).toEqual({ team: 'sam' });
    }
  });

  it('never opens the shared one in place of their own while that is still being asked', () => {
    expect(launchCloud(view(true), null, { web: false, wire: false })).toBeNull();
  });

  it('their own alone: the web app always opens on it, the desktop app when it was used last', () => {
    const alone = view(false, { teams: [] });
    expect(launchCloud(alone, null, web)).toEqual({});
    expect(launchCloud(alone, 'cloud', app)).toEqual({});
    expect(launchCloud(alone, null, app)).toBeNull();
  });
});

describe('launchCloud, with the new cloud and one of today’s computers still there', () => {
  const both = { ...view({ state: 'running' }), brain: true };
  it('the desktop app never opens on that computer: on their cloud where it was used last, else on this computer', () => {
    expect(launchCloud(both, null, { web: false, wire: false })).toBeNull();
    expect(launchCloud(both, 'cloud', { web: false, wire: false })).toBeNull();
    expect(launchCloud(both, null, { web: false, wire: true })).toBeNull();
    expect(launchCloud(both, 'cloud', { web: false, wire: true })).toEqual({});
    expect(launchCloud(view({ state: 'running' }), null, { web: false, wire: false })).toEqual({});
    expect(launchCloud(both, null, { web: true, wire: true })).toEqual({});
  });
});

describe('launchComputer', () => {
  it('reads the computer kept as used last', () => {
    expect(savedCloudComputer('cloud')).toEqual({});
    expect(savedCloudComputer('cloud:team_acme')).toEqual({ team: 'team_acme' });
    expect(savedCloudComputer('cloud:')).toBeNull();
    expect(savedCloudComputer('local')).toBeNull();
    expect(savedCloudComputer(null)).toBeNull();
  });

  it('opens on the cloud computer used last while it can work', () => {
    expect(launchComputer('cloud', [{}])).toEqual({});
    expect(launchComputer('cloud:acme', [{}, { team: 'acme' }])).toEqual({ team: 'acme' });
  });

  it('opens on a cloud computer whenever one can work, whatever was on screen last: the person’s own first', () => {
    expect(launchComputer('local', [{}])).toEqual({});
    expect(launchComputer(null, [{}, { team: 'acme' }])).toEqual({});
    expect(launchComputer('local', [{}, { team: 'acme' }])).toEqual({});
    expect(launchComputer(null, [{ team: 'acme' }])).toEqual({ team: 'acme' });
    // the team left since: their own instead
    expect(launchComputer('cloud:acme', [{}])).toEqual({});
    expect(launchComputer('cloud:gone', [{}])).toEqual({});
  });

  it('stays on this computer when no cloud computer can work', () => {
    expect(launchComputer('cloud', [])).toBeNull();
    expect(launchComputer('local', [])).toBeNull();
  });
});

describe('more computers of the person’s own', () => {
  /** one more computer as the account lists it */
  const extra = (id: string, o: { state?: CloudComputer['state'] | 'none'; status?: CloudWorkspaceView['status']; kind?: string; name?: string } = {}): CloudWorkspaceView => ({
    id, name: o.name ?? `Computer ${id}`, kind: o.kind ?? 'cloud', status: o.status ?? 'active', plan: 'starter', interval: 'monthly',
    subscription: sub({ plan: 'starter', ...(o.status === 'on_hold' ? { status: 'on_hold' as const } : {}) }),
    ...(o.state === 'none' ? {} : { computer: { ...computer(o.state ?? 'asleep'), computer: { ...computer().computer!, hostName: o.name ?? `Computer ${id}` } } }),
    paired: false,
  });
  const withExtras = (computers: CloudWorkspaceView[] | undefined, o: Parameters<typeof view>[0] & { accountStatus?: NonNullable<CloudAccountView['account']>['status']; name?: string } = {}): CloudAccountView => {
    const v = view(o);
    return { ...v, account: { ...v.account!, status: o.accountStatus ?? 'active', ...(o.name ? { name: o.name } : {}) }, ...(computers ? { computers } : {}) };
  };

  it('lists the ones AppuBot hosts and leaves out a kind it doesn’t know; none where the account lists none', () => {
    const v = withExtras([extra('ws_1'), extra('srv_1', { kind: 'server' }), extra('ws_2')]);
    expect(extraComputers(v).map((c) => c.id)).toEqual(['ws_1', 'ws_2']);
    expect(extraComputers(withExtras(undefined))).toEqual([]);
    expect(extraComputers({ ...v, signedIn: false })).toEqual([]);
    expect(extraComputers(null)).toEqual([]);
  });

  it('reads each as an account view of its own: its plan, its state, its pairing', () => {
    const v = withExtras([extra('ws_1', { state: 'running' }), extra('ws_2', { state: 'on-hold', status: 'on_hold' })]);
    const one = computerAsView(v, v.computers![0]!);
    expect(one).toMatchObject({ signedIn: true, paired: false, account: { id: 'ws_1', status: 'active', plan: 'starter', subscription: { plan: 'starter' } }, computer: { state: 'running' } });
    expect(cloudPhase(one)).toBe('running');
    expect(cloudPhase(viewOfSlot(v, 'c:ws_2'))).toBe('on-hold');
    // a team's id reads the team; no slot, or one the account doesn't list, the account itself
    const withTeam = { ...v, teams: [team('acme', 'on-hold', { status: 'on_hold' })] };
    expect(viewOfSlot(withTeam, 'acme')?.account?.subscription?.plan).toBe('team');
    expect(viewOfSlot(v, undefined)).toBe(v);
    expect(viewOfSlot(v, 'c:gone')).toBe(v);
    expect(viewOfSlot(null, 'c:ws_1')).toBeNull();
  });

  it('works on them after the person’s first and before a team’s', () => {
    const v = { ...withExtras([extra('ws_1'), extra('ws_2', { state: 'on-hold', status: 'on_hold' }), extra('ws_3', { state: 'provisioning' }), extra('srv', { kind: 'server' })]), teams: [team('acme')] };
    expect(workingClouds(v)).toEqual([{}, { team: 'c:ws_1' }, { team: 'acme' }]);
    expect(launchComputer('cloud:c:ws_1', workingClouds(v))).toEqual({ team: 'c:ws_1' });
    expect(savedCloudComputer('cloud:c:ws_1')).toEqual({ team: 'c:ws_1' });
    expect(savedCloudComputer('server:srv_1')).toEqual({ team: 's:srv_1' });
    expect(savedCloudComputer('server:')).toBeNull();
  });

  it('names the first computer by the name it was given only where the account lists more computers', () => {
    const named = withExtras([], { name: 'Sarthak Gupta' });
    expect(firstComputerName(named)).toBe('Sarthak’s Cloud Computer');
    const renamed = { ...named, computer: { ...named.computer!, computer: { ...named.computer!.computer!, hostName: 'Work box' } } };
    expect(firstComputerName(renamed)).toBe('Work box');
    // set up before the person had a name
    const nameless = { ...named, computer: { ...named.computer!, computer: { ...named.computer!.computer!, hostName: 'My Cloud Computer' } } };
    expect(firstComputerName(nameless)).toBe('Sarthak’s Cloud Computer');
    // the account lists none: as before, whatever its host is called
    const { computers: _none, ...before } = renamed;
    expect(firstComputerName(before)).toBe('Sarthak’s Cloud Computer');
    expect(firstComputerName(null)).toBe('My Cloud Computer');
  });

  it('offers one more only where the account lists them, the person’s own plan is live and they hold fewer than the most', () => {
    expect(mayAddComputer(withExtras([]))).toBe(true);
    expect(mayAddComputer(withExtras([extra('ws_1')], { accountStatus: 'cancelling' }))).toBe(true);
    expect(mayAddComputer(withExtras([extra('ws_1')], { accountStatus: 'past_due' }))).toBe(true);
    // the account lists none
    expect(mayAddComputer(withExtras(undefined))).toBe(false);
    // no live plan of their own, on hold, paused
    for (const accountStatus of ['on_hold', 'suspended', 'ended'] as const) expect(mayAddComputer(withExtras([], { accountStatus }))).toBe(false);
    expect(mayAddComputer({ ...withExtras([]), signedIn: false })).toBe(false);
    expect(mayAddComputer(null)).toBe(false);
    // its plan starts computers for its bots itself
    expect(mayAddComputer({ ...withExtras([]), brain: true })).toBe(false);
    // the most a person may hold
    const full = withExtras(Array.from({ length: EXTRA_COMPUTERS_MAX }, (_, i) => extra(`ws_${i}`)));
    expect(heldComputers(full)).toBe(5);
    expect(mayAddComputer(full)).toBe(false);
    // one that ended frees its place; one on hold keeps it
    const ended = withExtras([...full.computers!.slice(1), extra('ws_x', { status: 'ended' })]);
    expect(heldComputers(ended)).toBe(4);
    expect(mayAddComputer(ended)).toBe(true);
    expect(heldComputers(withExtras([extra('ws_1', { status: 'on_hold' })]))).toBe(1);
    // the backend said two is the most: none is offered until they hold fewer
    const two = withExtras([extra('ws_1'), extra('ws_2')]);
    expect(mayAddComputer(two, 2)).toBe(false);
    expect(mayAddComputer(withExtras([extra('ws_1')]), 2)).toBe(true);
  });
});
