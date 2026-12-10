import { useT } from '../../lib/i18n';
import { Calendar, LayoutDashboard, Library, Mail, MessageCircle, Plus, Search, SupportBubble, User, type LucideIcon } from '../ui/icons';
import { Icon, Menu, Tooltip, cn, contextMenu } from '../ui';
import { shortcut } from '../../lib/platform';
import { RAIL_WIDTH, getState, setState, ui, useStore, type MainPage } from '../../lib/store';
import { RAISED, RAISED_ON } from './Sidebar';
import { forgetCloud } from '../../features/cloud/cloudClient';
import { paywallStart, signInToCloud, signOutOfCloud, useCloud } from '../../features/cloud/cloudAccount';
import { emailSupport, openSupport } from '../../features/support/support';
import { BILLING_PLANS_TITLE, settingAnchorId, teamInviteTarget } from '../../features/settings/nav';
import { accountMenuItems, accountPlan } from './accountMenu';
import { PersonAvatar } from '../../features/cloud/CloudTeams';
import { RAIL_TABS, pickRailTab, useRailTab, type RailTabItem } from './railTabs';
import { UsageRings } from './UsageRings';

/**
 * The rail's buttons, rounded squares: quiet on the window's coat (no fill at rest), a light fill under the pointer, the darker
 * one while pressed and for what is on screen or open, the app's focus ring for the keyboard only. 36px, 6px apart.
 */
const RAIL_BUTTON = 'ab-press squircle no-drag relative grid size-[36px] shrink-0 place-items-center rounded-control text-fg-2 outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_7.5%,transparent)] hover:text-fg active:bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)] focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]';
const RAIL_ON = 'ab-edge bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)] text-fg hover:bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)]';
/** the rail's icons: 20px, with a 1.67px line */
const RAIL_ICON = { size: 20, strokeWidth: 2 } as const;
/** a dot on a circle's bottom-right edge, ringed in the window's colour like an avatar's presence dot */
const RAIL_DOT = 'ab-dot pointer-events-none absolute -end-px -bottom-px size-2.5 rounded-full ring-2 ring-[var(--ab-coat-solid,var(--ab-bg))]';

/**
 * One of the rail's tabs (railTabs.ts): its icon in a rounded square, its name in the tooltip beside it; the one picked is
 * filled, unless a page (the Dashboard, the Library, Planning) is open in its place. A click shows its view in the sidebar, and
 * leaves the page.
 */
function TabButton({ tab, on }: { tab: RailTabItem; on: boolean }) {
  const t = useT();
  const label = t(tab.label);
  return (
    <Tooltip label={label} side="right" always>
      <button
        type="button"
        role="tab"
        aria-label={label}
        aria-selected={on}
        onClick={() => { pickRailTab(tab.id); if (isRailPage(getState().mainPage)) setState({ mainPage: null }); }}
        onContextMenu={contextMenu([
          { label: t('sidebar.newBot'), icon: Plus, onSelect: () => ui.openModal({ kind: 'new-bot' }) },
          { label: t('common.search'), icon: Search, shortcut: shortcut('K'), onSelect: () => ui.openModal({ kind: 'quick' }) },
        ])}
        className={cn(RAIL_BUTTON, on && RAIL_ON)}
      >
        <Icon icon={tab.icon} {...RAIL_ICON} />
      </button>
    </Tooltip>
  );
}

/** the pages under the tabs, in this order: each takes the chat's place */
const RAIL_PAGES = [
  { page: 'dashboard', icon: LayoutDashboard, label: 'dashboard.title' },
  { page: 'library', icon: Library, label: 'library.title' },
  { page: 'planning', icon: Calendar, label: 'planning.title' },
] as const satisfies readonly { page: MainPage; icon: LucideIcon; label: string }[];
const isRailPage = (p: MainPage | null): boolean => RAIL_PAGES.some((x) => x.page === p);

