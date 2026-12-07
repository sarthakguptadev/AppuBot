import { useT } from '../../lib/i18n';
import { cloudText } from '@appubot/chat-core';
import { CircleArrowUp, Headset, LogOut, Mail, MessageCircle, Plus, Settings, Smartphone, SupportBubble, User, UserPlus } from '../ui/icons';
import { FlatLogo, Icon, Menu, Tooltip, cn, type MenuItem } from '../ui';
import { IS_MAC, shortcut } from '../../lib/platform';
import { useHeldFor } from '../../lib/connectionQuiet';
import { RAIL_WIDTH, ui, useStore } from '../../lib/store';
import { RAISED, RAISED_ON } from './Sidebar';
import { ComputerIcon, useComputers } from '../../features/cloud/ComputerMenu';
import { addCloudComputer, addComputer, pickComputer, type ComputerEntry } from '../../features/cloud/computers';
import { forgetCloud } from '../../features/cloud/cloudClient';
import { paywallStart, signOutOfCloud, useCloud } from '../../features/cloud/cloudAccount';
import { emailSupport, openSupport } from '../../features/support/support';
import { BILLING_PLANS_TITLE, settingAnchorId, teamInviteTarget } from '../../features/settings/nav';
import { accountPlan } from './accountMenu';
import { PersonAvatar } from '../../features/cloud/CloudTeams';

/**
 * The rail's round buttons: quiet on the window's coat (no fill at rest), a light fill under the pointer, the darker
 * one while pressed and for what is on screen or open, the app's focus ring for the keyboard only.
 */
const RAIL_BUTTON = 'ab-press ab-pill squircle no-drag relative grid size-[35px] shrink-0 place-items-center rounded-control text-fg-2 outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_7.5%,transparent)] hover:text-fg active:bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)] focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]';
const RAIL_ON = 'ab-edge bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)] text-fg hover:bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)]';
/** a computer's status on its circle's bottom-right edge, ringed in the window's colour like an avatar's presence dot */
const RAIL_DOT = 'pointer-events-none absolute -end-px -bottom-px size-2.5 rounded-full ring-2 ring-[var(--ab-coat-solid,var(--ab-bg))]';

/**
 * One computer in the rail: its icon in a circle, its name in the tooltip beside it. The one on screen is filled and
 * carries its connection's dot (green, or the attention colour once it has been down a while); a cloud computer on
 * hold or suspended carries the attention colour too, and so does a computer off screen with a bot waiting for the
 * person there (features/cloud/attention.ts), until it is put on screen. A click puts it on screen, Settings with it.
 */
function ComputerButton({ c, switching, down }: { c: ComputerEntry; switching: boolean; down: boolean }) {
  const t = useT();
  const label = c.current && down ? `${c.name} · ${t('common.reconnecting')}` : c.needs ? `${c.name} · ${t('sidebar.needsYou')}` : c.name;
  const dot = c.current ? (down ? 'bg-attention' : 'bg-success') : c.warn || c.needs ? 'bg-attention' : null;
  return (
    <Tooltip label={label} side="right" always>
      <button
        type="button"
        aria-label={label}
        aria-current={c.current || undefined}
        disabled={c.pending}
        onClick={() => pickComputer(c)}
        className={cn(RAIL_BUTTON, c.current && RAIL_ON, c.pending && 'pointer-events-none')}
      >
        <ComputerIcon c={{ ...c, warn: false }} size={16} busy={switching && c.current && c.kind === 'cloud'} />
        {dot && !c.pending ? <span aria-hidden data-dot={dot.slice(3)} className={cn(RAIL_DOT, dot)} /> : null}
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
      <button type="button" aria-label={label} onClick={openSupport} className={cn('ab-press ab-pill squircle no-drag relative grid size-[35px] shrink-0 place-items-center rounded-control text-fg-2 outline-none hover:text-fg focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]', RAISED, open && RAISED_ON)}>
        <Icon icon={SupportBubble} size={16} />
        {unread ? <span aria-hidden data-dot="unread" className={cn(RAIL_DOT, 'bg-unread')} /> : null}
      </button>
    </Tooltip>
  );
}

/**
 * Who is using AppuBot, at the rail's foot: their picture (or initials), signed in; else a person on a round fill. Its
 * name is in the tooltip. It opens the account menu, in three groups: the plan (Upgrade plan, not on the top plan;
 * Invite teammates, on a Work plan you run; how much is used lives in Settings › Usage), then AppuBot on your phone,
 * Support (a chat with us or an email) and Settings, then Log out.
 */
