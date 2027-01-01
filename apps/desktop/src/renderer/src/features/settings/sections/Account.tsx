import { useEffect, useState, type ReactNode } from 'react';
import { computerDisplayName, computerSlot, ownServers, planAlone, planGivesText, repairActive, fixOffer, serverSpecsText, serverState, type ServerState } from '@appubot/chat-core';
import type { CloudAccountView, CloudComputer, CloudTeamView, CloudWorkspaceView } from '@appubot/protocol';
import { ChevronDown, ChevronRight, LogOut, Trash2 } from '../../../components/ui/icons';
import {
  Badge, Button, Dialog, Icon, SETTINGS_ROW, SETTINGS_ROW_BUTTON, SETTINGS_ROW_DESCRIPTION, SETTINGS_ROW_TITLE, SettingsCard, Spinner, cn, type BadgeTone,
} from '../../../components/ui';
import { useNow } from '../../../lib/hooks';
import { machineParams, t, tn, useT } from '../../../lib/i18n';
import { useMacName } from '../../../lib/macName';
import { IS_WEB } from '../../../lib/platform';
import { ui } from '../../../lib/store';
import { deleteCloudAccount, fixStart, signOutOfCloud, useCloud } from '../../cloud/cloudAccount';
import { forgetCloud } from '../../cloud/cloudClient';
import { CloudSignIn } from '../../cloud/CloudSignIn';
import { InvitesGroup, PersonAvatar } from '../../cloud/CloudTeams';
import { CloudTile, MacTile, ServerTile } from '../../cloud/PlanParts';
import { RemoveServerDialog } from '../../cloud/RemoveServer';
import { FixComputerGroup } from '../../cloud/FixComputer';
import { useBotsHome } from '../../cloud/oneList';
import { brainOwnView, cloudPhase, computerAsView, extraComputers, hasComputer, hasPersonalPlan, ownComputerName, phaseWords, planName, teamAsView, type CloudPhase } from '../../cloud/cloudView';
import { useComputers } from '../../cloud/ComputerMenu';
import { nothingToPick } from '../../cloud/ComputerPicker';
import { useCloudRefresh } from '../../cloud/useCloudRefresh';
import { ACCOUNT_COMPUTERS_TITLE, ACCOUNT_YOU_TITLE, FIX_COMPUTER_TITLE, settingAnchorId } from '../nav';
import { SectionLoading, SettingRow, SettingsEmptyState, SettingsGroup } from './shared';

/*
 * Settings › Account (the redesign, PROPOSAL.md §3.2): who you are (the email, Sign out), your computers (the AppuBot
 * computer with Awake / Asleep, each team's, this Mac by its own name), each with a Manage that holds Fix your computer (Update /
 * Recover / Reset) and nothing else, then the ways to the plan (Billing) and to what was used (the Usage
 * page). No "Download my bots" (owner's call, 2026-11-07). Delete account sits under Sign out, asked first, only
 * where the account says `canDelete` (the backend's switch). Watching a computer's screen
 * lives in the right panel's Computer tab, switching computers in the sidebar's switcher; money is Billing's. A team's
 * people follow on the page (Team.tsx), and Sign out is set apart at its foot.
 */

const TONE: Partial<Record<CloudPhase, BadgeTone>> = {
  running: 'success', waking: 'accent', provisioning: 'accent', 'past-due': 'warning', ending: 'warning', 'on-hold': 'warning', suspended: 'danger', failed: 'warning',
};
const SPINS: CloudPhase[] = ['provisioning', 'waking'];

