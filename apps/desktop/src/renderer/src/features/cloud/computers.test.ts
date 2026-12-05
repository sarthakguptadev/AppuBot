/**
 * The computers to switch between (the sidebar's rail and Home draw the same list): which ones, which is on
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

  it('leaves this Mac out while Only in the cloud holds', async () => {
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
