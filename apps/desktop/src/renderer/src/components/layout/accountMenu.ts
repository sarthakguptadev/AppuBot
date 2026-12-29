/**
 * What the account menu at the sidebar's foot knows about the plan (Sidebar's AccountButton): the plan's name, whether
 * Upgrade plan shows and on which kind of plan, and the team Invite teammates adds people to. How much is used isn't
 * in the menu (Settings › Usage shows it).
 */
import { CloudPersonalPlanId, type CloudAccountView, type CloudWorkPlanId } from '@appubot/protocol';
import { hasPersonalPlan, planName } from '../../features/cloud/cloudView';
import type { ReactNode } from 'react';
import { CircleArrowUp, CreditCard, Headset, LogIn, LogOut, Mail, MessageCircle, Settings, Smartphone, User, UserPlus } from '../ui/icons';
import type { MenuItem, MenuItems } from '../ui/Menu';
import { tidy } from '../ui/contextMenuEvents';
import { t } from '../../lib/i18n';
import { commandLabel } from '../../lib/keys';

/** the top plan of each kind: there is nothing to upgrade to from it */
const TOP_PERSONAL = CloudPersonalPlanId.options[CloudPersonalPlanId.options.length - 1];
export const TOP_WORK: CloudWorkPlanId = 'scale';

export interface AccountPlan {
  /** "Pro", "Team"; "Free" with no plan */
  name: string;
  /** the kind of plan Upgrade plan opens on; null on the top plan */
  upgrade: 'personal' | 'work' | null;
  /** the Work plan's team whose people you may invite; null otherwise */
  inviteTeam: string | null;
}

export function accountPlan(v: CloudAccountView | null | undefined): AccountPlan {
  const own = hasPersonalPlan(v) ? (v?.account?.subscription?.plan ?? v?.account?.plan) : undefined;
  const teams = v?.signedIn ? (v.teams ?? []).filter((t) => t.team.plan) : [];
  const admin = teams.find((t) => t.team.canManage);
  const team = admin ?? teams[0];
  const upgrade = own ? (own === TOP_PERSONAL ? null : 'personal')
    : team ? (team.team.plan === TOP_WORK || !team.team.canManage ? null : 'work')
    : 'personal';
  return {
    name: own ? planName(v, own) : team?.team.plan ? planName(v, team.team.plan) : t('nav.account.free'),
    upgrade,
    inviteTeam: admin?.team.id ?? null,
  };
}

export interface AccountMenu {
  /** signed in to AppuBot (its account, its plan) */
  signedIn: boolean;
  /** this window's computer signs in to AppuBot at all (false: no account rows) */
  supported: boolean;
  /** a sign-in is waiting for the browser */
  signingIn: boolean;
  plan: AccountPlan;
  /** the person, for the Account row: their name or email, and their picture */
  who?: { label: string; leading?: ReactNode };
  /** the dot on Support while a reply waits in the support chat */
  supportUnread?: ReactNode;
  on: {
    signIn: () => void; createAccount: () => void; account: () => void; billing: () => void; upgrade: () => void; invite: () => void;
    phone: () => void; chat: () => void; email: () => void; settings: () => void; logOut: () => void;
  };
}

/**
 * The account button's menu, by sign-in. Signed out: Sign in (Open the sign-in again while the browser has it) and
 * Create account first. Signed in: Upgrade plan and Invite teammates where they apply, then the person (Settings ›
 * Account) and Billing. Then, either way, AppuBot on your phone, Support (a chat with us or an email) and Settings;
 * Log out last, set apart.
 */
export function accountMenuItems(a: AccountMenu): MenuItems {
  const sep = 'separator' as const;
  const top: MenuItem[] = !a.supported ? []
    : !a.signedIn ? [
      { label: a.signingIn ? t('promo.signInAgain') : t('cloud.signIn.button'), icon: LogIn, onSelect: a.on.signIn },
      { label: t('ctx.createAccount'), icon: UserPlus, onSelect: a.on.createAccount },
    ]
    : [
      ...(a.plan.upgrade ? [{ label: t('nav.account.upgrade'), icon: CircleArrowUp, onSelect: a.on.upgrade }] : []),
      ...(a.plan.inviteTeam ? [{ label: t('nav.account.invite'), icon: UserPlus, onSelect: a.on.invite }] : []),
    ];
  const account: MenuItem[] = a.supported && a.signedIn ? [
    { label: a.who?.label ?? t('settings.page.account'), ...(a.who?.leading ? { leading: a.who.leading } : { icon: User }), onSelect: a.on.account },
    { label: t('cloud.paywall.billing'), icon: CreditCard, onSelect: a.on.billing },
  ] : [];
  return tidy([
    ...top,
    ...(top.length ? [sep] : []),
    ...account,
    ...(account.length ? [sep] : []),
    { label: t('nav.account.mobile'), icon: Smartphone, onSelect: a.on.phone },
    { label: t('nav.account.support'), icon: Headset, ...(a.supportUnread ? { hint: a.supportUnread } : {}), onSelect: () => {}, items: [
      { label: t('nav.account.chat'), icon: MessageCircle, onSelect: a.on.chat },
      { label: t('nav.account.email'), icon: Mail, onSelect: a.on.email },
    ] },
    { label: t('common.settings'), icon: Settings, shortcut: commandLabel('settings'), onSelect: a.on.settings },
    ...(a.supported && a.signedIn ? [sep, { label: t('nav.account.logOut'), icon: LogOut, onSelect: a.on.logOut }] : []),
  ]);
}
