/**
 * One list of bots (desktop): where the account's cloud is the new one, nobody is asked where a bot lives. Their plan
 * decides: on a plan or in the free week every bot is the account's, as on the web and the phone, and this computer is
 * a device the bots use; with neither they are on this computer.
 *
 * What stays a place of its own is what isn't in the person's account: one of their own servers, or a cloud computer
 * not moved to the new cloud yet. A shared plan's or team's bots in the new cloud are in the list. The bots of this
 * computer that haven't been brought stay in the list too, unmarked, and work while it is on.
 */
import { create } from 'zustand';
import { onBrain, ownPlanWorks, planPaused } from '@appubot/chat-core';
import type { BrainStatus, CloudAccountView } from '@appubot/protocol';
import { IS_WEB } from '../../lib/platform';
import { useBrain } from '../brain/brainStore';
import { useCloud } from './cloudAccount';
import type { ComputerEntry } from './computers';

/**
 * The new cloud is on for this account (never guessed: the account says so, also of one its plan has stopped), in the
 * desktop app. So too where it still has one of today's computers: its bots are the new cloud's all the same, and the
 * computer itself is in Settings › Account. An account that is only on such a computer has no `brain`.
 */
export const oneListOn = (view: CloudAccountView | null | undefined): boolean => !IS_WEB && ((view?.brain === true && view.brainWire === true) || (view?.brainHeld === true && !!planPaused(view)));

const BACK_KEY = 'appubot.botsHere';
/** the account whose bots the person brought back to this computer: they are here until they are brought again, or a plan runs their cloud */
export const useBroughtBack = create<{ account: string }>()(() => ({ account: (() => { try { return localStorage.getItem(BACK_KEY) ?? ''; } catch { return ''; } })() }));
export function setBroughtBack(account: string): void {
  useBroughtBack.setState({ account });
  try { if (account) localStorage.setItem(BACK_KEY, account); else localStorage.removeItem(BACK_KEY); } catch { /* no storage: for this run */ }
}

const KEPT_KEY = 'appubot.botsKept';
/** the bots the person brought back to this computer while their plan was on hold, by their ids here: that plan doesn't take them by itself again */
const kept = (): { account?: string; ids?: string[] } => { try { return JSON.parse(localStorage.getItem(KEPT_KEY) ?? '{}') as { account?: string; ids?: string[] }; } catch { return {}; } };
export function keepHere(account: string, ids: readonly string[]): void {
  if (!ids.length) return;
  const had = kept();
  try { localStorage.setItem(KEPT_KEY, JSON.stringify({ account, ids: [...new Set([...(had.account === account ? had.ids ?? [] : []), ...ids])] })); } catch { /* no storage */ }
}
/** Which of this computer's bots stay for that reason. */
export function keptHere(account: string): ReadonlySet<string> {
  const k = kept();
  return new Set(k.account === account ? k.ids : []);
}
/** A plan of their own waits for a payment: its bots can be brought back, and it is the same plan once it is paid. */
export const planOnHold = (view: CloudAccountView | null | undefined): boolean => view?.account?.subscription?.status === 'on_hold';
/**
 * Bots are brought back where no plan runs the cloud, so a plan that works now started after it and takes them too. Only
 * the one that was on hold then leaves them here, until it is over. Asked whenever the account changes.
 */
export function planTakesBack(view: CloudAccountView | null | undefined): void {
  const account = view?.signedIn ? view.account?.id : undefined;
  if (!account) return;
  if (!ownPlanWorks(view) && !planOnHold(view) && kept().account === account) { try { localStorage.removeItem(KEPT_KEY); } catch { /* no storage */ } }
  if (plansTakeBots(view) && !keptHere(account).size && useBroughtBack.getState().account === account) setBroughtBack('');
}

/**
 * A plan of their own takes the bots of this computer to the account without being asked (features/bring/auto.ts). Not
 * one that was cancelled and is running out: they are asked, as in the free week.
 */
export const plansTakeBots = (view: CloudAccountView | null | undefined): boolean => oneListOn(view) && ownPlanWorks(view) && view?.account?.subscription?.cancelAtPeriodEnd !== true;

/**
 * Where the person's bots are: `account` on a plan (one on hold too) or once the free week began, else `here`, as once
 * they were brought back (`back`: the account they came from). `endsAt`: the week's end (`caps.cloudEndsAt`), null
 * before it began.
 */
