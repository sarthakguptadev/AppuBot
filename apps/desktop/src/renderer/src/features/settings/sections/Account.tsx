import { useEffect, useState, type ReactNode } from 'react';
import { computerDisplayName, computerSlot, ownServers, repairActive, fixOffer, serverSpecsText, serverState, type ServerState } from '@appubot/chat-core';
import type { CloudAccountView, CloudComputer, CloudTeamView, CloudWorkspaceView } from '@appubot/protocol';
import { ChevronDown, ChevronRight, LogOut } from '../../../components/ui/icons';
import {
  Badge, Button, Icon, SETTINGS_ROW, SETTINGS_ROW_DESCRIPTION, SETTINGS_ROW_TITLE, Spinner, cn, type BadgeTone,
} from '../../../components/ui';
import { useNow } from '../../../lib/hooks';
import { machineParams, t, tn, useT } from '../../../lib/i18n';
import { useMacName } from '../../../lib/macName';
import { ui } from '../../../lib/store';
import { fixStart, signOutOfCloud, useCloud } from '../../cloud/cloudAccount';
import { forgetCloud } from '../../cloud/cloudClient';
import { CloudSignIn } from '../../cloud/CloudSignIn';
import { InvitesGroup, PersonAvatar } from '../../cloud/CloudTeams';
import { CloudTile, MacTile, ServerTile } from '../../cloud/PlanParts';
import { RemoveServerDialog } from '../../cloud/RemoveServer';
import { FixComputerGroup } from '../../cloud/FixComputer';
import { cloudPhase, computerAsView, extraComputers, hasPersonalPlan, ownComputerName, phaseWords, planName, teamAsView, type CloudPhase } from '../../cloud/cloudView';
import { useCloudRefresh } from '../../cloud/useCloudRefresh';
import { ACCOUNT_COMPUTERS_TITLE, ACCOUNT_YOU_TITLE, FIX_COMPUTER_TITLE, settingAnchorId } from '../nav';
import { SectionLoading, SettingsEmptyState, SettingsGroup } from './shared';

/*
 * Settings › Account (the redesign, PROPOSAL.md §3.2): who you are (the email, Sign out), your computers (the AppuBot
 * computer with Awake / Asleep, each team's, this Mac by its own name), each with a Manage that holds Fix your computer (Update /
 * Recover / Reset) and nothing else. No "Download my bots" (owner's call, 2026-11-07). There is no
 * Delete account (2026-11-06: people can't close their account themselves; support does). Watching a computer's screen
 * lives in the right panel's Computer tab, switching computers in the sidebar's switcher; money is Billing's.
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
  if (phase === 'running' || phase === 'asleep' || phase === 'stopped') return plan ? t('cloud.account.ownLine.plan', { plan }) : t('cloud.account.ownLine');
  return phaseWords(phase, view).line || plan;
}

function ComputersGroup({ view }: { view: CloudAccountView }) {
  const t = useT();
  const phase = cloudPhase(view);
  const personal = view.signedIn && hasPersonalPlan(view) && phase !== 'deleted';
  const teams = view.signedIn ? (view.teams ?? []) : [];
  const macName = useMacName();
  return (
    <SettingsGroup title={ACCOUNT_COMPUTERS_TITLE}>
      {personal ? (
        <ComputerRow
          tile={<CloudTile size={36} />}
          name={ownComputerName(view)}
          phase={phase}
          view={view}
          line={ownLine(view, phase)}
          computer={view.computer}
        />
      ) : null}
      {extraComputers(view).map((x) => {
        // one more computer of the person's own reads as their first does: its state, its plan, its own Fix rows
        const cv = computerAsView(view, x);
        const p = cloudPhase(cv);
        return <ComputerRow key={x.id} tile={<CloudTile team={x.name} size={36} />} name={x.name} phase={p} view={cv} line={ownLine(cv, p)} computer={x.computer} team={computerSlot(x.id)} />;
      })}
      {ownServers(view).map((x) => <ServerRow key={x.id} entry={x} />)}
      {teams.map((x) => <TeamComputerRow key={x.team.id} view={view} entry={x} />)}
      <ComputerRow
        tile={<MacTile size={36} />}
        name={macName}
        line={t('cloud.account.macLine')}
      />
    </SettingsGroup>
  );
}

function TeamComputerRow({ view, entry }: { view: CloudAccountView; entry: CloudTeamView }) {
  const t = useT();
  const tv = teamAsView(view, entry);
  const phase = cloudPhase(tv);
  const plan = entry.team.plan ? planName(view, entry.team.plan) : '';
  const line = [plan, tn('cloud.account.sharedWith', entry.team.members), entry.team.canManage ? t('cloud.account.youAdmin') : ''].filter(Boolean).join(' · ');
  return (
    <ComputerRow
      tile={<CloudTile team={entry.team.name} size={36} />}
      name={computerDisplayName({ team: entry.team.name })}
      phase={entry.computer ? phase : undefined}
      view={tv}
      line={line}
      computer={entry.computer}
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

function YouGroup({ view }: { view: CloudAccountView }) {
  const t = useT();
  const busy = useCloud((s) => !!s.busy.signOut);
  const email = view.account?.email;
  const name = view.account?.name;
  return (
    <section id={settingAnchorId(ACCOUNT_YOU_TITLE)} className="scroll-mt-24">
      <div className="overflow-hidden rounded-card border border-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)] bg-[color-mix(in_srgb,var(--ab-fg)_1.5%,transparent)]">
        {view.signedIn ? (
          <div className={cn(SETTINGS_ROW, 'flex items-center gap-3 py-4')}>
            {email ? <PersonAvatar email={email} name={name} size={40} photoUrl={view.account?.photoUrl} /> : null}
            <div className="min-w-0 flex-1">
              <h3 className={cn(SETTINGS_ROW_TITLE, 'selectable truncate')}>{name ?? email ?? t('cloud.account.signedIn')}</h3>
              {name && email ? <p className={cn('selectable truncate', SETTINGS_ROW_DESCRIPTION)}>{email}</p> : null}
              <p className={cn('mt-0.5', SETTINGS_ROW_DESCRIPTION)}>{t('cloud.account.sameAccount', machineParams())}</p>
            </div>
            <Button size="sm" variant="outline" icon={LogOut} loading={busy} onClick={async () => { if (await signOutOfCloud()) forgetCloud(); }}>{t('cloud.account.signOut')}</Button>
          </div>
        ) : <CloudSignIn />}
      </div>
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
    </div>
  );
}
