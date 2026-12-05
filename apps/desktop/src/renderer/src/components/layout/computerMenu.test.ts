/**
 * The menu under the computer's name in the sidebar's top strip: which rows a computer gets (Rename only for a team's
 * computer its manager is on, Plan only for a cloud computer, with its plan's name and its card in Billing).
 */
import { describe, expect, it, vi } from 'vitest';
import type { CloudAccountView } from '@appubot/protocol';
import { planCardTarget } from '../../features/settings/nav';
import { computerMenuRows } from './computerMenu';

/** a fresh mock account (the mock keeps its team between calls) */
const mockCloudView = async (state: Parameters<typeof import('../../dev/mockCloud').mockCloudView>[0]): Promise<CloudAccountView> => {
  vi.resetModules();
  return (await import('../../dev/mockCloud')).mockCloudView(state);
};

describe('computerMenuRows', () => {
  it('gives this Mac neither Rename nor Plan', async () => {
    expect(computerMenuRows({ kind: 'local' }, await mockCloudView('personal-team'))).toEqual({ rename: null, plan: null });
  });

  it('gives the person\'s own cloud computer its plan, landing on its card in Billing, and no Rename', async () => {
    const view = await mockCloudView('running');
    const rows = computerMenuRows({ kind: 'cloud' }, view);
    expect(rows.rename).toBeNull();
    expect(rows.plan).toEqual({ name: view.computer!.plan!.name, target: planCardTarget() });
    expect(rows.plan!.name).toBeTruthy();
  });

  it('gives a team\'s computer Rename for someone who manages the team, and the team\'s plan', async () => {
    const view = await mockCloudView('team-admin');
    const team = view.teams![0]!;
    const rows = computerMenuRows({ kind: 'cloud', team: team.team.id }, view);
    expect(rows.rename?.team.id).toBe(team.team.id);
    expect(rows.plan).toEqual({ name: 'Team', target: planCardTarget(team.team.id) });
  });

  it('leaves Rename out for a member who can\'t manage the team', async () => {
    const view = await mockCloudView('team-member');
    const team = view.teams![0]!;
    expect(team.team.canManage).toBe(false);
    const rows = computerMenuRows({ kind: 'cloud', team: team.team.id }, view);
    expect(rows.rename).toBeNull();
    expect(rows.plan?.target).toBe(planCardTarget(team.team.id));
  });

  it('offers nothing of the account while signed out or for a team that is gone', async () => {
    expect(computerMenuRows({ kind: 'cloud' }, await mockCloudView('signed-out'))).toEqual({ rename: null, plan: null });
    expect(computerMenuRows({ kind: 'cloud', team: 'team_gone' }, await mockCloudView('running'))).toEqual({ rename: null, plan: null });
  });

  describe('where the account lists more computers of the person\'s own', () => {
    const withComputers = async (state: Parameters<typeof import('../../dev/mockCloud').mockCloudView>[0], n: number): Promise<CloudAccountView> => {
      vi.resetModules();
      const m = await import('../../dev/mockCloud');
      return { ...m.mockCloudView(state), computers: Array.from({ length: n }, (_, i) => m.mockComputerView({ id: `ws_${i + 1}`, name: `Box ${i + 1}`, plan: 'starter', interval: 'monthly', phase: 'asleep', paired: true })) };
    };

    it('gives the first cloud computer Rename by the account\'s id, and Add a computer last', async () => {
      const mock = await withComputers('running', 0);
      // the name it goes by is the one its host has (a rename lands there)
      const view = { ...mock, computer: { ...mock.computer!, computer: { ...mock.computer!.computer!, hostName: 'Home' } } };
      const rows = computerMenuRows({ kind: 'cloud' }, view);
      expect(rows).toEqual({ rename: null, plan: { name: view.computer.plan!.name, target: planCardTarget() }, renameComputer: { id: view.account!.id, name: 'Home' }, add: true });
    });

    it('gives one more computer Rename by its own id, its own plan and its own card in Billing', async () => {
      const view = await withComputers('running', 2);
      const rows = computerMenuRows({ kind: 'cloud', team: 'c:ws_2' }, view);
      expect(rows).toEqual({ rename: null, plan: { name: 'Starter', target: planCardTarget('c:ws_2') }, renameComputer: { id: 'ws_2', name: 'Box 2' }, add: true });
      expect(planCardTarget('c:ws_2')).not.toBe(planCardTarget());
      expect(planCardTarget('c:ws_2')).not.toBe(planCardTarget('c:ws_1'));
    });

    it('leaves Add a computer out at the most, and while the person\'s own plan is on hold', async () => {
      expect(computerMenuRows({ kind: 'cloud' }, await withComputers('running', 5)).add).toBeUndefined();
      expect(computerMenuRows({ kind: 'cloud', team: 'c:ws_1' }, await withComputers('running', 2), 2).add).toBeUndefined();
      expect(computerMenuRows({ kind: 'cloud', team: 'c:ws_1' }, await withComputers('on-hold', 1)).add).toBeUndefined();
      // Rename stays
      expect(computerMenuRows({ kind: 'cloud', team: 'c:ws_1' }, await withComputers('on-hold', 1)).renameComputer).toEqual({ id: 'ws_1', name: 'Box 1' });
    });

    it('offers nothing for one the account no longer lists, and this Mac and a team\'s computer keep their rows', async () => {
      const view = await withComputers('personal-team', 1);
      expect(computerMenuRows({ kind: 'cloud', team: 'c:ws_gone' }, view)).toEqual({ rename: null, plan: null });
      expect(computerMenuRows({ kind: 'local' }, view)).toEqual({ rename: null, plan: null });
      const team = computerMenuRows({ kind: 'cloud', team: 'team_acme' }, view);
      expect(team.rename?.team.id).toBe('team_acme');
      expect(team.renameComputer).toBeUndefined();
    });
  });

  it('is the menu as it was while the account lists none: no Rename for the person\'s own computer, no Add a computer', async () => {
    const view = await mockCloudView('running');
    expect(Object.keys(computerMenuRows({ kind: 'cloud' }, view)).sort()).toEqual(['plan', 'rename']);
    expect(Object.keys(computerMenuRows({ kind: 'cloud', team: 'team_acme' }, await mockCloudView('personal-team'))).sort()).toEqual(['plan', 'rename']);
  });

  it('keeps the two kinds of card apart', () => {
    expect(planCardTarget()).not.toBe(planCardTarget('team_acme'));
    expect(planCardTarget('team_acme')).toContain('team_acme');
  });

  it('gives one of the person\'s servers Rename and Settings › Account, with no plan; nothing while servers are off', async () => {
    vi.resetModules();
    const m = await import('../../dev/mockCloud');
    const base = m.mockCloudView('running');
    const server = m.mockServerView({ id: 'srv_1', name: 'Hetzner box', hostName: 'hetzner', state: 'online', paired: true, specs: { cpu: 4, memoryMb: 8192, diskGb: 80, os: 'Ubuntu 24.04' } });
    const view = { ...base, computers: [server], servers: { slots: 2, used: 1 } };
    expect(computerMenuRows({ kind: 'cloud', team: 's:srv_1' }, view)).toEqual({ rename: null, plan: null, renameComputer: { id: 'srv_1', name: 'Hetzner box' }, settings: 'account' });
    expect(computerMenuRows({ kind: 'cloud', team: 's:srv_1' }, { ...view, servers: undefined })).toEqual({ rename: null, plan: null });
  });
});