export function botsHome(view: CloudAccountView | null | undefined, endsAt: number | null | undefined, back = ''): 'account' | 'here' {
  if (!oneListOn(view)) return 'here';
  if (ownPlanWorks(view)) return 'account';
  if (back && back === view?.account?.id) return 'here';
  return typeof endsAt === 'number' || planPaused(view) ? 'account' : 'here';
}

export const botsHomeNow = (): 'account' | 'here' => botsHome(useCloud.getState().view, useBrain.getState().view?.status?.caps?.cloudEndsAt, useBroughtBack.getState().account);
export function useBotsHome(): 'account' | 'here' {
  const endsAt = useBrain((s) => s.view?.status?.caps?.cloudEndsAt);
  const back = useBroughtBack((s) => s.account);
  return useCloud((s) => botsHome(s.view, endsAt, back));
}

/** Bots of this computer can go to the account's cloud now: a plan runs it, or the free week goes on. */
export const mayBring = (view: CloudAccountView | null | undefined, endsAt: number | null | undefined, now = Date.now()): boolean =>
  oneListOn(view) && (ownPlanWorks(view) || (typeof endsAt === 'number' && endsAt > now));

/**
 * The bots can be taken back to this computer now: no plan runs the cloud, and it still has them (the free week going
 * on, or over with `keptUntil`; a plan on hold or ended, whose data is kept).
 */
export function mayBringBack(view: CloudAccountView | null | undefined, status: Pick<BrainStatus, 'caps' | 'keptUntil'> | null | undefined, back = '', now = Date.now()): boolean {
  if (botsHome(view, status?.caps?.cloudEndsAt, back) !== 'account' || ownPlanWorks(view)) return false;
  const ends = status?.caps?.cloudEndsAt;
  return !!planPaused(view) || (typeof ends === 'number' && (ends > now || !!status?.keptUntil));
}
export function useMayBringBack(): boolean {
  const status = useBrain((s) => s.view?.status);
  const back = useBroughtBack((s) => s.account);
  return useCloud((s) => mayBringBack(s.view, status, back));
}

/** The person's own bots of this computer: all but the one it made by itself that they never touched (`Bot.starter`), which is theirs only while their bots are here. */
export const realBots = <T extends { starter?: boolean | undefined }>(bots: readonly T[]): T[] => bots.filter((b) => !b.starter);

/** A computer's bots as the list shows them. */
export const listedBots = <T extends { starter?: boolean | undefined }>(c: Pick<ComputerEntry, 'kind'>, bots: readonly T[], home: 'account' | 'here'): readonly T[] => (c.kind === 'local' && home === 'account' ? realBots(bots) : bots);

/** A place apart from the list: a server of the person's own, or a cloud computer that isn't in the new cloud. */
export const placeApart = (view: CloudAccountView | null | undefined, c: Pick<ComputerEntry, 'kind' | 'team' | 'server'>): boolean => c.kind === 'cloud' && (!!c.server || !onBrain(view, c.team));

/**
 * The computers whose bots the one list shows. On a place apart: that one alone. Else the account's cloud (once it is
 * the person's home), the plans shared with them, and this computer: with no home in the account, or while it still has
 * bots of its own (`botsHere`, `realBots`) or is on screen.
 */
export function oneListed(view: CloudAccountView | null | undefined, computers: readonly ComputerEntry[], o: { home: 'account' | 'here'; botsHere: boolean }): ComputerEntry[] {
  const apart = computers.find((c) => c.current && placeApart(view, c));
  if (apart) return [apart];
  return computers.filter((c) => {
    if (placeApart(view, c)) return false;
    if (c.kind === 'local') return o.home === 'here' || o.botsHere || c.current;
    return !!c.team || o.home === 'account' || c.current;
  });
}

/** What the computers button switches between: the list itself (by its cloud), then each place apart. Fewer than two: no button. */
export function oneListPlaces(view: CloudAccountView | null | undefined, computers: readonly ComputerEntry[]): ComputerEntry[] {
  const apart = computers.filter((c) => placeApart(view, c));
  if (!apart.length) return [];
  const listed = computers.filter((c) => !placeApart(view, c));
  const own = listed.find((c) => c.kind === 'cloud' && !c.team) ?? listed[0];
  return [...(own ? [{ ...own, current: listed.some((c) => c.current), needs: listed.some((c) => c.needs) }] : []), ...apart];
}
