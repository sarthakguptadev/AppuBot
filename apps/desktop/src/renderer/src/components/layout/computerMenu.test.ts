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

  it('keeps the two kinds of card apart', () => {
    expect(planCardTarget()).not.toBe(planCardTarget('team_acme'));
    expect(planCardTarget('team_acme')).toContain('team_acme');
  });
});
