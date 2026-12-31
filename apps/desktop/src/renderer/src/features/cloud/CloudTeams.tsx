import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  CLOUD_ENDED_KEEP_DAYS, keepDaysText, personInitials, profilePhoto,
  cloudText, teamLoginsOptions, peopleText, priceText, seatDropOffer, shortDate,
  computerDisplayName, contactPill, planSeatsText, teamRoleNote, workPrice,
} from '@appubot/chat-core';
import { CLOUD_SEATS_MAX, CLOUD_TEAM_MEMBERS, type CloudAccountView, type CloudInviteForMe, type CloudPlanChangePreview, type CloudTeam, type CloudTeamLogins, type CloudTeamRole, type CloudTeamView } from '@appubot/protocol';
import { AlertTriangle, ChevronDown, Copy, KeyRound, LogOut, Minus, MoreHorizontal, Pencil, Plus, RefreshCw, Search, Trash2, User, UserPlus, X } from '../../components/ui/icons';
import { Badge, Button, CachedImg, Dialog, FIELD_LABEL, Icon, Input, Menu, SettingsSegmented, Spinner, Switch, cn, type MenuItem } from '../../components/ui';
import { useNow } from '../../lib/hooks';
import { isDecoded } from '../../lib/imageCache';
import { t, tn, useT } from '../../lib/i18n';
import { ui } from '../../lib/store';
import { SettingsGroup } from '../settings/sections/shared';
import { TEAM_LOGINS_TITLE, TEAM_PEOPLE_TITLE } from '../settings/nav';
import {
  acceptInvite, busyKey, changePlan, declineInvite, inviteToTeam, leaveTeam, loadTeam, openBilling, previewPlanChange, removeMember, renameComputer, renameTeam, resendInvite,
  revokeInvite, setMemberRole, setTeamLogins, useCloud,
} from './cloudAccount';
import { forgetTeamCloud } from './cloudClient';
import { openSupport } from '../support/support';
import { brainOwnView, cloudPhase, inviteEmails, memberRows, ownComputerName, perText, planCard, planName, seatCheck, seatsFree, teamAsView } from './cloudView';
import { teamComputerLong } from './names';
import { LinkRow, PlanCardBox, QuietLink, RowIcon, TeamTile, type Fact } from './PlanParts';

/*
 * The team's parts of Settings (Work plans, plan §6.11; the 2026-11-05 revamp, direction A "Plan cards"): the team's
 * card (its tile, rename, Invite people, then people and seats, plan and your role), its people as a list (Everyone |
 * Invited, a search, a role menu and a ⋯ menu per row), the invite dialog (several emails at once; when they don't fit
 * the seats left it offers to add seats, previewed and then charged), the remove dialog ("Also drop their seat" with
 * the new price), AI sign-ins as two choice cards and a danger zone (leave; admins cancel the team's plan). Members see
 * everything read-only. Billing uses the seats dialog and the invite card too, Account the invites.
 */

const isBusy = (k: string, team?: string) => (s: { busy: Partial<Record<string, true>> }) => !!s.busy[busyKey(k, team)];

/** under this many pixels two letters are too small to read, and the first stands alone */
const TWO_LETTERS_FROM = 24;

/**
 * A person's round avatar: their profile picture (`CloudAccount.photoUrl`, https only, loaded without a referrer) once
 * it is here, until then and without one their initials (chat-core's `personInitials`: the name's, else the email's) in
 * the muted colour on quiet grey, or a person where there is no letter. `dashed` is someone invited who hasn't joined.
 */
export function PersonAvatar({ email, name, size = 32, dashed, photoUrl }: { email: string; name?: string | undefined; size?: number; dashed?: boolean; photoUrl?: string }) {
  const photo = dashed ? null : profilePhoto(photoUrl, size * 2);
  const [tried, setTried] = useState<{ src: string; loaded: boolean } | null>(null);
  const loaded = !!photo && (tried?.src === photo ? tried.loaded : isDecoded(photo));
  const failed = tried?.src === photo && !tried.loaded;
  const initials = personInitials(email, name);
  const small = size < TWO_LETTERS_FROM;
  const letters = small ? (/^\P{M}\p{M}*/u.exec(initials)?.[0] ?? '') : initials;
  const px = dashed ? size - 6 : size;
  const circle = (
    <span
      aria-hidden
      className={cn('relative flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full bg-surface-3 font-medium leading-none text-muted', dashed && 'opacity-60')}
      style={{ width: px, height: px, fontSize: size * (small ? 0.62 : 0.38) }}
    >
      {loaded ? null : letters || <User size={px * 0.56} />}
      {photo && !failed ? (
        <CachedImg
          alt=""
          src={photo}
          referrerPolicy="no-referrer"
          draggable={false}
          onLoad={() => setTried({ src: photo, loaded: true })}
          onError={() => setTried({ src: photo, loaded: false })}
          className="absolute inset-0 size-full object-cover"
        />
      ) : null}
    </span>
  );
  if (!dashed) return circle;
  return (
    <span aria-hidden className="flex shrink-0 rounded-full border border-dashed border-[color-mix(in_srgb,var(--ab-fg)_36%,transparent)] p-[2px]" style={{ width: size, height: size }}>
      {circle}
    </span>
  );
}

