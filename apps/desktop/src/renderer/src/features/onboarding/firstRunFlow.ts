/**
 * The first run where the account's bots live in the cloud itself: one welcome, the browser's sign-in, the first chat.
 * This is the part without a screen: whether this backend has that cloud (its catalog's `freeCloud`, or an account whose
 * bots run there; never a guess), where someone who signed in goes, and what a relaunch comes back to. On any other
 * backend the setup from before shows (Onboarding.tsx).
 */
import type { BrainStatus, CloudAccountView } from '@appubot/protocol';
import { onBrain, ownPlanWorks, planPaused } from '@appubot/chat-core';
import { brainOwnView } from '../cloud/cloudView';
import { cloudStage } from './setupFlow';

/**
 * What a launch shows that has never heard from the backend (a first launch with no network): true this first run with
 * Try again, false the setup from before.
 */
export const UNKNOWN_IS_CLOUD_FIRST = true;

const SEEN_KEY = 'appubot:cloudFirst';
const STEP_KEY = 'appubot:firstRun';
const ASK_KEY = 'appubot:askHeard';
const PLACE_KEY = 'appubot:firstPlace';

const read = (key: string): string | null => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: string | null): void => { try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch { /* no storage */ } };

/** What the catalog says of this first run, null while there is none to read. */
export const saysCloudFirst = (v: CloudAccountView | null | undefined): boolean | null => (v?.catalog ? !!v.catalog.freeCloud : null);

/** Whether this first run shows. `remembered`: the last catalog's word, for a launch with no network. */
export function cloudFirst(v: CloudAccountView | null | undefined, remembered: boolean | null): boolean {
  return onBrain(v) || (saysCloudFirst(v) ?? remembered ?? UNKNOWN_IS_CLOUD_FIRST);
}
export function rememberedCloudFirst(): boolean | null { const v = read(SEEN_KEY); return v === null ? null : v === '1'; }
export const rememberCloudFirst = (on: boolean): void => write(SEEN_KEY, on ? '1' : '0');

export type FirstStep = 'welcome' | 'local';
/** a relaunch goes on where it was */
export const savedFirstStep = (): FirstStep => (read(STEP_KEY) === 'local' ? 'local' : 'welcome');
export const saveFirstStep = (step: FirstStep | null): void => write(STEP_KEY, step);

/** Where the bots will run, picked under Get started; kept until the first run is done. */
export type FirstPlace = 'cloud' | 'computer';
export const savedFirstPlace = (): FirstPlace => (read(PLACE_KEY) === 'computer' ? 'computer' : 'cloud');
export const saveFirstPlace = (place: FirstPlace | null): void => write(PLACE_KEY, place === 'computer' ? place : null);

/**
 * Whether someone who picked this computer and signed in stays on it: a new person, whose free week hasn't begun (it
 * stays theirs to begin later). Anyone with a plan, a team or a week has their bots in the cloud and goes to them. Null
 * until the account has said.
 */
export function newHere(v: CloudAccountView | null | undefined, status: Pick<BrainStatus, 'plan' | 'caps'> | null | undefined): boolean | null {
  if (!brainOwnView(v) || ownPlanWorks(v) || planPaused(v) || v?.teams?.length || v?.account?.teams?.length) return false;
  return status ? status.plan === 'free' && status.caps?.cloudEndsAt === null : null;
}

/** Where they heard of AppuBot is asked once, after the first answer (HeardCard.tsx), of who came in this way. */
export const heardAsked = (): boolean => read(ASK_KEY) === '1';
export const askHeard = (on: boolean): void => write(ASK_KEY, on ? '1' : null);

/**
 * Where someone signed in goes. `open`: onto their bots, or the first one greeting them (a week that is over and a
 * payment on hold open too, and say so there). `wait`: the account is still being read. `setup`: an account with no
 * bots in the cloud itself (a computer being made, plans to pick): the setup from before has those screens.
 */
export type Entry = { to: 'open'; team?: string } | { to: 'wait' } | { to: 'setup' };

export function entryOf(v: CloudAccountView, signedInAt: number, now = Date.now()): Entry {
  const stage = cloudStage(v, now);
  if (stage.kind === 'ready' && (onBrain(v, stage.team) || v.brain !== true)) return { to: 'open', ...(stage.team ? { team: stage.team } : {}) };
  if (onBrain(v)) return { to: 'open' };
  // the sign-in answers before the account's own read, which says where its bots are
  if (v.brain === true || !v.readAt || v.readAt < signedInAt) return { to: 'wait' };
  return { to: 'setup' };
}