/** A page under the tabs (the Dashboard, the Library, Planning): a square like theirs, filled while the page is open. */
export function PageButton({ item, on }: { item: (typeof RAIL_PAGES)[number]; on: boolean }) {
  const t = useT();
  const label = t(item.label);
  return (
    <Tooltip label={label} side="right" always>
      <button type="button" aria-label={label} aria-pressed={on} onClick={() => ui.openPage(item.page)} className={cn(RAIL_BUTTON, on && RAIL_ON)}>
        <Icon icon={item.icon} {...RAIL_ICON} />
      </button>
    </Tooltip>
  );
}

/**
 * The support chat, over who is signed in, dressed as the account button below it (Connect apps' fill and edge): opens
 * the chat panel; a blue dot while a reply waits in it.
 */
function SupportButton() {
  const t = useT();
  const open = useStore((s) => s.supportOpen);
  const unread = useStore((s) => s.supportUnread) > 0;
  const label = unread ? `${t('nav.account.chat')} · ${t('sidebar.unread')}` : t('nav.account.chat');
  return (
    <Tooltip label={label} side="right" always>
      <button
        type="button" aria-label={label} onClick={openSupport}
        onContextMenu={contextMenu([
          { label: t('nav.account.chat'), icon: MessageCircle, onSelect: openSupport },
          { label: t('nav.account.email'), icon: Mail, onSelect: emailSupport },
        ])}
        className={cn('ab-press ab-pill squircle no-drag relative grid size-[36px] shrink-0 place-items-center rounded-control text-fg-2 outline-none hover:text-fg focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]', RAISED, open && RAISED_ON)}>
        <Icon icon={SupportBubble} size={16} />
        {unread ? <span aria-hidden data-dot="unread" className={cn(RAIL_DOT, 'bg-unread')} /> : null}
      </button>
    </Tooltip>
  );
}

/**
 * Who is using AppuBot, at the rail's foot: their picture (or initials), signed in; else a person on a round fill. Its
 * name is in the tooltip. A click or a right-click opens the account menu (accountMenu.ts `accountMenuItems`): Sign in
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
      logOut: () => { forgetCloud(); void signOutOfCloud(); },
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
        <Tooltip label={name ?? t('common.settings')} side="right" always>
          <button
            {...p}
            type="button"
            aria-label={label}
            // Connect apps' fill and edge (RAISED), so the foot's two controls read as a pair
            className={cn('group/account ab-press ab-pill squircle no-drag relative grid size-[36px] shrink-0 place-items-center rounded-control text-fg-2 outline-none hover:text-fg focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]', RAISED, p['aria-expanded'] && RAISED_ON)}
          >
            {email ? (
              <>
                <PersonAvatar email={email} name={view?.account?.name} size={36} photoUrl={view?.account?.photoUrl} />
                {/* over a picture: the same edge, and the hover and open shades laid on it */}
                <span aria-hidden className="ab-edge pointer-events-none absolute inset-0 rounded-full group-hover/account:bg-[color-mix(in_srgb,var(--ab-fg)_7.5%,transparent)] group-active/account:bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)] group-aria-expanded/account:bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)]" />
              </>
            ) : <Icon icon={User} size={16} />}
          </button>
        </Tooltip>
      )}
    />
  );
}

/**
 * The window's left edge, a quiet column of buttons on the sidebar's own background: the tabs at the top (railTabs.ts:
 * Bots, for now; the first level with the sidebar's first row, under macOS's traffic lights), the one picked filled, and the Dashboard
 * below them; at the foot, the support chat and who is signed in (Settings and the account in its menu). No words: each
 * name is in its tooltip. The computers are the sidebar's filter now (ComputerFilter.tsx). The room between drags the
 * window.
 */
export function Rail() {
  const picked = useRailTab((s) => s.tab);
  const page = useStore((s) => s.mainPage);
  return (
    <div className="drag flex h-full shrink-0 flex-col items-center pt-[72px] pb-4" style={{ width: RAIL_WIDTH }}>
      <div role="tablist" aria-orientation="vertical" className="flex flex-col items-center gap-1.5">
        {RAIL_TABS.map((tab) => <TabButton key={tab.id} tab={tab} on={tab.id === picked && !isRailPage(page)} />)}
      </div>
      <div className="mt-1.5 flex flex-col items-center gap-1.5">
        {RAIL_PAGES.map((item) => <PageButton key={item.page} item={item} on={page === item.page} />)}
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