function AccountButton() {
  const t = useT();
  const view = useCloud((s) => s.view);
  const supported = useCloud((s) => s.supported !== false);
  const email = view?.signedIn ? view.account?.email : undefined;
  const name = view?.signedIn ? (view.account?.name ?? email) : undefined;
  const plan = accountPlan(view);
  const upgrade = () => {
    paywallStart.kind = plan.upgrade ?? 'personal';
    ui.openBilling(plan.name === t('nav.account.free') ? settingAnchorId(BILLING_PLANS_TITLE) : undefined);
  };
  const planRows: MenuItem[] = !supported ? [] : [
    ...(plan.upgrade ? [{ label: t('nav.account.upgrade'), icon: CircleArrowUp, onSelect: upgrade }] : []),
    ...(plan.inviteTeam ? [{ label: t('nav.account.invite'), icon: UserPlus, onSelect: () => ui.openSettings('team', teamInviteTarget(plan.inviteTeam!)) }] : []),
  ];
  const items: (MenuItem | 'separator')[] = [
    ...planRows,
    ...(planRows.length ? ['separator' as const] : []),
    { label: t('nav.account.mobile'), icon: Smartphone, onSelect: () => ui.openModal({ kind: 'phone-app' }) },
    { label: t('nav.account.support'), icon: Headset, onSelect: () => {}, items: [
      { label: t('nav.account.chat'), icon: MessageCircle, onSelect: openSupport },
      { label: t('nav.account.email'), icon: Mail, onSelect: emailSupport },
    ] },
    { label: t('common.settings'), icon: Settings, hint: <span className="text-note text-muted">{shortcut(',')}</span>, onSelect: () => ui.openSettings() },
    ...(view?.signedIn ? ['separator' as const, { label: t('nav.account.logOut'), icon: LogOut, onSelect: () => { forgetCloud(); void signOutOfCloud(); } }] : []),
  ];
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
            className={cn('group/account ab-press ab-pill squircle no-drag relative grid size-[35px] shrink-0 place-items-center rounded-control text-fg-2 outline-none hover:text-fg focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]', RAISED, p['aria-expanded'] && RAISED_ON)}
          >
            {email ? (
              <>
                <PersonAvatar email={email} name={view?.account?.name} size={35} photoUrl={view?.account?.photoUrl} />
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
 * The window's left edge, a quiet column of circles beside the bots: AppuBot's icon at the top, drawn flat (under macOS's traffic
 * lights, which share the column's top), then every computer the app can switch to with the one on screen filled,
 * and Add a cloud computer where the person has no plan of their own (Add a computer, its dialog, for someone with a
 * plan where the account sells more of them); at the foot, the support chat and who is signed in (Settings and the account in its menu). No words: each name is in its tooltip. The room between drags the window.
 */
export function Rail() {
  const t = useT();
  const { computers, canAdd, canAddMore, switching } = useComputers();
  const conn = useStore((s) => s.conn);
  // opening the app, a switch or a cloud computer waking say nothing (lib/connectionQuiet.ts): the dot turns only once
  // the connection has been down a while, or at once for a refusal that waiting can't fix
  const down = useHeldFor(conn !== 'connected') || conn === 'unauthorized' || conn === 'incompatible';
  return (
    <div className={cn('drag flex h-full shrink-0 flex-col items-center pb-4', IS_MAC ? 'pt-[52px]' : 'pt-[18px]')} style={{ width: RAIL_WIDTH }}>
      <FlatLogo size={28} className="pointer-events-none select-none" />
      <ul aria-label={t('nav.computers')} className="mt-[18px] flex flex-col items-center gap-2">
        {computers.map((c) => <li key={c.key} className="flex"><ComputerButton c={c} switching={switching} down={down} /></li>)}
        {canAdd || canAddMore ? (
          <li className="flex">
            <Tooltip label={cloudText(canAddMore ? 'addAComputer' : 'addComputer')} side="right" always>
              <button type="button" aria-label={cloudText(canAddMore ? 'addAComputer' : 'addComputer')} onClick={canAddMore ? addComputer : addCloudComputer} className={RAIL_BUTTON}>
                <Icon icon={Plus} size={16} />
              </button>
            </Tooltip>
          </li>
        ) : null}
      </ul>
      <div className="min-h-2 flex-1" />
      <div className="flex flex-col items-center gap-2">
        <SupportButton />
        <AccountButton />
      </div>
    </div>
  );
}
