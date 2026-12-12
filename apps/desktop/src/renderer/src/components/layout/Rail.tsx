import type { ButtonHTMLAttributes } from 'react';
import { useT } from '../../lib/i18n';
import type { Dashboard } from '@appubot/protocol';
import { AppWindow, MoreHorizontal, PinOff, Plus, Search, SupportBubble, User } from '../ui/icons';
import { Icon, Menu, Tooltip, cn, contextMenu } from '../ui';
import { PLATFORM } from '../../lib/platform';
import { commandLabel } from '../../lib/keys';
import { RAIL_WIDTH, getState, setState, ui, useStore } from '../../lib/store';
import { rpc } from '../../lib/gateway';
import { useRemembered } from '../../lib/remembered';
import { forgetCloud } from '../../features/cloud/cloudClient';
import { paywallStart, signInToCloud, signOutOfCloud, useCloud } from '../../features/cloud/cloudAccount';
import { SUPPORT_EMAIL, emailSupport, openSupport } from '../../features/support/support';
import { RELEASES } from '@appubot/chat-core';
import { ALL_RELEASES_URL, openWhatsNew } from '../../features/whatsNew/WhatsNew';
import { native } from '../../lib/native';
import { helpMenuItems, problemReportMail } from './helpMenu';
import { BILLING_PLANS_TITLE, settingAnchorId, teamInviteTarget } from '../../features/settings/nav';
import { accountMenuItems, accountPlan } from './accountMenu';
import { PersonAvatar } from '../../features/cloud/CloudTeams';
import { RAIL_TABS, pickRailTab, useRailTab, type RailTabItem } from './railTabs';
import { RAIL_PAGES, isRailPage, railPinned, railShown, setRailPin, useRailPins, type RailPageItem, type RailRule } from './railPages';
import { UsageRings } from './UsageRings';
import { useWindowEntry } from '../../features/dashboard/windowEntry';

/**
 * The rail's buttons, every one of them (RailButton), rounded squares: quiet on the window's coat (no fill at rest), a light
 * fill under the pointer, the darker one while pressed and for what is on screen or open, the app's focus ring for the
 * keyboard only. 36px, 6px apart.
 */
const RAIL_BUTTON = 'ab-press squircle no-drag relative grid size-[36px] shrink-0 place-items-center rounded-control text-fg-2 outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_7.5%,transparent)] hover:text-fg active:bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)] focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]';
const RAIL_ON = 'ab-edge bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)] text-fg hover:bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)]';
/** the rail's icons: 20px, with a 1.67px line */
const RAIL_ICON = { size: 20, strokeWidth: 2 } as const;
/** a dot on a button's bottom-right corner, ringed in the window's colour like an avatar's presence dot */
const RAIL_DOT = 'ab-dot pointer-events-none absolute -end-px -bottom-px size-2.5 rounded-full ring-2 ring-[var(--ab-coat-solid,var(--ab-bg))]';

/** One rail button: its icon in a rounded square, its name in the tooltip beside it (`tip`, else its label); filled while `on`. */
function RailButton({ label, tip = label, on, children, ...rest }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className'> & { label: string; tip?: string; on: boolean }) {
  return (
    <Tooltip label={tip} side="right" always>
      <button type="button" aria-label={label} {...rest} className={cn(RAIL_BUTTON, on && RAIL_ON)}>
        {children}
      </button>
    </Tooltip>
  );
}

/**
 * One of the rail's tabs (railTabs.ts): its icon in a rounded square, its name in the tooltip beside it; the one picked is
 * filled, unless a page (the Dashboard, the Library, Planning, Usage) is open in its place. A click shows its view in the sidebar, and
 * leaves the page.
 */
function TabButton({ tab, on }: { tab: RailTabItem; on: boolean }) {
  const t = useT();
  const label = t(tab.label);
  return (
    <RailButton
      label={label}
      on={on}
      role="tab"
      aria-selected={on}
      onClick={() => { pickRailTab(tab.id); if (isRailPage(getState().mainPage)) setState({ mainPage: null }); }}
      onContextMenu={contextMenu([
        { label: t('sidebar.newBot'), icon: Plus, onSelect: () => ui.openModal({ kind: 'new-bot' }) },
        { label: t('common.search'), icon: Search, shortcut: commandLabel('search'), onSelect: () => ui.openModal({ kind: 'quick' }) },
      ])}
    >
      <Icon icon={tab.icon} {...RAIL_ICON} />
    </RailButton>
  );
}