/** One invite addressed to this person: the team's tile, who asked, Decline / Join. */
export function InviteCard({ invite: i }: { invite: CloudInviteForMe }) {
  const t = useT();
  const busy = useCloud((s) => s.busy);
  const now = useNow();
  return (
    <div className="flex flex-col gap-3 rounded-card border border-[color-mix(in_srgb,var(--ab-accent)_35%,transparent)] bg-[color-mix(in_srgb,var(--ab-accent)_7%,transparent)] p-4 sm:flex-row sm:items-center sm:gap-4">
      <div className="flex min-w-0 flex-1 items-center gap-3.5">
        <TeamTile name={i.teamName} size={40} />
        <div className="min-w-0">
          <p className="text-copy font-medium text-fg">{i.invitedBy ? t('cloud.teams.invite.fromBy', { by: i.invitedBy, team: i.teamName }) : t('cloud.teams.invite.from', { team: i.teamName })}</p>
          <p className="text-ui text-muted">{t(i.role === 'admin' ? 'cloud.teams.invite.lineAdmin' : 'cloud.teams.invite.lineMember', { computer: teamComputerLong(i.teamName), date: shortDate(i.expiresAt, now) })}</p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button size="sm" variant="ghost" loading={!!busy[busyKey(`decline-${i.id}`)]} onClick={() => void declineInvite(i.id)}>{t('cloud.teams.decline')}</Button>
        <Button size="sm" variant="primary" loading={!!busy[busyKey(`accept-${i.id}`)]} onClick={() => void acceptInvite(i.id)}>{t('cloud.teams.join', { team: i.teamName })}</Button>
      </div>
    </div>
  );
}

