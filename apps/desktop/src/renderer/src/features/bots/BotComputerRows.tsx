/**
 * The computers of a bot whose screens the app opens: a row for each at the top of its side panel, and for those made on
 * demand the round button at the end of its chat's header (BotComputerButton.tsx). One made on demand is there from the
 * moment it starts until it is let go, between the bot's answers too, and says which. A computer that is always there (an
 * AppuBot computer from before those, a team's) keeps its row, as this is where a person opens its screen to look or to
 * sign in to a site by hand.
 */
import type { Bot, SandboxComputer, SandboxStatus } from '@appubot/protocol';
import { create } from 'zustand';
import { computerState, numberedName } from '@appubot/chat-core';
import { Maximize2, Monitor } from '../../components/ui/icons';
import { PanelRow } from '../../components/layout/PanelRows';
import { CONNECT_QUIET_MS } from '../../lib/connectionQuiet';
import { t, useT } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { useBrainComputer, useSandbox } from '../brain/brainSandbox';
import { useCloud } from '../cloud/cloudAccount';
import { useCloudLink } from '../cloud/cloudClient';
import { cloudPhase, viewOfSlot, type CloudPhase } from '../cloud/cloudView';
import { openCloudDesktop, useScreenTitle } from '../cloud/DesktopView';
import { linkFailed, type LinkConn } from '../cloud/screenView';
import { useServerLacks } from '../cloud/useCloudLacks';

/** A computer made on demand is there while it starts and while it is on. One being let go has no screen to open any more. */
export const isThere = (c: Pick<SandboxStatus, 'phase'>): boolean => c.phase === 'starting' || c.phase === 'restoring' || c.phase === 'ready';

/** What a computer that is always there says at the end of its row: that it starts, or can't be reached. */
export function standingState(phase: CloudPhase, conn: LinkConn, error?: string): { text: string; failed: boolean } | undefined {
  if (linkFailed(conn, error)) return { text: t('shared.server.offline'), failed: true };
  return phase === 'waking' || phase === 'provisioning' ? { text: t('brain.computer.starting'), failed: false } : undefined;
}

type ComputerRow = { key: string; name: string; state?: { text: string; failed: boolean }; open: { sandbox?: string; screen?: string } };
/** One made on demand: `live` while it is on and the app hears from it, so its word can be trusted. */
export type DemandComputer = ComputerRow & { state: { text: string; failed: boolean }; live: boolean };

/** The connection has been down for as long as the app keeps quiet about one (lib/connectionQuiet.ts): timed once for every place that asks. */
const useLostTouch = create<{ lost: boolean }>()(() => ({ lost: false }));
let losing: ReturnType<typeof setTimeout> | undefined;
useCloudLink.subscribe(({ conn }) => {
  if (conn === 'connected') { clearTimeout(losing); losing = undefined; useLostTouch.setState({ lost: false }); return; }
  losing ??= setTimeout(() => useLostTouch.setState({ lost: true }), CONNECT_QUIET_MS);
});

/** The computers made on demand that these bots have now, each saying that it is on, that it starts, or that the app lost touch. */
export function useDemandComputers(bots: readonly Bot[]): DemandComputer[] {
  const t = useT();
  const cloud = useCloudLink((s) => s.computer === 'cloud');
  const conn = useCloudLink((s) => s.conn);
  const error = useCloudLink((s) => s.error);
  const quiet = useLostTouch((s) => !s.lost);
  const demand = useBrainComputer(useCloudLink((s) => s.team));
  const one = useSandbox((s) => s.status);
  const list = useSandbox((s) => s.computers);
  const only = bots.length === 1 ? bots[0] : undefined;
  const working = useStore((s) => !!only && s.threads.some((x) => x.botId === only.id && x.status === 'running'));
  const ownScreen = useStore((s) => !!s.computer?.screens);
  if (!cloud || !demand) return [];
  const row = (bot: Bot, c: SandboxStatus, o: Pick<ComputerRow, 'key' | 'open'>, number?: number): DemandComputer => {
    const lost = linkFailed(conn, error) ? { text: t('shared.server.offline'), failed: true } : !quiet ? { text: t('common.reconnecting'), failed: false } : undefined;
    const state = lost ?? computerState(c) ?? { text: t('devices.state.on'), failed: false };
    return { ...o, name: t('nav.panel.box.computer', { name: numberedName(bot.name, number) }), state, live: !lost && c.phase === 'ready' };
  };
  // a cloud that keeps only one doesn't say whose it is: it is taken for this bot's while the bot is at work
  if (!list) return only && one && working && isThere(one) ? [row(only, one, { key: 'one', open: { screen: ownScreen ? only.id : undefined } })] : [];
  return bots.flatMap((bot) => list.computers
    .filter((c: SandboxComputer) => c.botId === bot.id && isThere(c))
    .map((c) => row(bot, c, { key: c.id, open: { sandbox: c.id, screen: bot.id } }, c.number)));
}

/** Every computer with a row in the bot's side panel. */
export function useBotComputers(bot: Bot): ComputerRow[] {
  const cloud = useCloudLink((s) => s.computer === 'cloud');
  const team = useCloudLink((s) => s.team);
  const conn = useCloudLink((s) => s.conn);
  const error = useCloudLink((s) => s.error);
  const account = useCloud((s) => s.view);
  const demand = useBrainComputer(team);
  const made = useDemandComputers([bot]);
  const noScreen = useServerLacks().desktop;
  const ownScreen = useStore((s) => !!s.computer?.screens);
  const title = useScreenTitle(team);
  if (demand) return made;
  // on this computer itself its screen is right here, one of the person's servers has none, and until the account is read, which kind this cloud has isn't known
  if (!cloud || noScreen || !account) return [];
  return [{ key: 'own', name: title, state: standingState(cloudPhase(viewOfSlot(account, team)), conn, error), open: { screen: ownScreen ? bot.id : undefined } }];
}

/** Opens a computer's live screen, growing out of what was pressed. */
export const openScreenOf = (c: ComputerRow, from: DOMRect): void => openCloudDesktop(useCloudLink.getState().team, { ...c.open, from });

export function BotComputerRow({ computer: c }: { computer: ComputerRow }) {
  return (
    <PanelRow
      icon={Monitor} tone="#4f8cff" label={c.name} value={c.state?.text} failed={c.state?.failed} mark={Maximize2}
      onClick={(e) => openScreenOf(c, e.currentTarget.getBoundingClientRect())}
    />
  );
}