/** A page under the tabs (railPages.ts): a 36px rounded square, filled while the page is open; a right-click unpins it. */
export function PageButton({ item, on }: { item: RailPageItem; on: boolean }) {
  const t = useT();
  const label = t(item.label);
  const openWindow = useWindowEntry();
  return (
    <RailButton
      label={label}
      on={on}
      aria-pressed={on}
      onClick={() => ui.openPage(item.page)}
      onContextMenu={contextMenu([
        ...(item.page === 'dashboard' && openWindow ? [{ label: t('dashboard.openWindow'), icon: AppWindow, onSelect: openWindow }] : []),
        { label: t('sidebar.unpin'), icon: PinOff, onSelect: () => setRailPin(item.page, false) },
      ])}
    >
      <Icon icon={item.icon} {...RAIL_ICON} />
    </RailButton>
  );
}

/** what the pages' own rules go by: the cards on the Dashboard (kept current by its change events) and the page open */
function useRailRule(): RailRule {
  const { data } = useRemembered<Dashboard>('dashboard', () => rpc('dashboard.get').catch(() => undefined));
  const open = useStore((s) => s.mainPage);
  return { dashboardCards: data?.cards.length ?? 0, open };
}

/**
 * Every page, in the rail or not, each opening its page and with its pin at the row's end (toggling it keeps the menu
 * open). Filled while the page open is one the rail doesn't show.
 */
function MoreButton({ rule, on }: { rule: RailRule; on: boolean }) {
  const t = useT();
  const pins = useRailPins((s) => s.pins);
  const label = t('rail.more');
  return (
    <Menu
      side="right"
      anchorClassName="flex shrink-0"
      items={RAIL_PAGES.map((item) => {
        const name = t(item.label);
        const pinned = railPinned(item.page, pins, rule);
        return { label: name, icon: item.icon, onSelect: () => ui.openPage(item.page), pin: { on: pinned, label: t('rail.keep', { name }), onToggle: () => setRailPin(item.page, !pinned) } };
      })}
      trigger={(p) => (
        <RailButton {...p} label={label} on={p['aria-expanded'] || on}>
          <Icon icon={MoreHorizontal} {...RAIL_ICON} />
        </RailButton>
      )}
    />
  );
}

/**
 * The support chat, over who is signed in: opens the chat panel, filled while it is open; a blue dot while a reply waits in
 * it. A right-click opens the help menu (helpMenu.tsx): What's new and the latest releases, every update, the chat, email
 * and a problem report.
 */
function SupportButton() {
  const t = useT();
  const open = useStore((s) => s.supportOpen);
  const unread = useStore((s) => s.supportUnread) > 0;
  const label = unread ? `${t('nav.account.chat')} · ${t('sidebar.unread')}` : t('nav.account.chat');
  return (
    <RailButton
      label={label}
      on={open}
      aria-expanded={open}
      onClick={openSupport}
      onContextMenu={contextMenu(helpMenuItems({
        releases: RELEASES,
        openRelease: openWhatsNew,
        openAllReleases: () => void native().openExternal(ALL_RELEASES_URL),
        chat: openSupport,
        email: emailSupport,
        report: () => void native().openExternal(problemReportMail(SUPPORT_EMAIL, native().version, PLATFORM)),
      }))}
    >
      <Icon icon={SupportBubble} {...RAIL_ICON} />
      {unread ? <span aria-hidden data-dot="unread" className={cn(RAIL_DOT, 'bg-unread')} /> : null}
    </RailButton>
  );
}

/**
 * Who is using AppuBot, at the rail's foot: their picture (or initials) at the icons' size, signed in; else a person. Its
 * name is in the tooltip; filled while its menu, Settings or Billing is open. A click or a right-click opens the account menu (accountMenu.ts `accountMenuItems`): Sign in
 * and Create account while signed out; signed in, the plan's Upgrade and Invite where they apply, the account and
 * Billing, and Log out last. How much is used lives in Settings › Usage.
 */