/** One computer: its tile, name, state badge and one line; Manage opens its Fix your computer rows under it. */
function ComputerRow({ tile, name, phase, view, line, computer, team, admin = true, action }: {
  tile: ReactNode; name: string; phase?: CloudPhase; view?: CloudAccountView; line: string;
  computer?: CloudComputer; team?: string; admin?: boolean; action?: ReactNode;
}) {
  const t = useT();
  const now = useNow();
  const offer = fixOffer(computer, admin);
  // opens by itself while a fix runs, or when asked (a notice's "Fix it", the dev mock's &fixdialog=)
  const [open, setOpen] = useState(() => (!team && !!fixStart.kind) || repairActive(computer?.repair));
  useEffect(() => { if (repairActive(computer?.repair)) setOpen(true); }, [computer?.repair]);
  const words = phase ? phaseWords(phase, view, now) : null;
  return (
    <>
      <div className={cn(SETTINGS_ROW, 'flex items-center gap-3')}>
        {tile}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className={cn(SETTINGS_ROW_TITLE, 'truncate')}>{name}</h3>
            {words ? (
              <Badge tone={TONE[phase!] ?? 'neutral'}>
                {SPINS.includes(phase!) ? <Spinner size={10} /> : null}{words.label}
              </Badge>
            ) : null}
          </div>
          <p className={cn('mt-0.5', SETTINGS_ROW_DESCRIPTION)}>{line}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {action}
          {offer.show ? (
            <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              {t('cloud.account.manage')}
              <Icon icon={open ? ChevronDown : ChevronRight} size={12} className="text-muted" />
            </Button>
          ) : null}
        </div>
      </div>
      {open && offer.show ? (
        <div id={team ? undefined : settingAnchorId(FIX_COMPUTER_TITLE)} className="scroll-mt-24 bg-[color-mix(in_srgb,var(--ab-fg)_2%,transparent)]">
          <p className={cn(SETTINGS_ROW, 'pb-0 text-note font-medium text-fg')}>{FIX_COMPUTER_TITLE}</p>
          <FixComputerGroup computer={computer} team={team} admin={admin} inline />
        </div>
      ) : null}
    </>
  );
}


const SERVER_BADGE: Record<ServerState, { key: string; tone: BadgeTone }> = {
  online: { key: 'shared.server.online', tone: 'success' },
  offline: { key: 'shared.server.offline', tone: 'neutral' },
  paused: { key: 'shared.server.paused', tone: 'warning' },
};

/**
 * One of the person's own servers: its tile, name, Online / Offline / Paused and its machine; Manage opens its
 * version and Remove this server under it. No plan, sleep, Fix your computer, backups or desktop: a server has none
 * of them here (it updates itself, and its files are on the person's own machine).
 */
function ServerRow({ entry }: { entry: CloudWorkspaceView }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const badge = SERVER_BADGE[serverState(entry)];
  return (
    <>
      <div className={cn(SETTINGS_ROW, 'flex items-center gap-3')}>
        <ServerTile size={36} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className={cn(SETTINGS_ROW_TITLE, 'truncate')}>{entry.name}</h3>
            <Badge tone={badge.tone}>{t(badge.key)}</Badge>
          </div>
          {entry.server ? <p className={cn('mt-0.5', SETTINGS_ROW_DESCRIPTION)}>{serverSpecsText(entry.server.specs)}</p> : null}
        </div>
        <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {t('cloud.account.manage')}
          <Icon icon={open ? ChevronDown : ChevronRight} size={12} className="text-muted" />
        </Button>
      </div>
      {open ? (
        <div className="bg-[color-mix(in_srgb,var(--ab-fg)_2%,transparent)]">
          <div className={cn(SETTINGS_ROW, 'flex items-center gap-3')}>
            <h3 className={cn(SETTINGS_ROW_TITLE, 'min-w-0 flex-1')}>{t('prefs.about.version')}</h3>
            <span className="selectable text-ui text-muted tabular-nums">{entry.server?.version ?? '—'}</span>
          </div>
          <div className={cn(SETTINGS_ROW, 'flex items-center gap-3')}>
            <h3 className={cn(SETTINGS_ROW_TITLE, 'min-w-0 flex-1')}>{t('shared.server.remove')}</h3>
            <Button size="sm" variant="danger" onClick={() => setRemoving(true)}>{t('prefs.providers.remove')}</Button>
          </div>
        </div>
      ) : null}
      <RemoveServerDialog server={removing ? { id: entry.id, name: entry.name } : null} onClose={() => setRemoving(false)} />
    </>
  );
}

/** what the computer row says under its name: the plan and the benefit, or what's going on */
function ownLine(view: CloudAccountView, phase: CloudPhase): string {
  const sub = view.account?.subscription;
  const plan = view.computer?.plan?.name ?? (sub ? planName(view, sub.plan) : '');
  if (phase === 'running' && planAlone(view)) return [plan, planGivesText(view.catalog, sub?.plan)].filter(Boolean).join(' · ');
  if (phase === 'running' || phase === 'asleep' || phase === 'stopped') return plan ? t('cloud.account.ownLine.plan', { plan }) : t('cloud.account.ownLine');
  return phaseWords(phase, view).line || plan;
}

