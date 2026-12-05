import { describe, expect, it } from 'vitest';
import type { CloudAccountView, CloudComputer, CloudSubscription, CloudTeamView, CloudWorkspaceView } from '@appubot/protocol';
import {
  EXTRA_COMPUTERS_MAX, cloudOnlyInEffect, cloudOnlyOffered, cloudPhase, computerAsView, extraComputers, firstComputerName, heldComputers, launchComputer, listsThisComputer, mayAddComputer,
  savedCloudComputer, viewOfSlot, workingClouds, type CloudOnlyState,
} from './cloudOnly';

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

describe('the choice', () => {
  const usable = [{}];
  it('is offered only to someone with a cloud computer that can work, or while it is on', () => {
    expect(cloudOnlyOffered({ chosen: false, usable })).toBe(true);
    expect(cloudOnlyOffered({ chosen: false, usable: [] })).toBe(false);
    // on, with the plan ended since: still shown, so it can be turned off
    expect(cloudOnlyOffered({ chosen: true, usable: [] })).toBe(true);
    // never on an AppuBot computer itself
    expect(cloudOnlyOffered({ chosen: true, usable, cloud: true })).toBe(false);
  });

  it('holds only while chosen and a cloud computer can work, so nobody is locked out of this computer', () => {
    expect(cloudOnlyInEffect({ chosen: true, usable })).toBe(true);
    expect(cloudOnlyInEffect({ chosen: false, usable })).toBe(false);
    // signed out, the plan ended or on hold, the team left: this computer works again by itself
    expect(cloudOnlyInEffect({ chosen: true, usable: [] })).toBe(false);
    expect(cloudOnlyInEffect({ chosen: true, usable: workingClouds(view({ sub: { status: 'on_hold' } })) })).toBe(false);
    expect(cloudOnlyInEffect({ chosen: true, usable: workingClouds(view({ signedIn: false })) })).toBe(false);
    expect(cloudOnlyInEffect({ chosen: true, usable, cloud: true })).toBe(false);
  });
});

describe('listsThisComputer', () => {
  it('leaves this computer out of the switchers only while the choice holds and the cloud answers', () => {
    expect(listsThisComputer({ inEffect: false, onThis: false, late: false })).toBe(true);
    expect(listsThisComputer({ inEffect: true, onThis: false, late: false })).toBe(false);
    // on screen (the cloud was out of reach and the person came back here): still listed, with its check
    expect(listsThisComputer({ inEffect: true, onThis: true, late: false })).toBe(true);
    // the cloud computer on screen can't be reached for a while: this one is the way out
    expect(listsThisComputer({ inEffect: true, onThis: false, late: true })).toBe(true);
  });
});

describe('launchComputer', () => {
  const s = (chosen: boolean, usable: CloudOnlyState['usable']): CloudOnlyState => ({ chosen, usable });
  it('reads the computer kept as used last', () => {
    expect(savedCloudComputer('cloud')).toEqual({});
    expect(savedCloudComputer('cloud:team_acme')).toEqual({ team: 'team_acme' });
    expect(savedCloudComputer('cloud:')).toBeNull();
    expect(savedCloudComputer('local')).toBeNull();
    expect(savedCloudComputer(null)).toBeNull();
  });

  it('opens on the cloud computer used last while it can work', () => {
    expect(launchComputer('cloud', s(false, [{}]))).toEqual({});
    expect(launchComputer('cloud:acme', s(false, [{}, { team: 'acme' }]))).toEqual({ team: 'acme' });
  });

  it('opens on a cloud computer whenever one can work, whatever was on screen last: the person’s own first', () => {
    expect(launchComputer('local', s(false, [{}]))).toEqual({});
    expect(launchComputer(null, s(false, [{}, { team: 'acme' }]))).toEqual({});
    expect(launchComputer('local', s(true, [{}, { team: 'acme' }]))).toEqual({});
    expect(launchComputer(null, s(true, [{ team: 'acme' }]))).toEqual({ team: 'acme' });
    // the team left since: their own instead
    expect(launchComputer('cloud:acme', s(false, [{}]))).toEqual({});
    expect(launchComputer('cloud:gone', s(true, [{}]))).toEqual({});
  });

  it('stays on this computer when no cloud computer can work', () => {
    expect(launchComputer('cloud', s(true, []))).toBeNull();
    expect(launchComputer('local', s(false, []))).toBeNull();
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
    expect(launchComputer('cloud:c:ws_1', { chosen: false, usable: workingClouds(v) })).toEqual({ team: 'c:ws_1' });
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