function AccountButton() {
  const t = useT();
  const view = useCloud((s) => s.view);
  const supported = useCloud((s) => s.supported !== false);
  const email = view?.signedIn ? view.account?.email : undefined;
  const name = view?.signedIn ? (view.account?.name ?? email) : undefined;
  const plan = accountPlan(view);
  const signingIn = useCloud((s) => !!s.view?.signingIn);
  const shown = useStore((s) => s.settingsSection !== null || s.billingOpen);
  const upgrade = () => {
    paywallStart.kind = plan.upgrade ?? 'personal';
    ui.openBilling(plan.name === t('nav.account.free') ? settingAnchorId(BILLING_PLANS_TITLE) : undefined);
  };
  const items = accountMenuItems({
    signedIn: !!view?.signedIn,
    supported,
    signingIn,
    plan,
    ...(email && name ? { who: { label: name, leading: <PersonAvatar email={email} name={view?.account?.name} size={16} photoUrl={view?.account?.photoUrl} /> } } : {}),
    on: {
      signIn: () => void signInToCloud(),
      createAccount: () => void signInToCloud({ signup: true }),
      account: () => ui.openSettings('account'),
      billing: () => ui.openBilling(),
      upgrade,
      invite: () => ui.openSettings('team', teamInviteTarget(plan.inviteTeam!)),
      phone: () => ui.openModal({ kind: 'phone-app' }),
      chat: openSupport,
      email: emailSupport,
      settings: () => ui.openSettings(),
      logOut: () => { void signOutOfCloud().then((ok) => { if (ok) forgetCloud(); }); },
    },
  });
  const label = name ? `${name}, ${t('common.settings')}` : t('common.settings');
  return (
    <Menu
      align="start"
      anchorClassName="flex shrink-0"
      className="mb-1 min-w-[228px]"
      items={items}
      trigger={(p) => (
        <RailButton {...p} label={label} tip={name ?? t('common.settings')} on={p['aria-expanded'] || shown}>
          {email
            ? <PersonAvatar email={email} name={view?.account?.name} size={RAIL_ICON.size} photoUrl={view?.account?.photoUrl} />
            : <Icon icon={User} {...RAIL_ICON} />}
        </RailButton>
      )}
    />
  );
}

/**
 * The window's left edge, a quiet column of buttons on the sidebar's own background: the tabs at the top (railTabs.ts:
 * Bots, for now; the first level with the sidebar's first row, under macOS's traffic lights), the one picked filled, the pages
 * pinned below them (railPages.ts) and the ⋯ with every page; at the foot, the support chat and who is signed in (Settings and the account in its menu). No words: each
 * name is in its tooltip. The computers are the sidebar's filter now (ComputerFilter.tsx). The room between drags the
 * window.
 */
export function Rail() {
  const picked = useRailTab((s) => s.tab);
  const page = useStore((s) => s.mainPage);
  const pins = useRailPins((s) => s.pins);
  const rule = useRailRule();
  const shown = railShown(pins, rule);
  return (
    <div className="drag flex h-full shrink-0 flex-col items-center pt-[72px] pb-4" style={{ width: RAIL_WIDTH }}>
      <div role="tablist" aria-orientation="vertical" className="flex flex-col items-center gap-1.5">
        {RAIL_TABS.map((tab) => <TabButton key={tab.id} tab={tab} on={tab.id === picked && !isRailPage(page)} />)}
      </div>
      <div className="mt-1.5 flex flex-col items-center gap-1.5">
        {shown.map((item) => <PageButton key={item.page} item={item} on={page === item.page} />)}
        <MoreButton rule={rule} on={isRailPage(page) && !shown.some((x) => x.page === page)} />
      </div>
      <div className="min-h-2 flex-1" />
      <UsageRings />
      <div className="flex flex-col items-center gap-1.5">
        <SupportButton />
        <AccountButton />
      </div>
    </div>
  );
}