function ComputersGroup({ view }: { view: CloudAccountView }) {
  const t = useT();
  const phase = cloudPhase(view);
  const personal = view.signedIn && hasPersonalPlan(view) && phase !== 'deleted';
  const teams = view.signedIn ? (view.teams ?? []) : [];
  const macName = useMacName();
  const { computers } = useComputers();
  // (a browser is no computer of its own: the web app lists only the ones the account has)
  if (IS_WEB && !personal && !extraComputers(view).length && !ownServers(view).length && !teams.length) return null;
  return (
    <SettingsGroup title={nothingToPick(view, computers) ? undefined : ACCOUNT_COMPUTERS_TITLE}>
      {personal ? (
        <ComputerRow
          tile={<CloudTile size={36} />}
          name={ownComputerName(view)}
          phase={phase === 'running' && !hasComputer(view) ? undefined : phase}
          view={view}
          line={ownLine(view, phase)}
          computer={view.computer}
        />
      ) : !IS_WEB && brainOwnView(view) ? <ComputerRow tile={<CloudTile size={36} />} name={ownComputerName(view)} line={t('billing.free')} /> : null}
      {extraComputers(view).map((x) => {
        // one more computer of the person's own reads as their first does: its state, its plan, its own Fix rows
        const cv = computerAsView(view, x);
        const p = cloudPhase(cv);
        return <ComputerRow key={x.id} tile={<CloudTile team={x.name} size={36} />} name={x.name} phase={p} view={cv} line={ownLine(cv, p)} computer={x.computer} team={computerSlot(x.id)} />;
      })}
      {ownServers(view).map((x) => <ServerRow key={x.id} entry={x} />)}
      {teams.map((x) => <TeamComputerRow key={x.team.id} view={view} entry={x} />)}
      {IS_WEB ? null : <ComputerRow tile={<MacTile size={36} />} name={macName} line={t('cloud.account.macLine')} />}
    </SettingsGroup>
  );
}

function TeamComputerRow({ view, entry }: { view: CloudAccountView; entry: CloudTeamView }) {
  const t = useT();
  const tv = teamAsView(view, entry);
  // (its bots in the cloud itself: its old computer has no state to show)
  const phase = cloudPhase(tv);
  const plan = entry.team.plan ? planName(view, entry.team.plan) : '';
  const line = [plan, entry.brain ? planGivesText(view.catalog, entry.team.plan ?? entry.computer?.plan?.id) : '', tn('cloud.account.sharedWith', entry.team.members), entry.team.canManage ? t('cloud.account.youAdmin') : ''].filter(Boolean).join(' · ');
  return (
    <ComputerRow
      tile={<CloudTile team={entry.team.name} size={36} />}
      name={computerDisplayName({ team: entry.team.name })}
      phase={entry.computer && !entry.brain ? phase : undefined}
      view={tv}
      line={line}
      computer={entry.brain ? undefined : entry.computer}
      team={entry.team.id}
      admin={entry.team.canManage}
      action={(
        <Button size="sm" variant="ghost" onClick={() => ui.openSettings('team')}>
          {t('cloud.account.team')}
          <Icon icon={ChevronRight} size={12} className="text-muted" />
        </Button>
      )}
    />
  );
}

/** A row that opens what it names: its name, where the plan stands beside it, and a chevron. */
function OpenRow({ title, value, onOpen }: { title: string; value?: string; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className={cn(SETTINGS_ROW, SETTINGS_ROW_BUTTON)}>
      <span className={cn(SETTINGS_ROW_TITLE, 'min-w-0 flex-1 truncate')}>{title}</span>
      {value ? <span className="min-w-0 truncate text-copy text-muted">{value}</span> : null}
      <Icon icon={ChevronRight} size={16} className="shrink-0 text-muted" />
    </button>
  );
}

