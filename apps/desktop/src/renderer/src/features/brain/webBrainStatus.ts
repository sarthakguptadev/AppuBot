/**
 * The account's brain's plan and usage in the web app (appu.bot/app), for Settings › Usage's cloud card: no Mac
 * follows the brain there (`brain.view`), so the page reads `GET /v1/brain` itself with its own session (client
 * `BrainClient.status()`, set up by web/webCore.ts). Only while the brain answers as a gateway for the account.
 */
import { create } from 'zustand';
import type { BrainStatus, CloudAccountView } from '@appubot/protocol';
import { IS_WEB } from '../../lib/platform';
import { useCloud } from '../cloud/cloudAccount';
import { planSeen, useBrain } from './brainStore';

export const useWebBrainStatus = create<{ status: BrainStatus | null }>()(() => ({ status: null }));

/** The plan and usage of the person's own cloud, as last read. */
export function useOwnStatus(): BrainStatus | null {
  const web = useWebBrainStatus((s) => s.status);
  return useBrain((s) => s.view?.status ?? null) ?? web;
}

let source: (() => Promise<BrainStatus>) | null = null;
/** the web build's reader (webCore sets it: it knows the page's base and session) */
export function setWebBrainStatusSource(fn: () => Promise<BrainStatus>): void { source = fn; }

/** The web app shows the brain's card: a brain account reached as a gateway, in a tab. */
export const webBrainShown = (isWeb: boolean, v: CloudAccountView | null | undefined): boolean => isWeb && v?.brain === true && v.brainWire === true;
export function useWebBrainShown(): boolean { return useCloud((s) => webBrainShown(IS_WEB, s.view)); }

/** a read this lately stands for a page that opens */
const FRESH_MS = 30_000;
let readAt = 0;
let reading: Promise<void> = Promise.resolve();

/** Reads the plan and usage again (a failure keeps what was read). `opening`: a page that shows them opens, so a read made moments ago stands. */
export function loadWebBrainStatus({ opening = false }: { opening?: boolean } = {}): Promise<void> {
  if (!source || (opening && Date.now() - readAt < FRESH_MS)) return reading;
  const at = readAt = Date.now();
  reading = source().then((status) => { planSeen(useWebBrainStatus.getState().status, status); useWebBrainStatus.setState({ status }); }, () => { if (readAt === at) readAt = 0; });
  return reading;
}
