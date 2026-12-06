/**
 * The self-hosted computers this app is paired with (protocol `selfHosted.ts`; core services/selfHosted.ts): a VPS
 * running AppuBot's headless server, or another PC running the app. Always asked of this computer's own gateway. On
 * screen one goes through the cloud client (`cloudClient.ts`) with its target `self:<id>` in a team's place: its chats,
 * files, pages and saved copy work as a cloud computer's do, and nothing about it reaches AppuBot's account backend.
 */
import { create } from 'zustand';
import { selfHostedIdOf, selfHostedTarget, type SelfHostedComputer } from '@appubot/protocol';
import { GatewayError, localGateway } from '../../lib/gateway';

export interface SelfHostedStore {
  computers: SelfHostedComputer[];
  /** whether each answered its health line when last asked (`checkSelfHosted`): the computer menu's dot */
  status: Record<string, { up: boolean; ms?: number; at: number }>;
  /** false: this computer's core predates self-hosted computers (`unknown_method`); null: not read yet */
  supported: boolean | null;
  /** replies waiting on each (`self:<id>` → count), heard by this computer's core (`remoteWatch`) */
  unread: Record<string, number>;
}

export const useSelfHosted = create<SelfHostedStore>()(() => ({ computers: [], status: {}, supported: null, unread: {} }));

let reading: Promise<SelfHostedComputer[]> | null = null;

/** Reads the list from this computer's core (asks at once share one read). */
export function loadSelfHosted(): Promise<SelfHostedComputer[]> {
  reading ??= localGateway().call('selfHosted.list', {}, { timeoutMs: 10_000 })
    .then((r) => { useSelfHosted.setState({ computers: r.computers, supported: true }); return r.computers; })
    .catch((e: unknown) => {
      if (e instanceof GatewayError && e.code === 'unknown_method') useSelfHosted.setState({ supported: false });
      return useSelfHosted.getState().computers;
    })
    .finally(() => { reading = null; });
  return reading;
}

/** Pairs with another AppuBot from its pairing link; the list is read again. */
export async function addSelfHosted(p: { link: string; url?: string; name?: string }): Promise<SelfHostedComputer> {
  // pairing tries each of the link's addresses: a few seconds each at most, plus the channel's handshake
  const added = await localGateway().call('selfHosted.add', p, { timeoutMs: 120_000 });
  await loadSelfHosted();
  return added;
}

export async function removeSelfHosted(id: string): Promise<void> {
  await localGateway().call('selfHosted.remove', { id }, { timeoutMs: 10_000 });
  await loadSelfHosted();
}

export async function renameSelfHosted(id: string, name: string): Promise<void> {
  await localGateway().call('selfHosted.rename', { id, name }, { timeoutMs: 10_000 });
  await loadSelfHosted();
}

/** The self-hosted computer a cloud client target is (`self:<id>`), if it is one this app knows. */
export function selfHostedOf(team: string | null | undefined): SelfHostedComputer | undefined {
  const id = selfHostedIdOf(team);
  return id ? useSelfHosted.getState().computers.find((c) => c.id === id) : undefined;
}

/** A target's name for the switcher and messages (its id when the list hasn't been read). */
export function selfHostedName(team: string): string {
  return selfHostedOf(team)?.name ?? selfHostedIdOf(team) ?? team;
}

export { selfHostedTarget };

let checking: Promise<void> | null = null;

/** Asks whether each self-hosted computer answers now (asks at once share one). */
export function checkSelfHosted(): Promise<void> {
  if (!useSelfHosted.getState().computers.length) return Promise.resolve();
  checking ??= localGateway().call('selfHosted.status', {}, { timeoutMs: 15_000 })
    .then((r) => {
      const at = Date.now();
      useSelfHosted.setState({ status: Object.fromEntries(Object.entries(r.computers).map(([id, v]) => [id, { ...v, at }])) });
    })
    .catch(() => { /* a core from before the status call: no dots */ })
    .finally(() => { checking = null; });
  return checking;
}