/** The ways to the plan and to what was used, in one card: Billing (the plan's name beside it) and Usage. */
function PlanGroup({ view }: { view: CloudAccountView }) {
  const t = useT();
  const sub = view.signedIn ? view.account?.subscription : undefined;
  const plan = view.signedIn ? view.computer?.plan?.name ?? (sub ? planName(view, sub.plan) : '') : '';
  return (
    <SettingsGroup>
      <OpenRow title={t('settings.page.billing')} value={plan} onOpen={() => ui.openBilling()} />
      <OpenRow title={t('settings.page.usage')} onOpen={() => ui.openSettings('usage')} />
    </SettingsGroup>
  );
}

/** "Delete your account?", Delete account / Cancel: the account closed for good, then signed out here. */
function DeleteAccountDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const busy = useCloud((s) => !!s.busy.deleteAccount);
  const remove = async () => {
    if (await deleteCloudAccount()) { forgetCloud(); onClose(); }
  };
  return (
    <Dialog
      open={open}
      onClose={busy ? () => undefined : onClose}
      size="md"
      title={t('cloud.account.delete.ask')}
      description={t('cloud.account.delete.body', machineParams())}
      footer={(
        <>
          <Button variant="ghost" disabled={busy} onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="danger" loading={busy} onClick={() => void remove()}>{t('cloud.account.delete')}</Button>
        </>
      )}
    />
  );
}

/** Sign out, set apart at the foot of the page, and Delete account under it where the account offers it (nothing while signed out). */
export function AccountSignOut() {
  const t = useT();
  const signedIn = useCloud((s) => !!s.view?.signedIn);
  const canDelete = useCloud((s) => !!s.view?.account?.canDelete);
  const busy = useCloud((s) => !!s.busy.signOut);
  // "Your bots stay here": not where they are the account's
  const inCloud = useBotsHome() === 'account';
  const [asking, setAsking] = useState(false);
  if (!signedIn) return null;
  return (
    <SettingsCard>
      <SettingRow title={t('cloud.account.signOut')} description={IS_WEB || inCloud ? undefined : t('cloud.account.signOut.desc', machineParams())}>
        <Button size="sm" variant="secondary" icon={LogOut} loading={busy} onClick={async () => { if (await signOutOfCloud()) forgetCloud(); }}>{t('cloud.account.signOut')}</Button>
      </SettingRow>
      {canDelete ? (
        <SettingRow title={t('cloud.account.delete')}>
          <Button size="sm" variant="danger" icon={Trash2} onClick={() => setAsking(true)}>{t('cloud.account.delete')}</Button>
        </SettingRow>
      ) : null}
      <DeleteAccountDialog open={asking} onClose={() => setAsking(false)} />
    </SettingsCard>
  );
}

function YouGroup({ view }: { view: CloudAccountView }) {
  const t = useT();
  const email = view.account?.email;
  const name = view.account?.name;
  return (
    <section id={settingAnchorId(ACCOUNT_YOU_TITLE)} className="scroll-mt-24">
      <SettingsCard>
        {view.signedIn ? (
          <div className={cn(SETTINGS_ROW, 'flex items-center gap-3 py-4')}>
            {email ? <PersonAvatar email={email} name={name} size={40} photoUrl={view.account?.photoUrl} /> : null}
            <div className="min-w-0 flex-1">
              <h3 className={cn(SETTINGS_ROW_TITLE, 'selectable truncate')}>{name ?? email ?? t('cloud.account.signedIn')}</h3>
              {name && email ? <p className={cn('selectable truncate', SETTINGS_ROW_DESCRIPTION)}>{email}</p> : null}
            </div>
          </div>
        ) : <CloudSignIn />}
      </SettingsCard>
    </section>
  );
}

export function AccountSection() {
  const t = useT();
  const view = useCloud((s) => s.view);
  const supported = useCloud((s) => s.supported);
  useCloudRefresh();
  if (supported === false) return <SettingsEmptyState>{t('cloud.account.updateApp')}</SettingsEmptyState>;
  if (!view) return <SectionLoading />;
  return (
    <div className="space-y-6">
      <YouGroup view={view} />
      {view.signedIn ? <InvitesGroup view={view} /> : null}
      <ComputersGroup view={view} />
      <PlanGroup view={view} />
    </div>
  );
}
