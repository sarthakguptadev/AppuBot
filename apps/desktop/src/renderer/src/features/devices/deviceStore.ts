/**
 * The devices the person's bots can work on (protocol `workDevices.ts`), in the window: read once Settings › Devices
 * asks, then kept by the cloud's `workDevices.updated`. Asked over the cloud's own connection (`followWorkDevices`), and
 * only of a cloud whose hello names them (`supported`, `WORK_DEVICES_FEATURE`), which a dropped connection doesn't change.
 */
import { create } from 'zustand';
import { BOT_COMPUTER_FEATURE, WORK_DEVICES_FEATURE, type MethodParams, type SandboxStatus, type WorkDevice, type WorkDevices } from '@appubot/protocol';
import { GatewayError, type GatewayLike } from '../../lib/gateway';

/** `forBot`: it also keeps the computer each bot starts on (`BOT_COMPUTER_FEATURE`) */
export const useWorkDevices = create<{ list: WorkDevices | null; supported: boolean; forBot: boolean; failed: boolean }>()(() => ({ list: null, supported: false, forBot: false, failed: false }));

type Client = Pick<GatewayLike, 'call' | 'onAny' | 'onState' | 'state' | 'serverFeatures'>;
let from: Client | null = null;
/** where Settings › Devices opens straight on Add a device (`ui.openSettings('devices', ADD_DEVICE)`) */
export const ADD_DEVICE = 'add-device';
/** how long the cloud has to say it keeps devices, after a switch to it */
const DEVICES_WAIT_MS = 15_000;
/** Runs `then` once the cloud on screen has its Devices page: at once, or when its hello says so (after a switch from a server); never where it doesn't. */
export function onceDevices(then: () => void): void {
  if (useWorkDevices.getState().supported) { then(); return; }
  const timer = setTimeout(() => stop(), DEVICES_WAIT_MS);
  const stop = useWorkDevices.subscribe((s) => { if (!s.supported) return; clearTimeout(timer); stop(); then(); });
}
/** Settings › Devices was opened on this connection: a reconnect reads the list again */
let wanted = false;

const setDevices = (devices: WorkDevice[]): void => useWorkDevices.setState((s) => (s.list ? { list: { ...s.list, devices } } : {}));
const setOne = (d: WorkDevice): void => {
  const have = useWorkDevices.getState().list?.devices ?? [];
  setDevices(have.some((x) => x.id === d.id) ? have.map((x) => (x.id === d.id ? d : x)) : [...have, d]);
};
const client = (): Client => { if (!from) throw new GatewayError('not_connected', ''); return from; };

export async function loadWorkDevices(): Promise<void> {
  const c = from;
  wanted = true;
  if (!c || !useWorkDevices.getState().supported) return;
  try {
    const list = await c.call('workDevices.list', {});
    if (from === c) useWorkDevices.setState({ list, failed: false });
  } catch {
    if (from === c) useWorkDevices.setState({ failed: true });
  }
}

export async function makeDevice(p: MethodParams<'workDevices.make'>): Promise<WorkDevice> {
  const d = await client().call('workDevices.make', p);
  setOne(d);
  return d;
}
/** A laptop's app lends it to the person's bots: it is one of their devices from then on, with the link's id. */
export async function linkLaptop(p: MethodParams<'macFiles.link'>): Promise<void> { await client().call('macFiles.link', p); await loadWorkDevices(); }
export async function updateDevice(p: MethodParams<'workDevices.update'>): Promise<void> { setOne(await client().call('workDevices.update', p)); }
export async function wakeDevice(id: string): Promise<void> { setOne(await client().call('workDevices.wake', { id })); }
export async function sleepDevice(id: string): Promise<void> { setOne(await client().call('workDevices.sleep', { id })); }
export async function deleteDevice(id: string): Promise<void> {
  await client().call('workDevices.delete', { id });
  setDevices((useWorkDevices.getState().list?.devices ?? []).filter((d) => d.id !== id));
}

/** A device in the words its screen's viewer reads (`features/brain/brainSandbox.ts`); undefined: no device has this id. */
export function deviceStatus(id: string | undefined): SandboxStatus | undefined {
  const d = id === undefined ? undefined : useWorkDevices.getState().list?.devices.find((x) => x.id === id);
  if (!d) return undefined;
  if (d.state === 'on') return { phase: 'ready' };
  if (d.state === 'starting') return { phase: 'starting' };
  return { phase: 'none', ...(d.error ? { error: { code: 'failed', message: d.error.message } } : {}) };
}

export function followWorkDevices(c: Client): () => void {
  from = c;
  wanted = false;
  useWorkDevices.setState({ list: null, supported: false, forBot: false, failed: false });
  const hello = (): void => {
    const supported = !!c.serverFeatures?.includes(WORK_DEVICES_FEATURE);
    const forBot = supported && !!c.serverFeatures?.includes(BOT_COMPUTER_FEATURE);
    useWorkDevices.setState(supported ? { supported, forBot } : { list: null, supported, forBot, failed: false });
    if (wanted) void loadWorkDevices();
  };
  if (c.state === 'connected') hello();
  const offs = [
    c.onAny((event, payload) => { if (event === 'workDevices.updated') setDevices((payload as { devices: WorkDevice[] }).devices); }),
    c.onState((s) => { if (s === 'connected') hello(); }),
  ];
  return () => {
    for (const off of offs) off();
    if (from !== c) return;
    from = null;
    wanted = false;
    useWorkDevices.setState({ list: null, supported: false, forBot: false, failed: false });
  };
}
