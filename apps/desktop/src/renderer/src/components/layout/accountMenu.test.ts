import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CloudAccountView, CloudComputer, CloudPlanId, CloudSubscription, CloudTeamView, CloudWorkPlanId } from '@appubot/protocol';
import { accountPlan } from './accountMenu';

const NOW = Date.now();
const DAY = 86_400_000;
const sub = (plan: CloudPlanId): CloudSubscription => ({ status: 'active', plan, interval: 'monthly', periodStart: NOW - DAY, periodEnd: NOW + 29 * DAY, cancelAtPeriodEnd: false });
const computer: CloudComputer = { state: 'asleep', noticeSeq: 0, computer: { id: 'i1', region: 'us', publicUrl: 'https://x.agent37.app', hostName: 'Cloud', recentWakes: [] } };
const team = (id: string, plan: CloudWorkPlanId | undefined, canManage: boolean): CloudTeamView => ({
  team: { id, name: id, role: canManage ? 'admin' : 'member', members: 3, used: 3, minMembers: 2, maxMembers: 5, people: [], canManage, ...(plan ? { plan } : {}) },
  computer, paired: false,
});
function view(o: { plan?: CloudPlanId; teams?: CloudTeamView[]; signedIn?: boolean } = {}): CloudAccountView {
  return {
    signedIn: o.signedIn ?? true, paired: true,
    account: { id: 'acc', email: 'a@b.co', createdAt: 0, signupsOpen: true, ...(o.plan ? { plan: o.plan, status: 'active' as const, subscription: sub(o.plan) } : {}) },
    ...(o.plan ? { computer } : {}),
    ...(o.teams ? { teams: o.teams } : {}),
  };
}

describe('the account menu’s plan', () => {
  it('names your plan and offers the next one', () => {
    expect(accountPlan(view({ plan: 'pro' }))).toEqual({ name: 'Pro', upgrade: 'personal', inviteTeam: null });
  });

  it('says Free when there is no plan, and Upgrade opens the plans', () => {
    expect(accountPlan(view())).toEqual({ name: 'Free', upgrade: 'personal', inviteTeam: null });
    expect(accountPlan(null)).toMatchObject({ name: 'Free', upgrade: 'personal' });
  });

  it('hides Upgrade on the top plan of each kind', () => {
    expect(accountPlan(view({ plan: 'ultra' })).upgrade).toBeNull();
    expect(accountPlan(view({ teams: [team('acme', 'scale', true)] })).upgrade).toBeNull();
  });

  it('offers Invite teammates only on a Work plan you run', () => {
    expect(accountPlan(view({ teams: [team('acme', 'team', true)] }))).toMatchObject({ name: 'Team', upgrade: 'work', inviteTeam: 'acme' });
    expect(accountPlan(view({ teams: [team('acme', 'team', false)] }))).toMatchObject({ name: 'Team', upgrade: null, inviteTeam: null });
    expect(accountPlan(view({ teams: [team('acme', undefined, true)] })).inviteTeam).toBeNull();
    expect(accountPlan(view({ plan: 'max', teams: [team('beta', 'business', true)] }))).toMatchObject({ name: 'Max', upgrade: 'personal', inviteTeam: 'beta' });
  });
});

describe('the account row', () => {
  const row = () => {
    const src = readFileSync(join(__dirname, 'Rail.tsx'), 'utf8');
    const from = src.indexOf('function AccountButton');
    expect(from).toBeGreaterThan(-1);
    return src.slice(from, src.indexOf('export function Rail'));
  };

  it('wears Connect apps\' fill and edge, at rest, under the pointer and while its menu is open', () => {
    expect(row()).toContain("RAISED, p['aria-expanded'] && RAISED_ON)");
  });

  it('names the person in its tooltip, with no name beside the picture', () => {
    expect(row()).toContain("<Tooltip label={name ?? t('common.settings')} side=\"right\" always>");
    expect(row()).not.toMatch(/truncate text-copy/);
  });

  it('draws the picture at Connect apps\' height, level with it, with its edge', () => {
    const src = readFileSync(join(__dirname, 'Sidebar.tsx'), 'utf8');
    const pill = /no-drag flex h-\[(\d+)px\] min-w-0 flex-1/.exec(src)?.[1];
    expect(pill).toBeTruthy();
    expect(row()).toContain(`relative grid size-[${pill}px] shrink-0`);
    expect(row()).toContain(`size={${pill}}`);
    expect(row()).toContain('ab-edge pointer-events-none absolute inset-0 rounded-full');
  });
});
