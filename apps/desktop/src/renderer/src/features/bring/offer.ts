/**
 * Bring your bots, offered by itself: once on this computer, to someone whose bots are here while their free week goes
 * on or hasn't begun (its press begins it), whichever of the two is on screen (a plan of their own takes them without
 * asking: auto.ts). Not to someone who picked this computer in the first run, until their week goes on: the sidebar's
 * cloud card is there for them. It waits until nothing else is open, and counts as shown only once it opened.
 * Settings › Data has it from then on.
 */
import { useEffect } from 'react';
import { useDialogOpen } from '../../components/ui';
import { activeComputer } from '../../lib/gateway';
import { getState, ui, useStore } from '../../lib/store';
import { useBrain } from '../brain/brainStore';
import { useMayStartWeek } from '../brain/week';
import { useStaysHere } from '../cloud/signInFirst';
import { useApprovalsOnScreen } from '../chat/approvalsOnScreen';
import { useCloud } from '../cloud/cloudAccount';
import { useCloudLink } from '../cloud/cloudClient';
import { cloudWelcomedKeys, markCloudWelcomed } from '../cloud/CloudWelcome';
import { mayBring, plansTakeBots, realBots, useBroughtBack } from '../cloud/oneList';
import { MAC, useRosters } from '../cloud/rosters';
import { openCloudItself } from '../onboarding/cloudStart';
import { useInFront } from '../whatsNew/WhatsNew';

const KEY = 'bring';
/** a moment after the app is there; before What's new, which waits for it */
const DELAY_MS = 600;

/** This computer has bots of the person's, and their cloud can take them. */
export function useMayBring(): boolean {
  const endsAt = useBrain((s) => s.view?.status?.caps?.cloudEndsAt);
  const local = useCloudLink((s) => s.computer === 'local');
  const onScreen = useStore((s) => local && realBots(s.bots).length > 0);
  const away = useRosters((s) => !local && realBots(s.lists[MAC]?.bots ?? []).length > 0);
  const can = useCloud((s) => mayBring(s.view, endsAt));
  const ahead = useMayStartWeek();
  return (can || ahead) && (onScreen || away);
}

/** The free week from a press: with bots of their own here, Bring your bots; with none, the cloud itself. */
export function openFreeWeek(): void {
  const here = activeComputer() === 'local' ? getState().bots : useRosters.getState().lists[MAC]?.bots ?? [];
  if (realBots(here).length) ui.openModal({ kind: 'bring-bots' });
  else openCloudItself();
}

export const bringOffered = (): boolean => cloudWelcomedKeys().includes(KEY);
/** Opens it, unless it was before. */
export function offerBring(): void {
  if (bringOffered()) return;
  markCloudWelcomed(KEY);
  ui.openModal({ kind: 'bring-bots' });
}

export function useBringOffer(): void {
  const may = useMayBring();
  const goes = useCloud((s) => plansTakeBots(s.view));
  const ahead = useMayStartWeek();
  const stays = useStaysHere((s) => s.on) && ahead;
  // brought back by the person: they know the way
  const back = useBroughtBack((s) => s.account);
  const cameBack = useCloud((s) => !!back && back === s.view?.account?.id);
  const dialog = useDialogOpen();
  const asking = useApprovalsOnScreen();
  const inFront = useInFront();
  const free = useStore((s) => s.hydrated && s.modal === null && s.settingsSection === null && s.quitPrompt === null && s.voiceMode === null);
  const now = may && !goes && !stays && !cameBack && free && inFront && !dialog && !asking;
  useEffect(() => {
    if (!now || bringOffered()) return undefined;
    const t = window.setTimeout(offerBring, DELAY_MS);
    return () => window.clearTimeout(t);
  }, [now]);
}
