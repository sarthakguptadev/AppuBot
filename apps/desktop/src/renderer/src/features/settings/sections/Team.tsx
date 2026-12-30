import { useEffect, useState } from 'react';
import { computerDisplayName } from '@appubot/chat-core';
import type { CloudAccountView, CloudTeamView } from '@appubot/protocol';
import { SettingsSegmented } from '../../../components/ui';
import { loadTeam, useCloud } from '../../cloud/cloudAccount';
import { DangerGroup, InviteDialog, LoginsGroup, PeopleGroup, SeatsDialog, TeamHeader } from '../../cloud/CloudTeams';
import { brainOwnView, ownComputerName } from '../../cloud/cloudView';
import { useCloudRefresh } from '../../cloud/useCloudRefresh';
import { SectionLoading, SettingsEmptyState } from './shared';
import { useStore } from '../../../lib/store';
import { invitedTeam } from '../nav';
import { useT } from '../../../lib/i18n';

/*
 * Settings › Team (only while the person is on a team, or their own plan takes more people than them: its people first,
 * `CloudAccountView.workspace`; the 2026-11-05 revamp, direction A "Plan cards"): the team's
 * card on top (its tile, rename, Invite people; people and seats, plan, your role), its people as a list (Everyone |
 * Invited, search, roles, ⋯), the team's AI sign-ins as two choice cards and a danger zone (leave; admins close the
 * team by cancelling its plan). Admins invite several people at once and change the seats from here; members read.
 * Several teams: a picker on top.
 */
/** a team's computer by name, or the person's own ("Sarthak’s Cloud Computer") */
export const ownName = (view: CloudAccountView, x: CloudTeamView): string =>
  (x.team.workspace && x.team.id === view.account?.id && brainOwnView(view) ? ownComputerName(view) : x.team.workspace && x.team.id === view.account?.id && view.account.name ? computerDisplayName({ person: view.account.name }) : computerDisplayName({ team: x.team.name }));

export function TeamSection() {
  const tr = useT();
  const view = useCloud((s) => s.view);
  // the person's own plan's people first (its computer is their own), then each team
  const own: CloudTeamView[] = view?.signedIn && view.workspace ? [{ team: view.workspace, ...(view.computer ? { computer: view.computer } : {}), paired: view.paired }] : [];
  const teams = view?.signedIn ? [...own, ...(view.teams ?? [])] : [];
  // the account menu's Invite teammates opens the page on that team's invite
  const [picked, setPicked] = useState<string | null>(() => invitedTeam(useStore.getState().settingsTarget));
  const [inviting, setInviting] = useState(() => !!invitedTeam(useStore.getState().settingsTarget));
  const [seats, setSeats] = useState(false);
  const t = teams.find((x) => x.team.id === picked) ?? teams[0];
  useCloudRefresh();
  // the team itself (its people and invites) fresh when it is opened
  useEffect(() => { if (t) void loadTeam(t.team.id); }, [t?.team.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!view) return <SectionLoading />;
  if (!t) return <SettingsEmptyState>{tr('prefs.team.none')}</SettingsEmptyState>;
  const admin = t.team.canManage;
  const mine = !!t.team.workspace && t.team.id === view.account?.id;
  return (
    <div className="space-y-8">
      {teams.length > 1 ? (
        <SettingsSegmented label={tr('settings.page.team')} value={t.team.id} onChange={setPicked} options={teams.map((x) => ({ value: x.team.id, label: ownName(view, x) }))} />
      ) : null}
      <TeamHeader view={view} t={t} onInvite={() => setInviting(true)} onSeats={() => setSeats(true)} />
      <PeopleGroup view={view} t={t} />
      {t.team.workspace ? null : <LoginsGroup t={t} />}
      {mine ? null : <DangerGroup t={t} />}
      {admin ? (
        <>
          <InviteDialog view={view} t={t} open={inviting} onClose={() => setInviting(false)} />
          {t.team.plan ? <SeatsDialog view={view} t={t} open={seats} onClose={() => setSeats(false)} /> : null}
        </>
      ) : null}
    </div>
  );
}
