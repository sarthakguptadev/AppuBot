import { useLayoutEffect, useRef, type ButtonHTMLAttributes } from 'react';
import { useT } from '../../lib/i18n';
import type { Dashboard } from '@appubot/protocol';
import { AppWindow, MoreHorizontal, PinOff, Plus, Search, User, type LucideIcon } from '../ui/icons';
import { DarkLogo, Icon, Menu, Tooltip, cn, contextMenu } from '../ui';
import { IS_WEB } from '../../lib/platform';
import { commandLabel } from '../../lib/keys';
import { RAIL_WIDTH, getState, setState, ui, useStore } from '../../lib/store';
import { rpc } from '../../lib/gateway';
import { useRemembered } from '../../lib/remembered';
import { forgetCloud } from '../../features/cloud/cloudClient';
import { openPageHere, openSettingsHere } from '../../features/cloud/allComputers';
import { paywallStart, signInToCloud, signOutOfCloud, useCloud } from '../../features/cloud/cloudAccount';
import { emailSupport, openSupport } from '../../features/support/support';
import { teamInviteTarget } from '../../features/settings/nav';
import { accountMenuItems, accountPlan } from './accountMenu';
import { PersonAvatar } from '../../features/cloud/CloudTeams';
import { RAIL_TABS, pickRailTab, useRailTab, type RailTab, type RailTabItem } from './railTabs';
import { RailSolid } from './railSolid';
import './rail.css';
import { RAIL_PAGES, isRailPage, railPinned, railShown, setRailPin, useRailPins, type RailPage, type RailPageItem, type RailRule } from './railPages';
import { useWindowEntry } from '../../features/dashboard/windowEntry';

/**
 * The rail's buttons, every one of them (RailButton), rounded squares (a circle at its foot: `round`): quiet on the window's coat (no fill at rest), a light
 * fill under the pointer, the darker one while pressed and for what is on screen or open, the app's focus ring for the
 * keyboard only. 36px, 6px apart.
 */
const RAIL_BUTTON = 'ab-press squircle no-drag relative grid size-[36px] shrink-0 place-items-center rounded-control text-fg-2 outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_7.5%,transparent)] hover:text-fg active:bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)]';
const RAIL_ON = 'ab-edge bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)] text-fg hover:bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)]';
/** the rail's foot (the account): a circle */
const RAIL_ROUND = RAIL_BUTTON.replace('squircle ', '').replace('rounded-control', 'rounded-full');
/** the rail's icons: 20px, with a 1.67px line */
const RAIL_ICON = { size: 20, strokeWidth: 2 } as const;
/** the signed-in picture at the rail's foot: the button's whole circle (RAIL_ROUND is 36px) */
const RAIL_AVATAR = 36;
/** a dot on a button's bottom-right corner, ringed in the window's colour like an avatar's presence dot */
const RAIL_DOT = 'ab-dot pointer-events-none absolute -end-px -bottom-px size-2.5 rounded-full ring-2 ring-[var(--ab-coat-solid,var(--ab-bg))]';
/** the same mark at the end of a menu's row */
const MENU_DOT = 'ab-dot ms-4 size-[7px] shrink-0 rounded-full bg-unread';

/** One rail button: its icon in a rounded square (a circle with `round`, the rail's foot), its name in the tooltip beside it (`tip`, else its label); filled while `on`, the square ones by RailSquare. */
function RailButton({ label, tip = label, on, round, children, ...rest }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className'> & { label: string; tip?: string; on: boolean; round?: boolean }) {
  return (
    <Tooltip label={tip} side="right">
      <button type="button" aria-label={label} {...rest} data-rail-on={(on && !round) || undefined} className={cn(round ? RAIL_ROUND : RAIL_BUTTON, on && RAIL_ON)}>
        {children}
      </button>
    </Tooltip>
  );
}

/** A tab's or page's icon, with its filled one over it for while it is open (rail.css) */
function RailIcon({ of, icon }: { of: RailTab | RailPage; icon: LucideIcon }) {
  return (
    <span className="rail-icon">
      <RailSolid of={of} {...RAIL_ICON} />
      <Icon icon={icon} {...RAIL_ICON} />
    </span>
  );
}

/** where the square goes to sit on a rail button, from the middles of both: a press shrinks the button round its own */
function placeOn(bar: HTMLElement, el: HTMLElement, square: HTMLElement): [number, number] {
  const b = bar.getBoundingClientRect(), r = el.getBoundingClientRect();
  // on the web, Interface size zooms the page: boxes are measured with it on, transforms are written without
  const zoom = b.width / bar.offsetWidth || 1;
  return [(r.x + r.width / 2 - b.x) / zoom - square.offsetWidth / 2, (r.y + r.height / 2 - b.y) / zoom - square.offsetHeight / 2];
}

