/**
 * The computers to switch between (the sidebar's rail draws them): which ones, which is on
 * screen, and that picking one makes the one switch every picker goes through.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudAccountView } from '@appubot/protocol';

const switchComputer = vi.fn(async () => {});
vi.mock('./cloudClient', async (orig) => ({ ...(await orig<object>()), switchComputer: (...a: unknown[]) => switchComputer(...(a as [])) }));

const { computerList, pickComputer } = await import('./computers');
/** a fresh mock account (the mock keeps its team between calls) */
const mockCloudView = async (state: Parameters<typeof import('../../dev/mockCloud').mockCloudView>[0]): Promise<CloudAccountView> => {
  vi.resetModules();
  return (await import('../../dev/mockCloud')).mockCloudView(state);
};

const base = { supported: true, team: undefined, macName: 'Test Mac', listsMac: true } as const;
const withTeamState = (v: CloudAccountView, state: string): CloudAccountView => ({
  ...v, teams: v.teams!.map((t) => ({ ...t, computer: t.computer && { ...t.computer, state } })) as CloudAccountView['teams'],
});

describe('computerList', () => {
  beforeEach(() => switchComputer.mockClear());

  it('lists this Mac, the person\'s own cloud computer and a team\'s, in that order, with the one on screen current', async () => {
    const view = await mockCloudView('personal-team');
    const { computers, canAdd } = computerList({ ...base, view, computer: 'cloud' });
    expect(computers.map((c) => c.key)).toEqual(['local', 'cloud', 'cloud:team_acme']);
    expect(computers.map((c) => c.current)).toEqual([false, true, false]);
    expect(computers[0]!.name).toBe('Test Mac');
    expect(canAdd).toBe(false);
  });

  it('marks this Mac current while it is on screen, and a team\'s computer while that one is', async () => {
    const view = await mockCloudView('personal-team');
    expect(computerList({ ...base, view, computer: 'local' }).computers.filter((c) => c.current).map((c) => c.key)).toEqual(['local']);
    expect(computerList({ ...base, view, computer: 'cloud', team: 'team_acme' }).computers.filter((c) => c.current).map((c) => c.key)).toEqual(['cloud:team_acme']);
  });

  it('flags a suspended team computer', async () => {
    const view = withTeamState(await mockCloudView('personal-team'), 'suspended');
    const team = computerList({ ...base, view, computer: 'cloud' }).computers.find((c) => c.team === 'team_acme');
    expect(team?.warn).toBe(true);
  });

  it('offers Add a cloud computer without a plan of their own, and only this Mac', async () => {
    const { computers, canAdd } = computerList({ ...base, view: await mockCloudView('no-plan'), computer: 'local' });
    expect(computers.map((c) => c.key)).toEqual(['local']);
    expect(canAdd).toBe(true);
  });

  it('leaves this computer out where it isn\'t listed (the web build on a cloud computer)', async () => {
    const { computers } = computerList({ ...base, listsMac: false, view: await mockCloudView('running'), computer: 'cloud' });
    expect(computers.map((c) => c.key)).toEqual(['cloud']);
  });

  it('shows the person\'s own computer greyed while it is being set up', async () => {
    const { computers, canAdd } = computerList({ ...base, view: await mockCloudView('provisioning'), computer: 'local' });
    expect(computers.find((c) => c.key === 'cloud')?.pending).toBe(true);
    expect(canAdd).toBe(false);
  });

  it('gives each computer a short name for a narrow label: this computer\'s own word, "Cloud", a team\'s bare name', async () => {
    const { computers } = computerList({ ...base, macShort: 'This Mac', view: await mockCloudView('personal-team'), computer: 'local' });
    expect(computers.map((c) => c.short)).toEqual(['This Mac', 'Cloud', 'Acme']);
    // the whole names stay as they were (the rail's tooltips)
    expect(computers.map((c) => c.name)).toEqual(['Test Mac', expect.stringMatching(/Cloud Computer$/), 'Acme Cloud Computer']);
    expect(computerList({ ...base, view: await mockCloudView('no-plan'), computer: 'local' }).computers[0]!.short).toBe('Test Mac');
    expect(computerList({ ...base, view: await mockCloudView('provisioning'), computer: 'local' }).computers.find((c) => c.pending)?.short).toBe('Cloud');
  });

  it('the person’s own cloud, where their bots have no computer of their own, is AppuBot Cloud, or Cloud where there is little room', () => {
    const view = { signedIn: true, paired: false, brain: true, brainWire: true } as never;
    const { computers } = computerList({ ...base, view, computer: 'local' });
    expect(computers.map((c) => [c.key, c.name, c.short])).toEqual([['local', 'Test Mac', 'Test Mac'], ['cloud', 'AppuBot Cloud', 'Cloud']]);
  });

  it('marks the computers off screen that have a bot waiting, never the one on screen or one being set up', async () => {
    const view = await mockCloudView('personal-team');
    const needs = { local: true, cloud: true, 'cloud:team_acme': true } as const;
    expect(computerList({ ...base, view, computer: 'cloud', needs }).computers.map((c) => c.needs)).toEqual([true, false, true]);
    expect(computerList({ ...base, view, computer: 'local', needs }).computers.map((c) => c.needs)).toEqual([false, true, true]);
    expect(computerList({ ...base, view, computer: 'local' }).computers.map((c) => c.needs)).toEqual([false, false, false]);
    expect(computerList({ ...base, view: await mockCloudView('provisioning'), computer: 'local', needs }).computers.find((c) => c.pending)?.needs).toBe(false);
  });

  it('lists nothing to add where the build has no cloud', async () => {
    const { computers, canAdd } = computerList({ ...base, supported: false, view: null, computer: 'local' });
    expect(computers.map((c) => c.key)).toEqual(['local']);
    expect(canAdd).toBe(false);
  });
});

