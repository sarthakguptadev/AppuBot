/**
 * The top of a bot's side panel: a row for each computer whose screen it opens, by its name. One made on demand has a
 * row only while the bot is at work on it. A computer that is always there (an AppuBot computer from before those, a
 * team's) keeps its row, as this is where a person opens its screen to look or to sign in to a site by hand.
 */
import type { Bot, SandboxComputer, SandboxStatus } from '@appubot/protocol';
import { computerState, numberedName } from '@appubot/chat-core';
import { Maximize2, Monitor } from '../../components/ui/icons';
import { PanelRow } from '../../components/layout/PanelRows';
import { t, useT } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { useBrainComputer, useSandbox } from '../brain/brainSandbox';
import { useCloud } from '../cloud/cloudAccount';
import { useCloudLink } from '../cloud/cloudClient';
import { cloudPhase, viewOfSlot, type CloudPhase } from '../cloud/cloudView';
import { openCloudDesktop, useScreenTitle } from '../cloud/DesktopView';
import { linkFailed, type LinkConn } from '../cloud/screenView';

/** A computer made for a task is in use while it starts, while something runs on it, and between the steps of a chat at work. */
export const inUse = (c: SandboxStatus | null, working: boolean): boolean =>
  c?.phase === 'starting' || c?.phase === 'restoring' || (c?.phase === 'ready' && (!!c.busy || working));

/** What a computer that is always there says at the end of its row: that it starts, or can't be reached. */
export function standingState(phase: CloudPhase, conn: LinkConn, error?: string): { text: string; failed: boolean } | undefined {
  if (linkFailed(conn, error)) return { text: t('shared.server.offline'), failed: true };
  return phase === 'waking' || phase === 'provisioning' ? { text: t('brain.computer.starting'), failed: false } : undefined;
}

type ComputerRow = { key: string; name: string; state?: { text: string; failed: boolean }; open: { sandbox?: string; screen?: string } };

export function useBotComputers(bot: Bot): ComputerRow[] {
  const t = useT();
  const cloud = useCloudLink((s) => s.computer === 'cloud');
  const team = useCloudLink((s) => s.team);
  const conn = useCloudLink((s) => s.conn);
  const error = useCloudLink((s) => s.error);
  const account = useCloud((s) => s.view);
  const demand = useBrainComputer(team);
  const one = useSandbox((s) => s.status);
  const list = useSandbox((s) => s.computers);
  const working = useStore((s) => s.threads.some((x) => x.botId === bot.id && x.status === 'running'));
  const ownScreen = useStore((s) => !!s.computer?.screens);
  const title = useScreenTitle(team);
  // on this computer itself its screen is right here
  if (!cloud) return [];
  // until the account is read, which kind this cloud has isn't known
  if (!demand) return account ? [{ key: 'own', name: title, state: standingState(cloudPhase(viewOfSlot(account, team)), conn, error), open: { screen: ownScreen ? bot.id : undefined } }] : [];
  const row = (c: SandboxStatus, o: Pick<ComputerRow, 'key' | 'open'>, number?: number): ComputerRow =>
    ({ ...o, name: t('nav.panel.box.computer', { name: numberedName(bot.name, number) }), state: computerState(c) });
  if (!list) return one && working && inUse(one, working) ? [row(one, { key: 'one', open: { screen: ownScreen ? bot.id : undefined } })] : [];
  return list.computers
    .filter((c: SandboxComputer) => c.botId === bot.id && inUse(c, working))
    .map((c) => row(c, { key: c.id, open: { sandbox: c.id, screen: bot.id } }, c.number));
}

export function BotComputerRow({ computer: c }: { computer: ComputerRow }) {
  const team = useCloudLink((s) => s.team);
  return (
    <PanelRow
      icon={Monitor} tone="#4f8cff" label={c.name} value={c.state?.text} failed={c.state?.failed} mark={Maximize2}
      onClick={(e) => openCloudDesktop(team, { ...c.open, from: e.currentTarget.getBoundingClientRect() })}
    />
  );
}