/**
 * The square behind the button on screen or open, one for the whole rail: it slides to the next one when `at` changes,
 * and is simply there otherwise (the app opening, a page pinned or unpinned, the window's size). Drawn behind the buttons.
 */
function RailSquare({ at }: { at: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const last = useRef<{ at: string; to: string } | null>(null);
  const place = (slide: boolean) => {
    const el = ref.current, bar = el?.parentElement;
    const on = bar?.querySelector<HTMLElement>('[data-rail-on]');
    if (!el || !bar || !on) return;
    const [x, y] = placeOn(bar, on, el);
    const to = `translate(${x}px, ${y}px)`;
    if (last.current?.to === to) return;
    last.current = { at, to };
    if (!slide) el.style.transition = 'none';
    el.style.transform = to;
    if (!slide) { void el.offsetWidth; el.style.transition = ''; }
  };
  useLayoutEffect(() => {
    const was = last.current;
    place(!!was && was.at !== at);
    if (last.current) last.current.at = at;
  });
  useLayoutEffect(() => {
    const bar = ref.current?.parentElement;
    if (!bar) return;
    const seen = new ResizeObserver(() => place(false));
    seen.observe(bar);
    return () => seen.disconnect();
  }, []);
  return <span ref={ref} aria-hidden className="rail-square ab-edge squircle rounded-control" />;
}

/**
 * One of the rail's tabs (railTabs.ts): its icon in a rounded square, its name in the tooltip beside it; the one picked is
 * filled, unless a page (the Dashboard, the Library, Planning) is open in its place. A click shows its view in the sidebar, and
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
      onClick={() => { pickRailTab(tab.id); if (getState().narrow) ui.showList(); else if (isRailPage(getState().mainPage)) setState({ mainPage: null }); }}
      onContextMenu={contextMenu([
        { label: t('sidebar.newBot'), icon: Plus, onSelect: () => ui.openModal({ kind: 'new-bot' }) },
        { label: t('common.search'), icon: Search, shortcut: commandLabel('search'), onSelect: () => ui.openModal({ kind: 'quick' }) },
      ])}
    >
      <RailIcon of={tab.id} icon={tab.icon} />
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
      onClick={() => openPageHere(item.page)}
      onContextMenu={contextMenu([
        ...(item.page === 'dashboard' && openWindow ? [{ label: t('dashboard.openWindow'), icon: AppWindow, onSelect: openWindow }] : []),
        { label: t('sidebar.unpin'), icon: PinOff, onSelect: () => setRailPin(item.page, false) },
      ])}
    >
      <RailIcon of={item.page} icon={item.icon} />
    </RailButton>
  );
}

/** the pages a narrow window's bar has room for */
const BAR_PAGES = 4;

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
  const narrow = useStore((s) => s.narrow);
  const label = t('rail.more');
  return (
    <Menu
      side={narrow ? 'top' : 'right'}
      anchorClassName="flex shrink-0"
      items={RAIL_PAGES.map((item) => {
        const name = t(item.label);
        const pinned = railPinned(item.page, pins, rule);
        return { label: name, icon: item.icon, onSelect: () => openPageHere(item.page), pin: { on: pinned, label: t('rail.keep', { name }), onToggle: () => setRailPin(item.page, !pinned) } };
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
 * Who is using AppuBot, at the rail's foot: their picture (or initials) filling the button's circle, signed in; else a person. Its
 * name is in the tooltip; filled while its menu, Settings or Billing is open. A click or a right-click opens the account menu (accountMenu.ts `accountMenuItems`): Sign in
 * and Create account while signed out; signed in, the plan's Upgrade and Invite where they apply, the account and
 * Billing, and Log out last. A blue dot on it, and on the menu's Support, while a reply waits in the support chat. How
 * much is used lives in Settings › Usage.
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
  const unread = useStore((s) => s.supportUnread) > 0;
  const upgrade = () => {
    paywallStart.kind = plan.upgrade ?? 'personal';
    ui.openPlans(plan.upgrade === 'work' ? { kind: 'auto', prefer: 'team' } : undefined);
  };
  const items = accountMenuItems({
    signedIn: !!view?.signedIn,
    supported,
    signingIn,
    plan,
    ...(unread ? { supportUnread: <span role="img" aria-label={t('sidebar.unread')} data-dot="unread" className={MENU_DOT} /> } : {}),
    ...(email && name ? { who: { label: name, leading: <PersonAvatar email={email} size={16} photoUrl={view?.account?.photoUrl} /> } } : {}),
    on: {
      signIn: () => void signInToCloud(),
      createAccount: () => void signInToCloud({ signup: true }),
      account: () => openSettingsHere('account'),
      billing: () => ui.openBilling(),
      upgrade,
      invite: () => openSettingsHere('team', teamInviteTarget(plan.inviteTeam!)),
      phone: () => ui.openModal({ kind: 'phone-app' }),
      chat: openSupport,
      email: emailSupport,
      settings: () => openSettingsHere(),
      logOut: () => { void signOutOfCloud().then((ok) => { if (ok) forgetCloud(); }); },
    },
  });
  const own = name ? `${name}, ${t('common.settings')}` : t('common.settings');
  const label = unread ? `${own} · ${t('nav.account.support')}: ${t('sidebar.unread')}` : own;
  return (
    <Menu
      align="start"
      anchorClassName="flex shrink-0"
      className="mb-1 min-w-[228px]"
      items={items}
      trigger={(p) => (
        <RailButton {...p} round label={label} tip={name ?? t('common.settings')} on={p['aria-expanded'] || shown}>
          {email
            // signed in, the picture fills the button: the same circle as its hover fill (owner, 18 Dec)
            ? <PersonAvatar email={email} size={RAIL_AVATAR} photoUrl={view?.account?.photoUrl} />
            : <Icon icon={User} {...RAIL_ICON} />}
          {unread ? <span aria-hidden data-dot="unread" className={cn(RAIL_DOT, 'bg-unread')} /> : null}
        </RailButton>
      )}
    />
  );
}

/**
 * The window's left edge, a quiet column of buttons on the sidebar's own background: the tabs at the top (railTabs.ts:
 * Bots, for now; the first level with the sidebar's first row, under macOS's traffic lights; on the web, which has none, under AppuBot's dark logo, itself level with the sidebar's round buttons), the one picked filled, the pages
 * pinned below them (railPages.ts) and the ⋯ with every page; at the foot, who is signed in (Settings, Support and the account in its menu). No words: each
 * name is in its tooltip. The computers are the sidebar's filter now (ComputerFilter.tsx). The room between drags the
 * window. A narrow window (lib/narrow.ts) has it as a bar along the foot of the list and the pages, with the first few
 * pages (the ⋯ has them all) and no usage rings.
 */
export function Rail() {
  const picked = useRailTab((s) => s.tab);
  const page = useStore((s) => s.mainPage);
  const pins = useRailPins((s) => s.pins);
  const rule = useRailRule();
  const narrow = useStore((s) => s.narrow);
  const shown = narrow ? railShown(pins, rule).slice(0, BAR_PAGES) : railShown(pins, rule);
  const tabs = RAIL_TABS.map((tab) => <TabButton key={tab.id} tab={tab} on={tab.id === picked && !isRailPage(page)} />);
  const pages = shown.map((item) => <PageButton key={item.page} item={item} on={page === item.page} />);
  const more = <MoreButton rule={rule} on={isRailPage(page) && !shown.some((x) => x.page === page)} />;
  // what is open, not where its button is: pinning a page moves the button under it without a slide
  const square = <RailSquare at={isRailPage(page) ? page : picked} />;
  if (narrow) {
    return (
      <div key="bar" className="app-bar relative isolate">
        <div role="tablist" className="contents">{tabs}</div>
        {pages}
        {more}
        <AccountButton />
        {square}
      </div>
    );
  }
  return (
    <div key="rail" className={cn('drag relative isolate flex h-full shrink-0 flex-col items-center pb-2', IS_WEB ? 'pt-2' : 'pt-[72px]')} style={{ width: RAIL_WIDTH }}>
      {/* on the web the corner is ours; the desktop app has macOS's window buttons there */}
      {IS_WEB ? <div className="rail-logo mb-2.5 grid size-9 shrink-0 place-items-center"><DarkLogo size={28} /></div> : null}
      <div role="tablist" aria-orientation="vertical" className="flex flex-col items-center gap-1.5">
        {tabs}
      </div>
      <div className="mt-1.5 flex flex-col items-center gap-1.5">
        {pages}
        {more}
      </div>
      <div className="min-h-2 flex-1" />
      <AccountButton />
      {square}
    </div>
  );
}