describe('pickComputer', () => {
  beforeEach(() => switchComputer.mockClear());

  it('switches to this Mac, the person\'s own cloud computer or a team\'s through switchComputer', async () => {
    const { computers } = computerList({ ...base, view: await mockCloudView('personal-team'), computer: 'cloud' });
    for (const c of computers) pickComputer(c);
    expect(switchComputer.mock.calls).toEqual([['local', undefined], ['cloud', undefined], ['cloud', 'team_acme']]);
  });

  it('does nothing for a computer still being set up', async () => {
    const own = computerList({ ...base, view: await mockCloudView('provisioning'), computer: 'local' }).computers.find((c) => c.pending)!;
    pickComputer(own);
    expect(switchComputer).not.toHaveBeenCalled();
  });
});

describe('more computers of the person\'s own', () => {
  type Mock = import('../../dev/mockCloud').MockComputer;
  /** the mock account listing more computers of the person's own (none given: an account where they are sold and the person has none yet) */
  const withComputers = async (state: Parameters<typeof import('../../dev/mockCloud').mockCloudView>[0], list: Partial<Mock>[] = []): Promise<CloudAccountView> => {
    vi.resetModules();
    const m = await import('../../dev/mockCloud');
    return { ...m.mockCloudView(state), computers: list.map((c, i) => m.mockComputerView({ id: `ws_${i + 1}`, name: `Box ${i + 1}`, plan: 'starter', interval: 'monthly', phase: 'asleep', paired: true, ...c })) };
  };
  beforeEach(() => switchComputer.mockClear());

  it('lists each after the first cloud computer and before a team\'s, by its own key and name, and marks the one on screen', async () => {
    const view = await withComputers('personal-team', [{ name: 'Research' }, { name: 'Client work' }]);
    const { computers } = computerList({ ...base, macShort: 'This Mac', view, computer: 'cloud', team: 'c:ws_2' });
    expect(computers.map((c) => c.key)).toEqual(['local', 'cloud', 'cloud:c:ws_1', 'cloud:c:ws_2', 'cloud:team_acme']);
    expect(computers.map((c) => c.current)).toEqual([false, false, false, true, false]);
    expect(computers.slice(2, 4).map((c) => [c.kind, c.team, c.name, c.short, c.teamName])).toEqual([['cloud', 'c:ws_1', 'Research', 'Research', 'Research'], ['cloud', 'c:ws_2', 'Client work', 'Client work', 'Client work']]);
    // the first one is still the plain cloud, with no colour of its own
    expect(computers[1]!.teamName).toBeUndefined();
  });

  it('greys one that is being set up, flags one on hold, and leaves out a kind it doesn\'t know', async () => {
    const view = await withComputers('running', [{ phase: 'on-hold' }, { phase: 'provisioning', paired: false }]);
    const known = { ...view, computers: [...view.computers!, { id: 'srv_1', name: 'Home server', kind: 'server', paired: false }] };
    const { computers } = computerList({ ...base, view: known, computer: 'cloud' });
    expect(computers.map((c) => [c.key, c.warn, c.pending])).toEqual([['local', false, false], ['cloud', false, false], ['cloud:c:ws_1', true, false], ['cloud:c:ws_2', false, true]]);
    pickComputer(computers[3]!);
    expect(switchComputer).not.toHaveBeenCalled();
    pickComputer(computers[2]!);
    expect(switchComputer.mock.calls).toEqual([['cloud', 'c:ws_1']]);
  });

  it('marks one off screen that has a bot waiting, by its key', async () => {
    const view = await withComputers('running', [{}, {}]);
    const needs = { 'cloud:c:ws_1': true, 'cloud:c:ws_2': true } as const;
    expect(computerList({ ...base, view, computer: 'cloud', team: 'c:ws_1', needs }).computers.map((c) => c.needs)).toEqual([false, false, false, true]);
  });

  it('ends with Add a computer for a live plan of their own: not at the most, not on hold or paused, not without a plan', async () => {
    expect(computerList({ ...base, view: await withComputers('running'), computer: 'cloud' })).toMatchObject({ canAdd: false, canAddMore: true });
    expect(computerList({ ...base, view: await withComputers('ending', [{}]), computer: 'cloud' }).canAddMore).toBe(true);
    expect(computerList({ ...base, view: await withComputers('running', [{}, {}, {}, {}, {}]), computer: 'cloud' }).canAddMore).toBe(false);
    // the backend said two is the most
    expect(computerList({ ...base, view: await withComputers('running', [{}, {}]), computer: 'cloud', addRefusedAt: 2 }).canAddMore).toBe(false);
    expect(computerList({ ...base, view: await withComputers('running', [{}]), computer: 'cloud', addRefusedAt: 2 }).canAddMore).toBe(true);
    for (const state of ['on-hold', 'suspended', 'export-only'] as const) expect(computerList({ ...base, view: await withComputers(state, [{}]), computer: 'local' }).canAddMore).toBe(false);
    // no plan of their own: Add a cloud computer, as before
    expect(computerList({ ...base, view: await withComputers('no-plan'), computer: 'local' })).toMatchObject({ canAdd: true, canAddMore: false });
    expect(computerList({ ...base, supported: false, view: await withComputers('running'), computer: 'local' }).canAddMore).toBe(false);
  });

  it('is the list as it was while the account lists none', async () => {
    for (const state of ['running', 'personal-team', 'no-plan', 'provisioning', 'on-hold', 'team-admin'] as const) {
      const view = await mockCloudView(state);
      expect('computers' in view).toBe(false);
      const list = computerList({ ...base, view, computer: 'local' });
      expect(list.canAddMore).toBe(false);
      expect(list.computers.every((c) => !c.key.startsWith('cloud:c:'))).toBe(true);
    }
    // the first computer goes by the account's name, whatever its host is called
    const view = await mockCloudView('running');
    expect(computerList({ ...base, view, computer: 'local' }).computers[1]).toMatchObject({ key: 'cloud', name: 'My Cloud Computer', short: 'Cloud' });
  });
});
