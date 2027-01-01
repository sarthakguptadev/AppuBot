/**
 * Back to this computer: the account's bots, their groups and workflows, all of them from one press (`BringBack.tsx`),
 * while their cloud runs and after it has stopped. The steps are `backRun.ts`; it runs outside the screen, so the screen
 * can be put away while it goes on. An earlier run's last steps are finished by `finishBring` (bring.ts).
 */
import { create } from 'zustand';
import { TicketRefused } from '@appubot/client';
import type { Bot, ExportableBot, Group } from '@appubot/protocol';
import { activeComputer, cloudGateway, errorMessage, localGateway, type GatewayLike } from '../../lib/gateway';
import { t } from '../../lib/i18n';
import { getState } from '../../lib/store';
import { brainTransport } from '../brain/brainWire';
import { uploadTo } from '../bots/MoveBotDialog';
import { useCloud } from '../cloud/cloudAccount';
import { cloudClientReady, switchComputer, useCloudLink } from '../cloud/cloudClient';
import { fileInParts } from '../cloud/fileParts';
import { keepHere, planOnHold, setBroughtBack } from '../cloud/oneList';
import { useRosters } from '../cloud/rosters';
import { CLOUD_FIRST, takeBack, type BotsOut, type MadeFile } from './backRun';
import type { Side } from './bringRun';
import { openCame } from './openCame';

export interface BackItem { key: string; name: string; bot?: Bot; character?: ExportableBot['character']; status: 'waiting' | 'running' | 'done' | 'failed'; part: number; why?: string }
/** `groups`: the ones that come with their bots, to be shown with them */
export interface Back { phase: 'ready' | 'running' | 'finished' | 'failed'; items: BackItem[]; groups: Group[]; error?: string }
export const useBack = create<Back>()(() => ({ phase: 'ready', items: [], groups: [] }));

export const backRunning = (): boolean => useBack.getState().phase === 'running';
const sideOf = (g: GatewayLike): Side => ({ call: (m, p, o) => g.call(m, p, o) });
const patch = (key: string, p: Partial<BackItem>): void => useBack.setState((s) => ({ items: s.items.map((i) => (i.key === key ? { ...i, ...p } : i)) }));

/** The bots to come, as the window knows them: a cloud that has stopped can't be asked. */
export function readBack(): void {
  if (backRunning()) return;
  const link = useCloudLink.getState();
  const r = link.computer === 'cloud' && !link.team ? getState() : useRosters.getState().lists.cloud;
  const talked = new Set((r?.threads ?? []).filter((x) => x.lastMessagePreview).map((x) => x.botId));
  useBack.setState({ phase: 'ready', error: undefined, groups: (r?.groups ?? []).filter((g) => g.botIds.length), items: (r?.bots ?? []).filter((b) => b.id !== CLOUD_FIRST || talked.has(b.id)).map((bot) => ({ key: bot.id, name: bot.name, bot, status: 'waiting', part: 0 })) });
}

/**
 * The person's cloud to talk to, or null where it has stopped. Asked now, never taken from what the window last heard: a
 * cloud a plan started again meanwhile runs its bots, and they must go silent there first.
 */
export async function cloudNow(): Promise<Side | null> {
  try { await brainTransport().socketUrl(); } catch (e) {
    if (e instanceof TicketRefused && (e.code === 'free_ended' || e.code === 'brain_off')) return null;
    throw e;
  }
  return sideOf(await cloudClientReady());
}

async function pack(): Promise<BotsOut> {
  const r = await brainTransport().fetch('/export', { method: 'POST', body: JSON.stringify({ as: 'bots' }), headers: { 'content-type': 'application/json' } });
  const out = (await r.json().catch(() => null)) as (Partial<BotsOut> & { error?: { message?: string } }) | null;
  if (!r.ok || !Array.isArray(out?.bots)) throw new Error(out?.error?.message ?? `HTTP ${r.status}`);
  const made: BotsOut = { bots: out.bots, failed: out.failed ?? [], ...(out.rooms ? { rooms: out.rooms } : {}) };
  // what really comes, now that the cloud has said it
  useBack.setState((s) => ({ items: made.bots.map((b) => ({ ...s.items.find((i) => i.key === b.bot.id), key: b.bot.id, name: b.bot.name, bot: b.bot, ...(b.character ? { character: b.character } : {}), status: 'running', part: 0.2 })) }));
  return made;
}

async function carry(file: MadeFile, onPart: (part: number) => void): Promise<string> {
  const blob = await fileInParts(brainTransport().fetch, file, (received) => onPart(file.size ? received / file.size : 1));
  return (await uploadTo(localGateway(), new Blob([blob], { type: 'application/zip' }), file.name)).id;
}

/** The one press; pressed again after it stopped, it starts over with nothing twice. */
export async function runBack(): Promise<void> {
  if (backRunning()) return;
  const account = useCloud.getState().view?.account?.id ?? '';
  const onHold = planOnHold(useCloud.getState().view);
  const open = getState().selectedBotId;
  useBack.setState((s) => ({ phase: 'running', error: undefined, items: s.items.map((i) => ({ ...i, status: 'running', part: 0.05, why: undefined })) }));
  try {
    const cloud = await cloudNow();
    const taken = await takeBack({ here: sideOf(localGateway()), cloud, account, pack, carry, busy: (name, asks) => t(asks ? 'bring.back.asks' : 'bring.back.busy', { name }) }, (from, part) => patch(from, { part }));
    for (const x of taken) {
      if (useBack.getState().items.every((i) => i.key !== x.from)) useBack.setState((s) => ({ items: [...s.items, { key: x.from, name: x.name, status: 'failed', part: 0 }] }));
      patch(x.from, x.away ? { status: 'done', part: 1 } : { status: 'failed', ...(x.why ? { why: x.why } : {}) });
    }
    if (onHold) keepHere(account, taken.flatMap((x) => (x.away ? [x.away.id] : [])));
    // one that couldn't come is still the account's, and so is the list
    if (taken.every((x) => x.away)) {
      setBroughtBack(account);
      if (cloudGateway() && useCloudLink.getState().computer === 'cloud') await switchComputer('local').catch(() => undefined);
      const to = (taken.find((x) => x.from === open) ?? taken[0])?.away?.id;
      if (to && activeComputer() === 'local') await openCame(to);
    }
    useBack.setState({ phase: 'finished' });
  } catch (e) {
    useBack.setState((s) => ({ phase: 'failed', error: errorMessage(e), items: s.items.map((i) => ({ ...i, status: 'waiting', part: 0 })) }));
  }
}

export const backPart = (items: readonly BackItem[]): number => (items.length ? items.reduce((n, i) => n + (i.status === 'done' || i.status === 'failed' ? 1 : i.part), 0) / items.length : 0);
