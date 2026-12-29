/**
 * The person's own brain connected while the web app still reads the account, which says whether that is their cloud
 * (web/webCore.ts opens it): cloudClient.ts takes the client as it is, with what it heard since its hello, so the
 * socket isn't a step after the read. Refused, out of reach or too slow, it is closed and nothing comes of it.
 */
import type { GatewayClient } from '@appubot/client';
import type { EventName } from '@appubot/protocol';
import type { GatewayLike } from '../../lib/gateway';

type EarlyClient = GatewayLike & Pick<GatewayClient, 'retell'>;
export interface EarlyBrain { client: EarlyClient; heard: [event: EventName, payload: unknown][]; off: () => void }

/** what the window's cloud does for this (cloudClient.ts sets it): makes the client, says whether it has one, lets go of what is on screen */
export interface CloudWindow { client(): EarlyClient; open(): boolean; forget(): void }
let cloud: CloudWindow | null = null;
export function setCloudWindow(w: CloudWindow): void { cloud = w; }

const EARLY_WAIT_MS = 6000;
let early: EarlyBrain | null = null;

/** Opens it. True once it answered; false when it didn't, and then it is closed. */
export function openBrainEarly(): Promise<boolean> {
  if (!cloud || cloud.open() || early) return Promise.resolve(false);
  const client = cloud.client();
  const heard: EarlyBrain['heard'] = [];
  const mine = early = { client, heard, off: client.onAny((event, payload) => { if ((event as string) === 'hello') heard.length = 0; else heard.push([event, payload]); }) };
  return new Promise((resolve) => {
    const end = (up: boolean): void => {
      clearTimeout(timer);
      off();
      if (!up && early === mine) closeBrainEarly();
      resolve(up);
    };
    const timer = setTimeout(() => end(false), EARLY_WAIT_MS);
    const off = client.onState((s) => { if (s === 'connected') end(true); else if (s !== 'connecting' && s !== 'idle') end(false); });
    client.connect();
  });
}

/** The one opened, for the window from here on (null: none). */
export function takeBrainEarly(): EarlyBrain | null {
  const e = early;
  early = null;
  return e;
}

export function closeBrainEarly(): void {
  const e = takeBrainEarly();
  if (!e) return;
  e.off();
  e.client.close();
}

/** What is on screen of the cloud goes, and its connection with it (signed out). */
export function forgetWindowCloud(): void { cloud?.forget(); }
