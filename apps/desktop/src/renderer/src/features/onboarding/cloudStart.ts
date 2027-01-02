/**
 * "Get started in the cloud" beside something this computer couldn't do (the failure card at a used-up limit): the
 * first run's own way in, from the app. The browser's sign-in, then the person's bots there. Only where the bots live in
 * the cloud itself (firstRunFlow.ts), and only from this computer's own chats.
 */
import { cloudCacheKey } from '@appubot/chat-core';
import { ui } from '../../lib/store';
import { signInToCloud, useCloud } from '../cloud/cloudAccount';
import { switchComputer, useCloudLink } from '../cloud/cloudClient';
import { markCloudWelcomed } from '../cloud/CloudWelcome';
import { cloudFirst, entryOf } from './firstRunFlow';

/** a sign-in started here goes on for this long; a later one, from anywhere else, never moves the person */
const WANT_MS = 15 * 60_000;
let wanted = 0;
let signedInAt = 0;

function goOn(): void {
  const view = useCloud.getState().view;
  if (!wanted || !view?.signedIn) return;
  if (Date.now() > wanted + WANT_MS) { wanted = 0; return; }
  const to = entryOf(view, signedInAt);
  if (to.to === 'wait') return;
  wanted = 0;
  if (to.to === 'setup') { ui.openPlans(); return; }
  openCloudItself(to.team);
}
/** The cloud comes on screen, where its first bot says hello: no page explaining it first. */
export function openCloudItself(team?: string): void {
  markCloudWelcomed(cloudCacheKey(team));
  void switchComputer('cloud', team);
}
useCloud.subscribe((s, before) => {
  if (s.view?.signedIn && !before.view?.signedIn) signedInAt = Date.now();
  // given up in the browser: a later sign-in is another one
  if (before.view?.signingIn && !s.view?.signingIn && !s.view?.signedIn) wanted = 0;
  goOn();
});

/** Whether a sign-in started here is still under way: the browser coming back goes to the bots, not to Settings (App.tsx). */
export const startingInCloud = (): boolean => !!wanted && Date.now() <= wanted + WANT_MS;

/** The button's press; undefined where it isn't offered. */
export function useCloudStart(): (() => void) | undefined {
  const offered = useCloud((s) => cloudFirst(s.view, null));
  const here = useCloudLink((s) => s.computer === 'local');
  if (!offered || !here) return undefined;
  return () => {
    wanted = Date.now();
    if (useCloud.getState().view?.signedIn) goOn(); else void signInToCloud({ signup: true }).then((ok) => { if (!ok) wanted = 0; });
  };
}