/** Invites addressed to this person (Settings › Account). */
export function InvitesGroup({ view }: { view: CloudAccountView }) {
  const t = useT();
  const invites = view.account?.invites ?? [];
  if (!invites.length) return null;
  return (
    <SettingsGroup title={t('cloud.teams.invites')} bare>
      <div className="flex flex-col gap-2.5">{invites.map((i) => <InviteCard key={i.id} invite={i} />)}</div>
    </SettingsGroup>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Seats

/** "−  5 seats  +" */
/** what people are invited to and removed from: the person's own cloud, a shared plan's computer, or a team by its bare name */
const placeName = (view: CloudAccountView, team: CloudTeam): string =>
  !team.workspace ? team.name : team.id === view.account?.id && brainOwnView(view) ? ownComputerName(view) : computerDisplayName({ team: team.name });

function SeatStepper({ value, min, max, onChange }: { value: number; min: number; max: number; onChange: (n: number) => void }) {
  const t = useT();
  return (
    <div className="ab-pill squircle inline-flex h-8 items-center overflow-hidden rounded-control bg-surface-2">
      <Button size="icon-sm" variant="ghost" icon={Minus} aria-label={t('cloud.teams.seatFewer')} disabled={value <= min} onClick={() => onChange(value - 1)} className="rounded-e-none" />
      <output className="min-w-[84px] border-x border-[var(--ab-hairline)] px-2 text-center text-copy font-medium text-fg tabular-nums">{tn('cloud.teams.seatsCount', value)}</output>
      <Button size="icon-sm" variant="ghost" icon={Plus} aria-label={t('cloud.teams.seatMore')} disabled={value >= max} onClick={() => onChange(value + 1)} className="rounded-s-none" />
    </div>
  );
}

/**
 * Admins: change the seats, a preview of what it costs before anything changes (more apply now and are charged for the
 * time left; fewer wait for the renewal).
 */
export function SeatsDialog({ view, t: entry, open, onClose }: { view: CloudAccountView; t: CloudTeamView; open: boolean; onClose: () => void }) {
  const t = useT();
  const team = entry.team;
  const plans = view.catalog?.work?.plans ?? [];
  const work = plans.find((p) => p.id === team.plan);
  const interval = team.interval ?? 'monthly';
  const seatsNow = team.scheduledSeats ?? team.seats ?? team.used;
  const [seats, setSeats] = useState(seatsNow);
  const [preview, setPreview] = useState<CloudPlanChangePreview | null>(null);
  const previewing = useCloud(isBusy('previewPlanChange', team.id));
  const changing = useCloud(isBusy('changePlan', team.id));
  useEffect(() => { if (open) { setSeats(seatsNow); setPreview(null); } }, [open, seatsNow]);
  const check = seatCheck(team, seats, plans);
  const per = work?.perMember[interval];
  const after = work ? workPrice(work, seats, interval) : undefined;
  const dirty = seats !== seatsNow;
  const ask = async () => { const p = await previewPlanChange(team.plan!, interval, team.id, seats); if (p) setPreview(p); };
  const confirm = async () => { if (await changePlan(team.plan!, interval, team.id, seats)) { void loadTeam(team.id); onClose(); } };
  const more = seats > seatsNow;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="md"
      step={preview ? 'review' : 'seats'}
      title={preview ? tn(more ? 'cloud.teams.addSeatsAsk' : 'cloud.teams.removeSeatsAsk', Math.abs(seats - seatsNow)) : t('cloud.teams.seatsOn', { team: team.name })}
      description={preview
        ? (preview.when === 'immediate'
          ? (preview.chargeNow ? tn('cloud.teams.seatsNowCharged', seats, { team: team.name, amount: preview.chargeNow.display }) : tn('cloud.teams.seatsNow', seats, { team: team.name }))
          : t('cloud.teams.seatsLater', { team: team.name, from: seatsNow, date: shortDate(preview.effectiveAt), count: seats }))
        : per ? t(interval === 'yearly' ? 'cloud.teams.seatsHow.year' : 'cloud.teams.seatsHow.month', { price: per.display }) : t('cloud.teams.seatsHow')}
      footer={(
        <>
          <Button variant="ghost" onClick={preview ? () => setPreview(null) : onClose}>{preview ? t('common.back') : t('common.cancel')}</Button>
          {preview
            ? <Button variant="primary" loading={changing} onClick={() => void confirm()}>{preview.when === 'immediate' ? t('cloud.teams.addSeats') : t('cloud.teams.lowerAtRenewal')}</Button>
            : <Button variant="primary" disabled={!dirty || !check.ok} loading={previewing} onClick={() => void ask()}>{t('cloud.teams.review')}</Button>}
        </>
      )}
    >
      {preview ? (
        (preview.recurring ?? after) ? <p className="text-copy text-fg-2 tabular-nums">{t('billing.change.from', { price: priceText((preview.recurring ?? after)!) })}</p> : null
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-4">
            <span className="text-copy text-fg-2">{t('cloud.teams.onTeam', { people: peopleText(team.used) })}</span>
            <SeatStepper value={seats} min={Math.max(team.minMembers, CLOUD_TEAM_MEMBERS.min)} max={CLOUD_TEAM_MEMBERS.max} onChange={setSeats} />
          </div>
          {dirty ? (
            <p className={cn('text-ui tabular-nums', check.ok ? 'text-muted' : 'text-warning')}>
              {check.ok ? (after ? t('billing.change.from', { price: priceText(after) }) : '') : check.reason}
            </p>
          ) : null}
          {!check.ok && seats > team.maxMembers ? (
            <div><Button size="sm" variant="outline" onClick={() => { onClose(); ui.openPlans({ kind: 'team', team: team.id }); }}>{t('cloud.teams.changeInBilling')}</Button></div>
          ) : null}
        </div>
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// The team's card

/** The team at the top of Settings › Team: tile, name (admins rename it), Invite people, then people, plan and role. */
export function TeamHeader({ view, t: entry, onInvite, onSeats }: { view: CloudAccountView; t: CloudTeamView; onInvite: () => void; onSeats: () => void }) {
  const t = useT();
  const team = entry.team;
  const admin = team.canManage;
  const now = useNow();
  const [renaming, setRenaming] = useState(false);
  const active = team.people.filter((p) => p.status === 'active').length || team.members;
  const invited = team.people.filter((p) => p.status === 'invited').length;
  const tv = teamAsView(view, entry);
  const card = planCard(tv, cloudPhase(tv), now);
  const work = team.plan ? view.catalog?.work?.plans.find((p) => p.id === team.plan) : undefined;
  const interval = team.interval ?? 'monthly';
  const price = work && team.seats ? workPrice(work, team.seats, interval) : undefined;
  const plan = team.plan ? planName(view, team.plan) : '';
  const mine = !!team.workspace && team.id === view.account?.id;
  const ownPlan = mine && view.account?.plan ? planName(view, view.account.plan) : '';
  const facts: Fact[] = mine ? [
    {
      label: t('cloud.teams.fact.people'),
      value: invited ? t('cloud.teams.fact.peopleInvited', { active, invited }) : peopleText(active),
      ...(team.seats ? { meter: team.used / team.seats } : {}),
      sub: team.seats ? planSeatsText(team.seats) : undefined,
    },
    { label: t('cloud.teams.fact.plan'), value: ownPlan || t('cloud.teams.fact.noPlan'), sub: <QuietLink onClick={() => ui.openBilling()}>{t('cloud.teams.fact.billing')}</QuietLink> },
  ] : team.workspace ? [
    { label: t('cloud.teams.fact.people'), value: String(active), sub: t('cloud.teams.fact.onTeam', { team: computerDisplayName({ team: team.name }) }) },
    { label: t('cloud.teams.fact.role'), value: t('cloud.teams.member'), sub: teamRoleNote('member').replace(/\.$/, '') },
  ] : admin ? [
    {
      label: t('cloud.teams.fact.people'),
      value: invited ? t('cloud.teams.fact.peopleInvited', { active, invited }) : peopleText(active),
      ...(team.seats ? { meter: team.used / team.seats } : {}),
      sub: team.seats ? <>{t('cloud.teams.fact.seatsOf', { used: team.used, seats: team.seats })} · <QuietLink onClick={onSeats}>{t('billing.changeSeats')}</QuietLink></> : undefined,
    },
    {
      label: t('cloud.teams.fact.plan'),
      value: plan ? `${plan}${price ? ` · ${perText(price)}` : ''}` : t('cloud.teams.fact.noPlan'),
      sub: <>{card?.billing ? `${card.billing.replace(/ on /, ' ')} · ` : ''}<QuietLink onClick={() => ui.openBilling()}>{t('cloud.teams.fact.billing')}</QuietLink></>,
    },
    { label: t('cloud.teams.fact.role'), value: t('cloud.teams.admin'), sub: t('cloud.teams.adminNote') },
  ] : [
    { label: t('cloud.teams.fact.people'), value: String(active), sub: t('cloud.teams.fact.onTeam', { team: team.name }) },
    { label: t('cloud.teams.fact.plan'), value: plan || t('cloud.teams.fact.noPlan'), sub: t('cloud.teams.fact.adminsBill') },
    { label: t('cloud.teams.fact.role'), value: t('cloud.teams.member'), sub: teamRoleNote('member').replace(/\.$/, '') },
  ];
  return (
    <>
      <PlanCardBox
        tile={<TeamTile name={team.name} size={52} />}
        title={<span className="text-lead">{mine && brainOwnView(view) ? ownComputerName(view) : mine && view.account?.name ? computerDisplayName({ person: view.account.name }) : computerDisplayName({ team: team.name })}</span>}
        badges={admin && !team.workspace ? <Button size="icon-xs" variant="ghost" icon={Pencil} aria-label={t('cloud.teams.renameAria', { team: team.name })} onClick={() => setRenaming(true)} /> : null}
        line={team.workspace ? undefined : t('cloud.teams.line', { computer: teamComputerLong(team.name) })}
        actions={admin ? <Button size="md" variant="primary" icon={UserPlus} onClick={onInvite}>{t('cloud.teams.invitePeople')}</Button> : null}
        facts={facts}
      />
      {admin && !team.workspace ? <RenameDialog t={entry} open={renaming} onClose={() => setRenaming(false)} /> : null}
    </>
  );
}

/** The team's name, changed by someone who manages it (the Team page's pencil, and the menu under a team computer's name). */
export function RenameDialog({ t: entry, open, onClose }: { t: CloudTeamView; open: boolean; onClose: () => void }) {
  const t = useT();
  const busy = useCloud(isBusy('rename', entry.team.id));
  return (
    <NameDialog
      open={open} onClose={onClose} current={entry.team.name} busy={busy}
      title={t('cloud.teams.rename')} description={t('cloud.teams.rename.desc')} label={t('cloud.teams.name')}
      onSave={(name) => renameTeam(entry.team.id, name)}
    />
  );
}

/** The name of one of the person's own cloud computers, changed from the menu under its name (the team's dialog, with no line under its title). */
export function RenameComputerDialog({ computer, open, onClose }: { computer: { id: string; name: string }; open: boolean; onClose: () => void }) {
  const t = useT();
  const busy = useCloud(isBusy('rename', computer.id));
  return (
    <NameDialog
      open={open} onClose={onClose} current={computer.name} busy={busy}
      title={t('common.rename')} label={t('bots.name')}
      onSave={(name) => renameComputer(computer.id, name)}
    />
  );
}

/** One field for a name (a team's, a computer's, a bot's): Save once it is a new name of 60 characters at most. */
export function NameDialog({ open, onClose, current, busy, title, description, label, onSave, max = 60 }: {
  open: boolean; onClose: () => void; current: string; busy: boolean; title: string; description?: string; label: string;
  /** true: taken (the dialog closes); false: not (its own error said why); words: why not, shown under the field */
  onSave: (name: string) => Promise<boolean | string>;
  /** the longest name it takes */
  max?: number;
}) {
  const t = useT();
  const [name, setName] = useState(current);
  const [saving, setSaving] = useState(false);
  /** why the name wasn't taken (`onSave` answered in words) */
  const [problem, setProblem] = useState('');
  // the name as it is when the dialog opens; one changing underneath (the bot renaming itself) leaves what is typed
  useEffect(() => { if (open) { setName(current); setProblem(''); setSaving(false); } }, [open]);
  const ok = !!name.trim() && name.trim().length <= max && name.trim() !== current;
  const save = async () => {
    if (!ok || saving) return;
    setSaving(true);
    const done = await onSave(name.trim()).finally(() => setSaving(false));
    if (done === true) onClose();
    else if (typeof done === 'string') setProblem(done);
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="sm"
      title={title}
      {...(description ? { description } : {})}
      footer={<><Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button><Button variant="primary" disabled={!ok} loading={busy || saving} onClick={() => void save()}>{t('cloud.teams.save')}</Button></>}
    >
      <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Input value={name} onChange={(e) => { setName(e.target.value); setProblem(''); }} maxLength={max} aria-label={label} aria-invalid={!!problem} autoFocus className="w-full" />
        {problem ? <p role="alert" className="mt-2 text-note text-danger">{problem}</p> : null}
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// People

/** The role picker on a person's row (admins): "Member ⌄" / "Admin ⌄". */
function RolePicker({ team, id, role, email }: { team: string; id: string; role: CloudTeamRole; email: string }) {
  const t = useT();
  const label = role === 'admin' ? t('cloud.teams.admin') : t('cloud.teams.member');
  return (
    <Menu
      align="start"
      items={(['member', 'admin'] as const).map((r) => ({
        label: r === 'admin' ? t('cloud.teams.admin') : t('cloud.teams.member'),
        hint: <span className="text-tiny text-muted">{r === 'admin' ? t('cloud.teams.adminNote') : t('cloud.teams.memberNote')}</span>,
        current: r === role,
        onSelect: () => { if (r !== role) void setMemberRole(team, id, r); },
      }))}
      trigger={(p) => (
        <Button {...p} size="sm" variant="outline" aria-label={t('cloud.teams.roleOf', { email, role: label })}>
          {label}
          <Icon icon={ChevronDown} size={12} className="text-muted" />
        </Button>
      )}
    />
  );
}

const copy = (text: string) => { void navigator.clipboard?.writeText(text).catch(() => {}); };
const ROW_GRID = 'team-row grid grid-cols-[minmax(0,1fr)_104px_112px_28px] items-center gap-3 px-4 py-2.5';

/** The team's people: everyone sees the list; admins change roles, remove people, resend and take invites back. */
export function PeopleGroup({ view, t: entry }: { view: CloudAccountView; t: CloudTeamView }) {
  const t = useT();
  const team = entry.team;
  const now = useNow();
  const admin = team.canManage;
  const busy = useCloud((s) => s.busy);
  const rows = memberRows(team, now);
  const invitedCount = rows.filter((r) => r.invited).length;
  const [tab, setTab] = useState<'all' | 'invited'>('all');
  const [query, setQuery] = useState('');
  const [removing, setRemoving] = useState<{ id: string; email: string; invited: boolean } | null>(null);
  const shown = rows
    .filter((r) => (tab === 'invited' ? r.invited : admin || !r.invited))
    .filter((r) => !query.trim() || r.email.toLowerCase().includes(query.trim().toLowerCase()));
  const everyone = admin ? rows.length : rows.filter((r) => !r.invited).length;
  return (
    <SettingsGroup title={TEAM_PEOPLE_TITLE} bare>
      <div className="squircle overflow-hidden rounded-card bg-surface shadow-raised">
        <div className="team-find flex items-center gap-2 border-b border-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)] px-3 py-2.5">
          <div role="tablist" aria-label={t('cloud.teams.people')} className="flex gap-0.5">
            <TabButton on={tab === 'all'} onClick={() => setTab('all')} label={t('cloud.teams.everyone')} count={everyone} />
            {admin && invitedCount ? <TabButton on={tab === 'invited'} onClick={() => setTab('invited')} label={t('cloud.view.invited')} count={invitedCount} /> : null}
          </div>
          <span className="flex-1" />
          <label className="relative w-56 max-w-[45%]">
            <Icon icon={Search} size={14} className="pointer-events-none absolute top-1/2 start-3 -translate-y-1/2 text-muted" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('cloud.teams.search')} aria-label={t('cloud.teams.search')} beside="xs" className="ps-8" spellCheck={false} />
          </label>
        </div>
        {shown.map((r) => {
          const role = team.people.find((m) => m.id === r.id)?.role ?? 'member';
          const spin = !!(busy[busyKey(`role-${r.id}`, team.id)] || busy[busyKey(`remove-${r.id}`, team.id)] || busy[busyKey(`resend-${r.id}`, team.id)] || busy[busyKey(`revoke-${r.id}`, team.id)]);
          const menu: (MenuItem | 'separator')[] = r.invited ? [
            { label: t('cloud.teams.resend'), icon: RefreshCw, onSelect: () => void resendInvite(team.id, r.id) },
            { label: t('cloud.teams.copyEmail'), icon: Copy, onSelect: () => copy(r.email) },
            'separator',
            { label: t('cloud.teams.takeBackInvite'), icon: X, danger: true, onSelect: () => setRemoving({ id: r.id, email: r.email, invited: true }) },
          ] : [
            ...(team.workspace ? [] : [{ label: role === 'admin' ? t('cloud.teams.makeMember') : t('cloud.teams.makeAdmin'), icon: User, onSelect: () => void setMemberRole(team.id, r.id, role === 'admin' ? 'member' : 'admin') }]),
            { label: t('cloud.teams.copyEmail'), icon: Copy, onSelect: () => copy(r.email) },
            'separator',
            { label: t('cloud.teams.removeFrom', { team: placeName(view, team) }), icon: Trash2, danger: true, onSelect: () => setRemoving({ id: r.id, email: r.email, invited: false }) },
          ];
          return (
            <div key={r.id} className={cn(ROW_GRID, 'border-t border-[color-mix(in_srgb,var(--ab-fg)_5%,transparent)] first-of-type:border-t-0')}>
              <div className="flex min-w-0 items-center gap-3">
                <PersonAvatar email={r.email} dashed={r.invited} {...(r.you && view.account ? { name: view.account.name, photoUrl: view.account.photoUrl } : {})} />
                <div className="min-w-0">
                  <p className="flex min-w-0 items-center gap-1.5 text-copy font-medium text-fg">
                    <span className="selectable truncate">{r.email}</span>
                    {r.you ? <span className="shrink-0 font-normal text-muted">{t('cloud.teams.you')}</span> : null}
                  </p>
                  {r.invited ? <p className={cn('truncate text-note', r.expired ? 'text-warning' : 'text-muted')}>{r.line}</p> : null}
                </div>
              </div>
              <div className="justify-self-start">
                {admin && !r.invited && !team.workspace ? <RolePicker team={team.id} id={r.id} role={role} email={r.email} />
                  : admin ? <span className="text-ui text-muted">{r.role}</span>
                  : <Badge tone={role === 'admin' ? 'accent' : 'neutral'}>{r.role}</Badge>}
              </div>
              <div className="justify-self-start">
                {r.invited ? <Badge tone={r.expired ? 'danger' : 'warning'}>{r.expired ? t('cloud.teams.expired') : t('cloud.teams.pending')}</Badge>
                  : <span className="text-ui text-muted tabular-nums">{r.line}</span>}
              </div>
              <div className="flex justify-end">
                {spin ? <Spinner size={14} className="text-muted" /> : admin && !r.you ? (
                  <Menu align="end" items={menu} trigger={(p) => <Button {...p} size="icon-xs" variant="ghost" icon={MoreHorizontal} aria-label={t('billing.moreFor', { name: r.email })} />} />
                ) : null}
              </div>
            </div>
          );
        })}
        {!shown.length ? <p className="px-4 py-6 text-center text-copy text-muted">{query ? t('cloud.teams.noMatch', { query }) : t('cloud.teams.empty')}</p> : null}
      </div>
      <RemoveDialog view={view} t={entry} removing={removing} onClose={() => setRemoving(null)} />
    </SettingsGroup>
  );
}

function TabButton({ on, onClick, label, count }: { on: boolean; onClick: () => void; label: string; count: number }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={on}
      onClick={onClick}
      className={cn('ab-pill squircle h-control-sm rounded-md px-2.5 text-copy outline-none', on ? 'bg-surface-3 text-fg' : 'text-muted hover:text-fg')}
    >
      {label}<span className="ms-1.5 text-muted tabular-nums">{count}</span>
    </button>
  );
}

/** Remove someone or take an invite back, with "Also drop their seat" (on by default) and what the team then pays. */
function RemoveDialog({ view, t: entry, removing, onClose }: { view: CloudAccountView; t: CloudTeamView; removing: { id: string; email: string; invited: boolean } | null; onClose: () => void }) {
  const t = useT();
  const team = entry.team;
  const now = useNow();
  const busy = useCloud((s) => s.busy);
  const [dropSeat, setDropSeat] = useState(true);
  useEffect(() => { if (removing) setDropSeat(true); }, [removing]);
  const plans = view.catalog?.work?.plans ?? null;
  const drop = seatDropOffer(team, plans, now);
  const interval = team.subscription?.interval ?? team.interval ?? 'monthly';
  const per = plans?.find((p) => p.id === team.plan)?.perMember[interval];
  const confirm = async () => {
    if (!removing) return;
    const drops = !team.workspace && drop.offer && dropSeat;
    const ok = removing.invited ? await revokeInvite(team.id, removing.id, drops) : await removeMember(team.id, removing.id, drops);
    if (ok) onClose();
  };
  const loading = !!(removing && (busy[busyKey(`remove-${removing.id}`, team.id)] || busy[busyKey(`revoke-${removing.id}`, team.id)]));
  return (
    <Dialog
      open={!!removing}
      onClose={onClose}
      size="md"
      title={removing?.invited ? t('cloud.teams.takeBackAsk', { email: removing.email }) : t('cloud.teams.removeAsk', { email: removing?.email ?? '' })}
      description={removing?.invited ? t('cloud.teams.linkStops') : t('shared.workspace.theyLose', { team: placeName(view, team) })}
      footer={(
        <>
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="danger" loading={loading} onClick={() => void confirm()}>{removing?.invited ? t('cloud.teams.takeBack') : t('cloud.teams.remove')}</Button>
        </>
      )}
    >
      {team.workspace ? null : drop.offer ? (
        <label className="flex cursor-pointer items-start gap-3 rounded-card bg-surface-2 p-3">
          <Switch checked={dropSeat} onChange={setDropSeat} label={cloudText('dropSeatQuestion')} className="mt-0.5" />
          <span className="min-w-0">
            <span className="block text-copy font-medium text-fg">{t('cloud.teams.dropSeat')}</span>
            <span className="block text-note text-muted tabular-nums">
              {dropSeat
                ? dropWords(drop, per?.display, now)
                : tn('cloud.teams.drop.keep', drop.from)}
            </span>
          </span>
        </label>
      ) : (
        <p className="text-note text-muted">{drop.reason ? t('cloud.teams.seatStaysWhy', { reason: drop.reason }) : t('cloud.teams.seatStays')}</p>
      )}
    </Dialog>
  );
}

/** "From 3 Dec: 3 seats, $69 a month (saves $20). Until then…" */
function dropWords(drop: ReturnType<typeof seatDropOffer>, saves: string | undefined, now: number): string {
  const details = `${tn('cloud.teams.seatsCount', drop.to)}${drop.price ? `, ${priceText(drop.price)}` : ''}${saves ? ` ${t('cloud.teams.drop.saves', { amount: saves })}` : ''}`;
  return drop.at ? t('cloud.teams.drop.from', { date: shortDate(drop.at, now), details }) : t('cloud.teams.drop.fromRenewal', { details });
}

// ---------------------------------------------------------------------------------------------------------------
// Inviting

/**
 * Invite several people at once: emails as chips (commas, spaces or Enter), a role, and when they don't fit the seats
 * left, an offer to add the seats (previewed, then charged for the time left) or a way to a bigger plan.
 */
export function InviteDialog({ view, t: entry, open, onClose }: { view: CloudAccountView; t: CloudTeamView; open: boolean; onClose: () => void }) {
  const t = useT();
  const team = entry.team;
  const [text, setText] = useState('');
  const [emails, setEmails] = useState<string[]>([]);
  const [bad, setBad] = useState<string[]>([]);
  const [role, setRole] = useState<CloudTeamRole>('member');
  const [sending, setSending] = useState(false);
  const [preview, setPreview] = useState<CloudPlanChangePreview | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const previewing = useCloud(isBusy('previewPlanChange', team.id));
  const changing = useCloud(isBusy('changePlan', team.id));
  useEffect(() => { if (open) { setText(''); setEmails([]); setBad([]); setRole('member'); setPreview(null); } }, [open]);

  const onTeam = useMemo(() => new Set(team.people.map((p) => p.email.toLowerCase())), [team.people]);
  const pending = inviteEmails(text);
  const all = [...emails, ...pending.emails.filter((e) => !emails.includes(e) && !onTeam.has(e))];
  const free = seatsFree(team);
  const short = Math.max(0, all.length - free);
  const plans = view.catalog?.work?.plans ?? [];
  const interval = team.interval ?? 'monthly';
  const per = plans.find((p) => p.id === team.plan)?.perMember[interval];
  const target = (team.scheduledSeats ?? team.seats ?? team.used) + short;
  const check = seatCheck(team, target, plans);
  // a person's own plan: its seats are the plan's (no seat to add); past them, a bigger plan or a word with us
  const ws = !!team.workspace;
  const planNow = ws && view.account?.plan ? planName(view, view.account.plan) : '';
  const seatsNow = team.scheduledSeats ?? team.seats ?? team.maxMembers;

  const commit = (raw = text) => {
    const { emails: got, bad: wrong } = inviteEmails(raw);
    const fresh = got.filter((e) => !emails.includes(e));
    const already = fresh.filter((e) => onTeam.has(e));
    setEmails((cur) => [...cur, ...fresh.filter((e) => !onTeam.has(e) && !cur.includes(e))]);
    setBad((cur) => [...cur, ...wrong, ...already].filter((b, i, a) => a.indexOf(b) === i));
    setText('');
    setPreview(null);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',' || e.key === ' ' || e.key === 'Tab') {
      if (text.trim()) { e.preventDefault(); commit(); }
    } else if (e.key === 'Backspace' && !text) {
      if (bad.length) setBad((b) => b.slice(0, -1)); else setEmails((m) => m.slice(0, -1));
    }
  };
  const addSeats = async () => { const p = await previewPlanChange(team.plan!, interval, team.id, target); if (p) setPreview(p); };
  const confirmSeats = async () => { if (await changePlan(team.plan!, interval, team.id, target)) { setPreview(null); await loadTeam(team.id); } };
  const send = async () => {
    commit();
    const list = all;
    if (!list.length || short > 0) return;
    setSending(true);
    const failed: string[] = [];
    for (const email of list) if (!(await inviteToTeam(team.id, email, role))) failed.push(email);
    setSending(false);
    if (failed.length) setEmails(failed); else onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="md"
      title={t('cloud.teams.inviteTo', { team: placeName(view, team) })}
      description={t('cloud.teams.invite.desc', { seats: [free ? tn('cloud.teams.seatsLeft', free) : t('cloud.teams.noSeatsLeft'), per && !ws ? t(interval === 'yearly' ? 'cloud.teams.extraYear' : 'cloud.teams.extraMonth', { price: per.display }) : ''].filter(Boolean).join(' · ') })}
      footer={(
        <>
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={!all.length || short > 0} loading={sending} onClick={() => void send()}>
            {all.length > 1 ? tn('cloud.teams.sendInvites', all.length) : t('cloud.teams.sendInvite')}
          </Button>
        </>
      )}
    >
      <div className="flex flex-col gap-4">
        <div
          className="flex min-h-16 cursor-text flex-wrap content-start items-center gap-1.5 squircle rounded-form bg-surface-2 p-2 transition-shadow"
          onClick={() => input.current?.focus()}
        >
          {emails.map((e) => <Chip key={e} label={e} onRemove={() => setEmails((m) => m.filter((x) => x !== e))} />)}
          {bad.map((e) => <Chip key={`bad-${e}`} label={e} bad title={onTeam.has(e) ? t('cloud.teams.alreadyOn') : t('cloud.teams.notEmail')} onRemove={() => setBad((m) => m.filter((x) => x !== e))} />)}
          <input
            ref={input}
            value={text}
            onChange={(e) => { const v = e.target.value; if (/[,;\s]/.test(v.slice(-1)) && v.trim()) commit(v); else setText(v); }}
            onKeyDown={onKey}
            onBlur={() => { if (text.trim()) commit(); }}
            onPaste={(e) => { const v = e.clipboardData.getData('text'); if (/[,;\s]/.test(v.trim())) { e.preventDefault(); commit(`${text} ${v}`); } }}
            placeholder={emails.length || bad.length ? '' : t('cloud.teams.addEmails')}
            aria-label={t('cloud.teams.emailsAria')}
            spellCheck={false}
            autoComplete="off"
            className="h-7 min-w-40 flex-1 bg-transparent px-1 text-copy text-fg outline-none placeholder:text-muted"
          />
        </div>
        {bad.length ? <p className="-mt-2 text-note text-warning">{t(bad.some((b) => onTeam.has(b)) ? (bad.some((b) => !onTeam.has(b)) ? 'cloud.teams.bad.both' : 'cloud.teams.bad.onTeam') : 'cloud.teams.bad.notEmail')}</p> : null}
        {ws ? null : <div className="flex flex-col gap-1.5">
          <div className="flex items-baseline justify-between gap-3">
            <span className={FIELD_LABEL}>{t('cloud.teams.role')}</span>
            <span className="text-end text-note text-muted">{teamRoleNote(role)}</span>
          </div>
          <SettingsSegmented fill label={t('cloud.teams.role')} value={role} onChange={setRole} options={[{ value: 'member', label: t('cloud.teams.member') }, { value: 'admin', label: t('cloud.teams.admin') }]} />
        </div>}
        {short > 0 && ws ? (
          <div role="alert" className="flex items-center gap-2.5 rounded-card bg-warning-soft p-3 text-ui text-warning">
            <Icon icon={AlertTriangle} size={15} className="shrink-0" />
            <span className="min-w-0 flex-1">{t('shared.workspace.full', { plan: planNow, count: seatsNow })}</span>
            {seatsNow < CLOUD_SEATS_MAX ? <Button size="xs" variant="outline" className="shrink-0" onClick={() => { onClose(); ui.openPlans({ kind: 'team', team: entry.team.id }); }}>{t('billing.changePlan')}</Button> : null}
            <Button size="xs" variant="primary" className="shrink-0" onClick={() => openSupport()}>{contactPill().button}</Button>
          </div>
        ) : short > 0 ? (
          <div className="flex items-start gap-2.5 rounded-card bg-warning-soft p-3 text-ui text-warning">
            <Icon icon={AlertTriangle} size={15} className="mt-0.5 shrink-0" />
            <div className="min-w-0 flex-1">
              {!check.ok ? check.reason
                : preview ? [preview.chargeNow ? t('cloud.teams.chargedNow', { amount: preview.chargeNow.display }) : '', preview.recurring ? t('billing.change.from', { price: priceText(preview.recurring) }) : ''].filter(Boolean).join(' ')
                : tn('cloud.teams.short', short, { people: peopleText(all.length), left: free ? tn('cloud.teams.seatsCount', free) : t('cloud.teams.noSeats'), each: per ? ` (${t(interval === 'yearly' ? 'cloud.teams.eachYear' : 'cloud.teams.eachMonth', { price: per.display })})` : '' })}
            </div>
            {!check.ok ? (
              <Button size="xs" variant="outline" className="shrink-0" onClick={() => { onClose(); ui.openPlans({ kind: 'team', team: entry.team.id }); }}>{t('billing.changePlan')}</Button>
            ) : preview ? (
              <Button size="xs" variant="primary" className="shrink-0" loading={changing} onClick={() => void confirmSeats()}>{tn('cloud.teams.addSeatsN', short)}</Button>
            ) : (
              <Button size="xs" variant="primary" className="shrink-0" loading={previewing} onClick={() => void addSeats()}>{tn('cloud.teams.addSeatsN', short)}</Button>
            )}
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}

function Chip({ label, bad, title, onRemove }: { label: string; bad?: boolean; title?: string; onRemove: () => void }) {
  const t = useT();
  return (
    <span title={title} className={cn('ab-pill squircle inline-flex h-control-xs max-w-full items-center gap-1 rounded-md pe-0.5 ps-2 text-ui', bad ? 'bg-warning-soft text-warning' : 'bg-surface-3 text-fg')}>
      <span className="truncate">{label}</span>
      <button type="button" aria-label={t('cloud.teams.removeChip', { label })} onClick={(e) => { e.stopPropagation(); onRemove(); }} className="ab-pill flex size-5 items-center justify-center rounded text-current opacity-60 hover:opacity-100">
        <Icon icon={X} size={11} />
      </button>
    </span>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// AI sign-ins, leaving

const LOGIN_CARDS: Record<CloudTeamLogins, { title: 'cloud.teams.logins.own' | 'cloud.teams.logins.shared'; icon: typeof User }> = {
  own: { title: 'cloud.teams.logins.own', icon: User },
  shared: { title: 'cloud.teams.logins.shared', icon: KeyRound },
};

/**
 * AI sign-ins (§6.11): each person's own (the default), or one shared set an admin signs in, as two choice cards.
 * Admins pick; members see which it is. Switching loses nothing: every bot carries on under the other set.
 */
export function LoginsGroup({ t: entry }: { t: CloudTeamView }) {
  const t = useT();
  const team = entry.team;
  const admin = team.canManage;
  const logins: CloudTeamLogins = team.logins ?? 'own';
  const busy = useCloud(isBusy('logins', team.id));
  return (
    <SettingsGroup title={TEAM_LOGINS_TITLE} bare>
      <div role="radiogroup" aria-label={TEAM_LOGINS_TITLE} className="grid gap-2.5 sm:grid-cols-2">
        {teamLoginsOptions().map((o) => {
          const on = o.id === logins;
          const card = LOGIN_CARDS[o.id];
          return (
            <button
              key={o.id}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={!admin || busy}
              onClick={() => { if (!on) void setTeamLogins(team.id, o.id); }}
              className={cn(
                'ab-press squircle relative flex flex-col items-start gap-2.5 rounded-card p-4 text-start outline-none',
                on ? 'bg-[color-mix(in_srgb,var(--ab-accent)_8%,var(--ab-surface))] shadow-[inset_0_0_0_2px_var(--ab-accent)]'
                  : 'bg-surface shadow-raised',
                admin && !on && 'hover:shadow-raised-hover',
                !admin && !on && 'opacity-55',
                admin && 'cursor-pointer disabled:cursor-default',
              )}
            >
              <RowIcon><Icon icon={card.icon} size={16} /></RowIcon>
              {admin ? (
                <span aria-hidden className={cn('absolute top-4 end-4 size-4 rounded-full border-[1.5px]', on ? 'border-[5px] border-accent' : 'border-[color-mix(in_srgb,var(--ab-fg)_25%,transparent)]')} />
              ) : null}
              {on && busy ? <Spinner size={14} className="absolute top-4 end-4 text-muted" /> : null}
              <span>
                <span className="block text-copy font-medium text-fg">{t(card.title)}</span>
                <span className="mt-1 block text-ui text-muted">{o.description}</span>
              </span>
            </button>
          );
        })}
      </div>
      <p className="text-note text-muted">{cloudText(admin ? 'teamLoginsTermsNote' : 'teamLoginsMemberNote')}</p>
    </SettingsGroup>
  );
}

/** Leaving the team, and for admins closing it (cancelling its plan in the billing portal). */
export function DangerGroup({ t: entry }: { t: CloudTeamView }) {
  const t = useT();
  const team = entry.team;
  const [open, setOpen] = useState(false);
  const leaving = useCloud(isBusy('leave', team.id));
  const portal = useCloud(isBusy('portal', team.id));
  const leave = async () => { if (await leaveTeam(team.id)) { forgetTeamCloud(team.id); setOpen(false); } };
  const closes = team.canManage && !!team.plan && !team.subscription?.cancelAtPeriodEnd;
  return (
    <SettingsGroup title={t('cloud.teams.danger')} bare>
      <div className="divide-y divide-[color-mix(in_srgb,var(--ab-danger)_18%,transparent)] overflow-hidden rounded-card border border-[color-mix(in_srgb,var(--ab-danger)_32%,transparent)]">
        <LinkRow
          lead={null}
          title={t('cloud.teams.leave', { team: team.name })}
          description={t('shared.workspace.youLose', { computer: teamComputerLong(team.name) })}
          action={<Button size="sm" variant="danger" icon={LogOut} onClick={() => setOpen(true)}>{t('cloud.teams.leaveButton')}</Button>}
        />
        {closes ? (
          <LinkRow
            lead={null}
            title={t('cloud.teams.close', { team: team.name })}
            description={t('cloud.teams.close.desc', { days: keepDaysText(CLOUD_ENDED_KEEP_DAYS) })}
            action={<Button size="sm" variant="danger" loading={portal} onClick={() => void openBilling(team.id)}>{t('cloud.teams.cancelPlan')}</Button>}
          />
        ) : null}
      </div>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        size="md"
        title={t('cloud.teams.leaveAsk', { team: team.name })}
        description={t('shared.workspace.youLose', { computer: teamComputerLong(team.name) })}
        footer={(
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>{t('common.cancel')}</Button>
            <Button variant="danger" icon={LogOut} loading={leaving} onClick={() => void leave()}>{t('cloud.teams.leaveButton')}</Button>
          </>
        )}
      />
    </SettingsGroup>
  );
}

