/** The account button's menu by sign-in: what a person signed out can do (Sign in, Create account) and signed in. */
import { describe, expect, it, vi } from 'vitest';
import type { MenuItem, MenuItems } from '../ui/Menu';
import { accountMenuItems, type AccountMenu } from './accountMenu';

const labels = (items: MenuItems) => items.map((i) => (i === 'separator' ? '—' : i.label));
const find = (items: MenuItems, label: string) => items.find((i): i is MenuItem => i !== 'separator' && i.label === label);
const on = () => Object.fromEntries(['signIn', 'createAccount', 'account', 'billing', 'upgrade', 'invite', 'phone', 'chat', 'email', 'settings', 'logOut'].map((k) => [k, vi.fn()])) as unknown as AccountMenu['on'];
const menu = (over: Partial<AccountMenu>): AccountMenu => ({
  signedIn: false, supported: true, signingIn: false, plan: { name: 'Free', upgrade: 'personal', inviteTeam: null }, on: on(), ...over,
});

describe('the account menu, signed out', () => {
  it('starts with Sign in and Create account, and has no plan, Billing or Log out', () => {
    expect(labels(accountMenuItems(menu({})))).toEqual(['Sign in', 'Create account', '—', 'Get AppuBot for mobile', 'Support', 'Settings']);
  });

  it('opens the sign-in page on its Create account side', () => {
    const m = menu({});
    find(accountMenuItems(m), 'Create account')!.onSelect();
    expect(m.on.createAccount).toHaveBeenCalledOnce();
    find(accountMenuItems(m), 'Sign in')!.onSelect();
    expect(m.on.signIn).toHaveBeenCalledOnce();
  });

  it('says the sign-in can open again while the browser has it', () => {
    expect(labels(accountMenuItems(menu({ signingIn: true })))[0]).toBe('Open the sign-in again');
  });

  it('has no sign-in where this computer doesn’t sign in to AppuBot', () => {
    expect(labels(accountMenuItems(menu({ supported: false })))).toEqual(['Get AppuBot for mobile', 'Support', 'Settings']);
  });
});

describe('the account menu, signed in', () => {
  it('has the plan’s rows, the person and Billing, then the app’s, and Log out last', () => {
    const rows = accountMenuItems(menu({ signedIn: true, plan: { name: 'Pro', upgrade: 'personal', inviteTeam: 'team_1' }, who: { label: 'Sarthak' } }));
    expect(labels(rows)).toEqual(['Upgrade plan', 'Invite teammates', '—', 'Sarthak', 'Billing', '—', 'Get AppuBot for mobile', 'Support', 'Settings', '—', 'Log out']);
    expect(labels(rows)).not.toContain('Sign in');
  });

  it('opens on the person where there is nothing to upgrade, with no line above it', () => {
    const rows = labels(accountMenuItems(menu({ signedIn: true, plan: { name: 'Team', upgrade: null, inviteTeam: null } })));
    expect(rows.slice(0, 3)).toEqual(['Account', 'Billing', '—']);
  });

  it('shows Settings’ shortcut and Support’s two ways in', () => {
    const rows = accountMenuItems(menu({ signedIn: true }));
    expect(find(rows, 'Settings')?.shortcut).toMatch(/,$/);
    expect(find(rows, 'Support')?.items?.map((i) => i.label)).toEqual(['Chat with us', 'Email us']);
  });

  it('marks Support while a reply waits in the support chat', () => {
    expect(find(accountMenuItems(menu({ signedIn: true })), 'Support')).not.toHaveProperty('hint');
    expect(find(accountMenuItems(menu({ signedIn: true, supportUnread: 'dot' })), 'Support')?.hint).toBe('dot');
  });
});
