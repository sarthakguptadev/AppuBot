/**
 * The window's second gateway client: the user's AppuBot Cloud computer, reached over AppuBot Connect's end-to-end
 * channel straight to its public port (`wss://<slug>.agent37.app/secure`, client `directSession` with the key pinned
 * at pairing; WebCrypto's AES-GCM does the sealing in the renderer). Plan §4.4, §5.7, §5.8.
 *
 * The person may have several cloud computers: their own and one per team they're on (Work plans). One is connected at
 * a time: `switchComputer('cloud', team)` picks which (`team` absent: their own), and a switch to another one drops the
 * previous client once the next one can be made (a bot carried to another one meanwhile gets a client of its own).
 *
 * The computer switcher swaps what the window shows: `switchComputer('cloud')` makes this client the one `gateway()` /
 * `rpc()` talk to and refills the store from its hello; going back reconnects the Mac's own client for a fresh hello
 * (while the cloud was on screen the Mac's events were left out, so its snapshot is stale). One roster at a time.
 *
 * Hours: an open connection keeps the cloud awake, so it is open only while the person is there (`cloudHold.ts`): the
 * window in front with the cloud on screen holds it (until `AWAY_MS` without a click or key: a Mac left on), the
 * window visible behind another app for `IDLE_CLOSE_MS` after the last look, a hidden window closes it at once
 * (§5.8 item 4, revised 2026-11-06: a computer in use never sleeps, and the app in front is in use). A closed socket
 * opens again, waking the computer, at the next look. Files and uploads go through the channel too: never a URL with
 * the device token on it.
 */
import { create } from 'zustand';
import { CLOUD_READY_TIMEOUT_MS, GatewayClient, cloudDirectUrl, directSession, pathOfUrl, relayFetch, relaySession, uploadStream, type BodySource, type ConnectionState, type RelaySession } from '@appubot/client';
import { PRESENCE_EVERY_MS, WATCH_FEATURE, fromBase64Url, safeGatewayPath, setChannelCipher, webCryptoChannelCipher, type FileAttachment, type Snapshot } from '@appubot/protocol';
import { CLIENT_FEATURES, GatewayError, activeComputer, cloudGateway, errorMessage, localGateway, setActiveComputer, setCloudGateway, type ComputerId, type GatewayLike } from '../../lib/gateway';
import { applyEvent } from '../../lib/events';
import { native } from '../../lib/native';
import { machineParams, t } from '../../lib/i18n';
import { macName } from '../../lib/macName';
import { blobUrl, dropBlobUrl } from '../../lib/blobUrl';
import { useNetwork } from '../../lib/connectionQuiet';
import { IS_WEB } from '../../lib/platform';
import { dismissToast, getState, isSideView, pushToast, setState, setComputerOnScreen, ui, useStore, type AppState } from '../../lib/store';
import type { BrainNotice, CloudConnection, CloudServerConnection } from '@appubot/protocol';
import { busyKey, cloudCall, cloudConnection, loadCloud, pairCloud, useCloud } from './cloudAccount';
import { canWork, cloudItself, cloudPhase } from './cloudView';
import { moveDraft } from '../chat/drafts';
import { forgetCommands } from '../chat/threadCommands';
import { IDLE_CLOSE_MS, holdLeftMs, holdsCloud, type HoldState } from './cloudHold';
import { cloudCacheKey, computerDisplayName, computerOfSlot, extraComputers, hasComputer, launchCloud, lostCloudCaches, onBrain, ownCloudPaused, ownCloudState, ownPlanWorks, ownServers, planPaused, savedCloudComputer, serverOf, serverOfSlot, serverState, slotTarget, teamOfCacheKey, teamOfSlot, viewOfSlot, workingClouds } from '@appubot/chat-core';
import { MAC, dropRosters, followRoster, keepRoster, stopFollowing, useRosters } from './rosters';
import { keepInMemory, restoreComputer, serializeComputer, type RestoredComputer } from './cloudCacheData';
import { loadMacRemembered, readRemembered, type RememberedMap } from '../../lib/rememberedData';
import { oneListOn } from './oneList';
import { cloudWelcomedKeys, markCloudWelcomed } from './CloudWelcome';
import { checkServer } from './serverCheck';
import { dropSendsFor, failWaiting, hasPending, pumpOutbox, restoreSends, rethreadSends, sendsFor, setOutboxLink, useOutbox } from '../../lib/outbox';
import { BrainGateway, isBrainClient } from '../brain/brainGateway';
import { brainOn, readWeekStart, takeNotice } from '../brain/brainStore';
import { brainTransport, brainWireClient, brainWireOn, isBrainWireClient } from '../brain/brainWire';
import { withSandboxLive } from '../brain/sandboxLive';
import { brainComputerView, computerOfBot, followSandbox, sandboxReady, useSandbox } from '../brain/brainSandbox';
import { followCredits } from '../brain/credits';
import { followWorkDevices } from '../devices/deviceStore';
import { loadWebBrainStatus } from '../brain/webBrainStatus';
import { filesDeleted, saysDeleted } from '../../lib/deletedFiles';
import { cloudWords, setCloudItself } from './cloudWords';
import { closeBrainEarly, setCloudWindow, takeBrainEarly, type EarlyBrain } from './brainEarly';
import { APP_SPOT } from '../../lib/said';

export { IDLE_CLOSE_MS };

export interface CloudLink {
  /** the computer on screen */
  computer: ComputerId;
  /** the cloud client's connection (while the cloud is on screen, `useStore.conn` mirrors it too) */
  conn: ConnectionState | 'idle';
  error?: string;
  /** the cloud's hello came since it was put on screen: its bots are in the store */
  ready: boolean;
  /** switching (pairing, reading the connection) */
  switching: boolean;
  /** which cloud computer the cloud client is (or was last) for: a team's id, the slot of one more computer of the person's own (`c:<id>`, chat-core `computerSlot`), absent for their first */
  team?: string;
  /** what is on screen is the computer's saved copy (cloudCacheData.ts) until its hello lands (`ready`) */
  cached: boolean;
  /** when that copy was saved */
  cachedAt?: number;
  /** at launch only: the window is still being put on the cloud computer it opens on, so nothing of this one shows meanwhile */
  placing: boolean;
}

/** which computer was on screen last (`local`, `cloud`, `cloud:<team>`, `cloud:c:<id>`): the next launch opens on it, as the phone does */
const LAST_COMPUTER_KEY = 'appubot:lastComputer';
/** kept while the last launch ended on a cloud computer: the next one will too, whichever computer was on screen last */
const LAUNCHED_ON_CLOUD_KEY = 'appubot:launchedOnCloud';

/** Whether this launch will most likely end on a cloud computer: the splash then stays up until it has (`placing`). */
function expectsCloudAtLaunch(): boolean {
  if (isSideView()) return false;
  // the web build has no computer of its own: it always opens on a cloud computer when there is one
  if (IS_WEB) return true;
  try { return !!savedCloudComputer(localStorage.getItem(LAST_COMPUTER_KEY)) || localStorage.getItem(LAUNCHED_ON_CLOUD_KEY) === '1'; } catch { return false; }
}

export const useCloudLink = create<CloudLink>()(() => ({ computer: 'local', conn: 'idle', ready: false, switching: false, cached: false, placing: expectsCloudAtLaunch() }));

/** what each computer had open, so switching back lands where you were (keyed `local`, `cloud`, `cloud:<team>`, `cloud:c:<id>`, `server:<id>`) */
type Place = Pick<AppState, 'selectedBotId' | 'threadPick'>;
const places: Partial<Record<string, Place>> = {};
/** a computer's key: one of the person's servers (slot `s:<id>`) is `server:<id>`, so nothing kept for a cloud computer changes meaning */
export const placeKey = (id: ComputerId, team?: string): string => {
  if (id === 'local') return 'local';
  const server = serverOfSlot(team);
  return server ? `server:${server}` : team ? `cloud:${team}` : 'cloud';
};

/** The computer on screen, by the key the rail lists it under: `local`, `cloud`, `cloud:<team>`, `cloud:c:<id>`, `server:<id>`. */
export function screenComputerKey(): string {
  const l = useCloudLink.getState();
  return placeKey(l.computer, l.team);
}
setComputerOnScreen(screenComputerKey);

/** the slices that belong to one computer: emptied on a switch, refilled by its hello */
const EMPTY_COMPUTER: Partial<AppState> = {
  bots: [], threads: [], providers: [], devices: [], computer: null, skills: [], routines: [], channels: [], system: null,
  // its settings too: the last computer's showed in Settings until this one's hello, and a change made from them was
  // sent here whole (its notifications, its power) over this computer's own
  settings: null,
  pendingPermissions: [], pairing: null, teach: null, files: [], filesBot: null, apps: null, voice: null, characters: [], charactersSupported: false,
  frame: null, actionFrames: [], actions: [], lastAction: null, convo: {}, convoLru: [], remembered: {},
  selectedThreadId: null, voiceMode: null,
  // its agents' models, its Slack and Discord accounts, its plan limits and who this person is there: another
  // computer's showed until this one's hello (a model picked from them failed there)
  catalogs: {}, messengers: [], limits: [], limitsSupported: false, person: null,
  // a computer's groups are its own: left in the store they showed on the next computer, with none of their bots
  // groups are assumed until the computer's hello says it has none (an older one), so the + offers New group at once
  groups: [], groupsSupported: true, groupMessages: {}, groupLoaded: {}, groupMore: {}, selectedGroupId: null,
};

/* ---------- files through the channel ---------- */

/** blob: URLs of cloud files fetched so far (by path), and a counter components re-render on */
const blobs = new Map<string, string | 'loading' | 'error'>();
export const useCloudFiles = create<{ rev: number }>()(() => ({ rev: 0 }));

function cloudFileUrl(path: string, fetchImpl: typeof fetch, token: string): string {
  const safe = safeGatewayPath(path);
  if (!safe) return '';
  const have = blobs.get(safe);
  if (have && have !== 'loading' && have !== 'error') return have;
  if (!have) {
    blobs.set(safe, 'loading');
    void fetchImpl(safe, { headers: { authorization: `Bearer ${token}` } })
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        blobs.set(safe, blobUrl(await r.blob()));
      })
      .catch((e: unknown) => { blobs.set(safe, 'error'); console.warn('[cloud] file', safe, errorMessage(e)); })
      .finally(() => useCloudFiles.setState((s) => ({ rev: s.rev + 1 })));
  }
  return '';
}

function dropBlobs(): void {
  for (const v of blobs.values()) if (v.startsWith('blob:')) dropBlobUrl(v);
  blobs.clear();
}

/* ---------- the client ---------- */

/** how the window reaches the computer: a cloud computer's public address, or a server's room on AppuBot Connect */
export type ClientInfo = (CloudConnection | CloudServerConnection) & { team?: string };
/** the account's cloud brain in place of the person's own cloud computer (features/brain, while the account's switch is on) */
interface BrainInfo { brain: true; team?: undefined }
const BRAIN_INFO: BrainInfo = { brain: true };
/** the account's brain over the computer's own protocol (features/brain/brainWire.ts), where it answers it; `team`: a shared plan's or team's */
interface WireInfo { wire: true; team?: string }
const wireInfo = (team?: string): WireInfo => ({ wire: true, ...(team ? { team } : {}) });
/** that cloud is reached as a brain: the person's own, or a shared plan's or team's */
const wireOn = (team?: string): boolean => (team ? onBrain(useCloud.getState().view, team) : brainWireOn());
let made: { info: ClientInfo | BrainInfo | WireInfo; client: GatewayLike; offs: (() => void)[]; fetch: typeof fetch | null } | null = null;
let cipherSet = false;
/** how long a watch connection waits for its hello (an awake computer answers in seconds) */
const WATCH_CONNECT_TIMEOUT_MS = 20_000;
/** the dev mock's stand-in for the cloud computer (VITE_APPUBOT_MOCK) */
let factory: ((info: ClientInfo) => GatewayLike) | null = null;
export function setCloudClientFactory(fn: ((info: ClientInfo) => GatewayLike) | null): void { factory = fn; }

/** each real cloud client's fetch through its channel (the dev mock has none) */
const fetches = new WeakMap<GatewayLike, typeof fetch>();
/** what each client was made for (its token for files read through its channel) */
const infos = new WeakMap<GatewayLike, ClientInfo>();

/** a Blob's bytes for `uploadStream`, a megabyte at a time */
const BLOB_PIECE = 1024 * 1024;
export function blobPieces(blob: Blob): BodySource {
  let at = 0;
  return {
    read: async () => {
      if (at >= blob.size) return null;
      const piece = new Uint8Array(await blob.slice(at, at + BLOB_PIECE).arrayBuffer());
      at += piece.length;
      return piece;
    },
  };
}

/**
 * The cloud's GatewayLike: GatewayClient over the channel, with files and uploads through it too. A cloud computer's
 * channel runs straight to its public port (a sleeping one is woken by it, so its first answer may take minutes); a
 * server's runs through AppuBot Connect's relay to its room (`connect://<room>`), never asleep, so the ordinary
 * timeouts apply. `watch`: a connection that only follows the computer's list (watchList.ts), which never waits for a
 * computer to wake: the computer was awake when it was opened.
 */
export function makeClient(info: ClientInfo, o: { watch?: boolean } = {}): GatewayLike {
  if (!cipherSet) {
    // AES-GCM through WebCrypto (native speed); the renderer has no node:crypto
    const c = webCryptoChannelCipher();
    if (c) setChannelCipher(c);
    cipherSet = true;
  }
  const macKey = fromBase64Url(info.key);
  if (!macKey || macKey.length !== 32) throw new Error(t('cloud.view.keyMissing'));
  const device = { id: info.deviceId, name: macName(), platform: 'desktop' as const, appVersion: native().version };
  const log = (...args: unknown[]) => console.warn('[cloud]', ...args);
  let session: () => RelaySession;
  let client: GatewayClient;
  const features = o.watch ? [...CLIENT_FEATURES, WATCH_FEATURE] : CLIENT_FEATURES;
  if ('room' in info) {
    const room = info.room;
    const relay = info.relay ? { relayUrl: info.relay } : {};
    session = () => relaySession({ connectId: room, macKey, ...relay });
    client = new GatewayClient({ baseUrl: `connect://${room}`, token: info.token, device, features, openSocket: (u) => session().openSocket(pathOfUrl(u)), log });
  } else {
    const url = cloudDirectUrl(info.publicUrl);
    session = () => directSession({ url, macKey, cloud: true });
    client = new GatewayClient({
      baseUrl: info.publicUrl,
      token: info.token,
      device,
      features,
      // a sleeping computer is woken by the connection itself: its first answer may take minutes
      connectTimeoutMs: o.watch ? WATCH_CONNECT_TIMEOUT_MS : CLOUD_READY_TIMEOUT_MS + 10_000,
      callTimeoutMs: 60_000,
      openSocket: (u) => session().openSocket(pathOfUrl(u)),
      log,
    });
  }
  const fetchImpl = relayFetch(session);
  fetches.set(client, fetchImpl);
  return Object.assign(client, {
    fileUrl: (file: Pick<FileAttachment, 'url'> | string): string => {
      const raw = typeof file === 'string' ? file : file.url;
      return /^(data:|blob:|https?:)/.test(raw) ? raw : cloudFileUrl(raw, fetchImpl, info.token);
    },
    // the bytes themselves, read from the Blob a piece at a time as the channel takes them (a bot's bundle in a transfer
    // runs to hundreds of MB: never copied whole into a second and third buffer here)
    upload: async (file: Blob, name: string): Promise<FileAttachment> => uploadStream(session(), info.token, { name, type: file.type, pieces: blobPieces(file) }),
  });
}

/** this Mac is paired with that cloud computer already (the person's own, one more of theirs, or a team's) */
function pairedWith(team?: string): boolean {
  const v = useCloud.getState().view;
  const extra = computerOfSlot(team) ?? serverOfSlot(team);
  if (extra) return !!v?.computers?.find((c) => c.id === extra)?.paired;
  return team ? !!v?.teams?.find((t) => t.team.id === team)?.paired : !!v?.paired;
}

/**
 * Drops the made client (another cloud computer is wanted, or none). `replaced`: another client takes its place in the
 * same moment (`takeClient`), so the window never reads as this Mac's meanwhile.
 */
function dropClient(replaced = false): void {
  if (!made) return;
  stopPresence();
  // off screen, its list in the sidebar no longer follows it (its own handlers that would say so go with it)
  const key = placeKey('cloud', made.info.team);
  if (screenComputerKey() !== key) stopFollowing(key);
  made.offs.forEach((f) => f());
  made.client.close();
  made = null;
  dropBlobs();
  forgetCommands();
  if (!replaced) setCloudGateway(null);
}

/** The client for one cloud computer, made (pairing this Mac first when it isn't yet) on first use. */
/** a failure the person has already been told about another way (a dialog is open): no toast on top of it */
class SaidAlready extends Error {}

/** the made client is that cloud computer's */
const madeFor = (team?: string): boolean => !!made && (made.info.team ?? undefined) === team;

async function ensureClient(team?: string): Promise<GatewayLike> {
  if (wireOn(team)) return made && madeFor(team) && (MOCK || isBrainWireClient(made.client)) ? made.client : takeClient(team, wireInfo(team));
  if (!team && brainOn()) return made && isBrainClient(made.client) ? made.client : takeClient(undefined, BRAIN_INFO);
  if (made && madeFor(team) && !isBrainClient(made.client) && !isBrainWireClient(made.client)) return made.client;
  const info = await connectionFor(team);
  return made && madeFor(team) ? made.client : takeClient(team, info);
}

/**
 * How the window reaches one cloud computer, pairing this Mac first when it isn't yet. Nothing changes meanwhile: the
 * client made before (on screen or not) stays until `takeClient`, and stays for good when this fails.
 */
async function connectionFor(team?: string): Promise<ClientInfo> {
  let info = await cloudConnection(team).catch(() => null);
  if (!info && !pairedWith(team)) {
    const paired = await pairCloud(team);
    if (paired === 'full') throw new SaidAlready(t(teamOfSlot(team) ? 'cloud.view.removeDeviceTeam' : 'cloud.view.removeDevice', machineParams()));
    // (a server's failure was said under its own name)
    if (!paired && serverOfSlot(team)) throw new SaidAlready();
    if (!paired) throw new Error(t(teamOfSlot(team) ? 'cloud.view.couldntConnectTeam' : 'cloud.view.couldntConnect', machineParams()));
    info = await cloudConnection(team).catch(() => null);
  }
  if (!info) throw new Error(t('cloud.view.notReady'));
  return { ...info, ...(team ? { team } : {}) };
}

/** how long after a device was removed its sign-in may still be ending */
const ENDING_MS = 2000;
/**
 * The cloud refused this window (asked once for each drop). On the web the sign-in may be over, ended from another
 * device: this browser signs out then too, and forgets what it kept. Else, on a shared plan's or team's, the account
 * says whether the person is still on it.
 */
async function whyRefused(client: GatewayLike, team?: string): Promise<void> {
  if (IS_WEB && isBrainWireClient(client)) {
    if (client.refusal === 'revoked') await new Promise((r) => setTimeout(r, ENDING_MS));
    const over = await client.wireFetch('/api/health').then((r) => r.status === 401, () => false);
    if (over) { await cloudCall('cloudAccount.signOut', {}).catch(() => undefined); return; }
  }
  if (team) void loadCloud(true);
}

/**
 * Makes `team`'s client the window's own (`made`, the one `gateway()` talks to while a cloud computer is on screen) in
 * place of the one before, all at once: the computer the store shows and the client the window talks to only change
 * together (a switch puts its copy on screen in the same moment).
 */
function takeClient(team: string | undefined, info: ClientInfo | BrainInfo | WireInfo): GatewayLike {
  dropClient(true);
  if (team || !('wire' in info)) closeBrainEarly();
  const ready = takeBrainEarly();
  untold = ready;
  const client = ready ? ready.client : 'brain' in info ? new BrainGateway() : 'wire' in info ? wireClient(team) : factory ? factory(info) : makeClient(info);
  if (!('brain' in info) && !('wire' in info)) infos.set(client, info);
  const key = placeKey('cloud', team);
  let askedWhy = false;
  const webBrain = IS_WEB && 'wire' in info;
  const offs = [
    // a ticket refused (the free week over, signed out) waits for the account to change: then it tries again
    ...(isBrainWireClient(client) ? [useCloud.subscribe((st, before) => {
      if (st.view !== before.view && client.state === 'unauthorized' && wireOn(team) && st.view?.account !== before.view?.account) client.connect();
    })] : []),
    // that cloud's computer on demand (the computer entry shows it) and its Usage Credits
    ...(isBrainWireClient(client) ? [followSandbox(client, team), followCredits(client, team), followWorkDevices(client)] : []),
    // the person's own plan: a refusal may be the free week's end, which it says
    ...(webBrain && !team ? [client.onState((s) => { if (s === 'connected' || s === 'unauthorized') void loadWebBrainStatus({ opening: true }); })] : []),
    client.onAny((event, payload) => {
      // off screen and still open (the hold's last minutes): its list in the sidebar follows it (rosters.ts)
      if (activeComputer() !== 'cloud') { followRoster(key, event, payload); return; }
      const hello = (event as string) === 'hello';
      // before `ready`: nothing goes out to a chat by the id it had on the computer that moved
      const moved = hello && !team && !('brain' in info) ? movedChats((payload as Snapshot).threads).flatMap(([from, to]) => rethreadSends(from, to)) : [];
      if (hello) {
        useCloudLink.setState({ ready: true, error: undefined });
        // what was loaded from the copy (or before a drop) asks for its newest page again
        setState((st) => ({ convo: Object.fromEntries(Object.entries(st.convo).map(([k, v]) => [k, v.loaded ? { ...v, loaded: false, loading: false } : v])) }));
      }
      applyEvent(event, payload);
      restoreSends(moved);
      if (!team && (event as string) === 'brain.notice') takeNotice(payload as BrainNotice);
      // messages waiting for the computer go now
      if (hello) pumpOutbox();
    }),
    client.onState((state, err) => {
      const was = useCloudLink.getState().conn;
      useCloudLink.setState({ conn: state, error: err });
      if (state !== 'connected' && activeComputer() !== 'cloud') stopFollowing(key);
      if (activeComputer() === 'cloud') setState({ conn: state, connError: err });
      // a computer that refuses this Mac (or speaks another version) takes nothing: what waits shows "Not sent"
      if (state === 'unauthorized' || state === 'incompatible') failWaiting(err ?? cloudWords('cloud.view.refusedMessage', undefined, team ?? null), cloudCacheKey(team));
      // a computer coming up reads as waking in Settings and the switcher meanwhile: once it answers, its state is read
      // again (a few seconds' old view will do); a drop asks only for a view over a minute old, so a socket retrying
      // doesn't read the backend on every try. The brain has no computer whose state changes with its connection, so the
      // web app, where each read is a request, takes the view it opened with, and asks nothing when it closes the socket
      if (state === 'connected') startPresence(client); else stopPresence();
      if (state === 'unauthorized' && 'wire' in info && (team || webBrain) && !askedWhy) { askedWhy = true; void whyRefused(client, team); }
      if (state === 'connected') askedWhy = false;
      if (state === 'connected' && was !== 'connected') void loadCloud(!webBrain);
      else if (state === 'closed' && was === 'connected' && !selfClosed && !webBrain) void loadCloud();
      if (state === 'closed') selfClosed = false;
      // dropped while the tab is hidden: it opens again at the next look, instead of a ticket for every try until then
      if (webBrain && state === 'reconnecting' && document.visibilityState === 'hidden') queueMicrotask(() => { if (made?.client === client && document.visibilityState === 'hidden') closeCloud(); });
    }),
  ];
  // from here what it hears goes to the window; a hello still to come tells it all by itself
  ready?.off();
  if (client.state !== 'connected') untold = null;
  made = { info, client, offs, fetch: fetches.get(client) ?? null };
  setCloudGateway(client);
  return client;
}

/**
 * The chats shown here from before the person's own cloud moved (to the new cloud, or back), by the ids they have there: the same
 * bot's, made at the same moment. The chat picked and the words in its composer go along; what waits to be sent is the caller's.
 */
function movedChats(now: Snapshot['threads']): [string, string][] {
  const moved: [string, string][] = [];
  for (const old of getState().threads) {
    if (now.some((x) => x.id === old.id)) continue;
    const to = now.find((x) => x.botId === old.botId && x.createdAt === old.createdAt);
    if (!to) continue;
    moved.push([old.id, to.id]);
    moveDraft(`thread:${old.id}`, `thread:${to.id}`);
  }
  const ids = new Map(moved);
  if (moved.length) setState((st) => ({ threadPick: Object.fromEntries(Object.entries(st.threadPick).map(([bot, id]) => [bot, ids.get(id) ?? id])) }));
  return moved;
}

/** what the window's client heard before it was on screen (it connected early): told to the window once it is */
let untold: EarlyBrain | null = null;

const MOCK = import.meta.env.VITE_APPUBOT_MOCK === '1';

/** The brain's client, with its files as blobs the way a cloud computer's are (through its own fetch, never a URL with a session on it). */
function wireClient(team?: string) {
  // the dev mock's stand-in for it
  if (MOCK && factory) return factory({ hostName: 'AppuBot Cloud', ...(team ? { team } : {}) } as ClientInfo) as never;
  const transport = brainTransport(team);
  // the bot browser on the account's computer on demand goes to that computer's own live socket (brain/sandboxLive.ts): a bot's is on its first
  const client = withSandboxLive(brainWireClient(transport, team ? { account: team } : {}), {
    computerOf: (botId) => { const list = useSandbox.getState().computers; return list ? computerOfBot(list, botId, 1)?.id ?? '' : undefined; },
    liveUrl: async (id) => (await cloudCall('cloudAccount.sandboxScreen', { ...(id ? { id } : {}), ...(team ? { team } : {}) })).live,
    on: sandboxReady,
    device: { id: IS_WEB ? transport.deviceId() || 'web' : 'desktop', name: IS_WEB ? 'AppuBot on the web' : macName(), platform: IS_WEB ? 'web' : 'desktop' },
  });
  fetches.set(client, client.wireFetch);
  return Object.assign(client, {
    fileUrl: (file: Pick<FileAttachment, 'url'> | string): string => {
      const raw = typeof file === 'string' ? file : file.url;
      return /^(data:|blob:|https?:)/.test(raw) ? raw : cloudFileUrl(raw, client.wireFetch, '');
    },
  });
}

setCloudWindow({ client: () => wireClient(), open: () => !!made, forget: () => forgetCloud() });

/* ---------- presence: the person's phones stay quiet while they're at this Mac ---------- */

let presenceTimer: ReturnType<typeof setInterval> | null = null;
let presenceClient: GatewayLike | null = null;
/** the web app said the person isn't here: that holds until they are, so it isn't said again */
let saidAway = false;
/** how long the brain may take to answer a returning tab before its socket counts as dead (a computer that slept, a phone that froze the page) */
const ALIVE_MS = 10_000;

/** at this Mac: main's word (window in front, or the keyboard or mouse used lately, unlocked); an older main, the window's focus */
export async function atThisMac(): Promise<boolean> {
  const ask = native().atComputer;
  if (ask) return ask().catch(() => false);
  return document.visibilityState !== 'hidden' && (typeof document.hasFocus !== 'function' || document.hasFocus());
}

/**
 * Tells the cloud computer whether its person is at this Mac (`devices.presence {desk}`): while they are, it pushes
 * nothing to their phones, as a Mac running the bots doesn't. Said on connecting, every PRESENCE_EVERY_MS and when the
 * window gains or loses focus; a computer from before ignores it (an unknown key is dropped, an unknown method refused).
 * `back`: the tab was hidden with the brain's socket kept, so no answer means the socket died meanwhile: a new one.
 */
function sayPresence(back = false): void {
  const client = presenceClient;
  if (!client) return;
  void atThisMac().then((at) => {
    if (presenceClient !== client || client.state !== 'connected') return;
    if (IS_WEB && !at && saidAway && !back) return;
    saidAway = !at;
    client.call('devices.presence', { foreground: at, desk: true }, back ? { timeoutMs: ALIVE_MS } : undefined).then(() => { if (at && isBrainWireClient(client)) readWeekStart(); }).catch((e: unknown) => {
      if (back && e instanceof GatewayError && e.code === 'timeout' && presenceClient === client) { client.close(); client.connect(); }
    });
  });
}

function startPresence(client: GatewayLike): void {
  presenceClient = client;
  saidAway = false;
  sayPresence();
  presenceTimer ??= setInterval(() => sayPresence(), PRESENCE_EVERY_MS);
}

function stopPresence(): void {
  presenceClient = null;
  if (presenceTimer) clearInterval(presenceTimer);
  presenceTimer = null;
}

/** the cloud's socket is being reopened by this window for a fresh hello (not a drop worth reading the account for) */
let selfClosed = false;

/**
 * Closes the cloud's socket (it stays made, to open again on the next look); its computer may sleep. Not while a
 * message is still on its way there (the person sent it: it goes first, then the hold applies).
 */
function closeCloud(): void {
  // the brain's chats come from the Mac's core: nothing to let sleep
  if (made && isBrainClient(made.client)) return;
  const key = made ? cloudCacheKey(made.info.team) : null;
  if (hasPending(useOutbox.getState().sends, key)) { scheduleCheck(); return; }
  if (made && made.client.state !== 'idle' && made.client.state !== 'closed') made.client.close();
}

/** Forgets the cloud client entirely (signed out, computer deleted): back on this Mac. */
export function forgetCloud(): void {
  if (activeComputer() === 'cloud') void switchComputer('local');
  // signed out (or the computer deleted): nothing of the cloud computers stays in this window
  copies.clear();
  dropSendsFor(null);
  dropRosters((k) => k !== MAC);
  closeSide();
  if (!made) return;
  dropClient();
  useCloudLink.setState({ conn: 'idle', ready: false, error: undefined, team: undefined });
}

/** A team's computer (or one more of the person's own, by its slot) is gone for this person (they left or were removed; its plan ended and it was deleted): back on this Mac if it was on screen. */
export function forgetTeamCloud(team: string): void {
  const key = cloudCacheKey(team);
  copies.delete(key);
  dropSendsFor(key);
  dropRosters((k) => k === placeKey('cloud', team));
  if (side?.team === team) closeSide();
  if (made?.info.team !== team) return;
  forgetCloud();
  // the web build has no bots of its own: on to another cloud computer that can work
  if (IS_WEB && brainWireOn()) { void switchComputer('cloud'); return; }
  const c = useCloud.getState();
  const other = IS_WEB && c.supported !== false ? workingClouds(c.view).find((u) => u.team !== team) : undefined;
  if (other) void switchComputer('cloud', other.team);
}

/**
 * Swaps the store's computer slices: this one's place is kept (and its copy: this Mac's in memory, a cloud computer's
 * saved), the other's comes back at once from its copy (`copy`) when there is one, else once its hello lands.
 */
function swapPlace(from: string, to: string, copy?: RestoredComputer | null): void {
  const s = getState();
  places[from] = { selectedBotId: s.selectedBotId, threadPick: s.threadPick };
  // the sidebar goes on listing its bots (rosters.ts)
  keepRoster(from, s);
  if (from === 'local') localCopy = keepInMemory(s);
  else saveCopyNow();
  const back = places[to];
  const restored: Partial<AppState> = to === 'local' ? (localCopy ?? {}) : (copy?.state ?? {});
  setState({
    ...EMPTY_COMPUTER, ...restored,
    // where you were here this run wins over the saved copy's place
    selectedBotId: back?.selectedBotId ?? restored.selectedBotId ?? null, threadPick: back?.threadPick ?? restored.threadPick ?? {},
    selectedThreadId: null, settingsSection: s.settingsSection, supportOpen: s.supportOpen,
  });
  ui.syncSelection();
}

/* ---------- saved copies (cloudCacheData.ts; on disk through this Mac's core, services/cloudCache.ts) ---------- */

/** this Mac's slices while a cloud computer is on screen (memory only: its hello is a local round trip away) */
let localCopy: Partial<AppState> | null = null;
/** each cloud computer's latest copy this run (by `cloudCacheKey`), so a switch back never waits for the disk */
const copies = new Map<string, string>();
/** this Mac's core predates saved copies (`unknown_method`): memory only for this run */
let diskless = false;

/** the saved-copy key of the cloud computer on screen (null while this Mac is) */
function screenKey(): string | null {
  const l = useCloudLink.getState();
  return l.computer === 'cloud' && activeComputer() === 'cloud' ? cloudCacheKey(l.team) : null;
}

/** A cloud computer's copy: this run's, else the one on disk. Never calls the backend or the computer. */
async function readCopy(team?: string): Promise<RestoredComputer | null> {
  const key = cloudCacheKey(team);
  let json = copies.get(key) ?? null;
  if (!json && !diskless) {
    try {
      json = (await localGateway().call('cloudAccount.cacheGet', slotTarget(team), { timeoutMs: 5000 }))?.data ?? null;
    } catch (e) {
      if (e instanceof GatewayError && e.code === 'unknown_method') diskless = true;
      else console.warn('[cloud] reading the saved copy failed', errorMessage(e));
    }
  }
  return json ? restoreComputer(json) : null;
}

/**
 * A computer's screens' last answers (lib/remembered.ts) while it isn't on screen: a cloud computer's or server's from
 * its saved copy (this run's, else the one on disk), this Mac's from where it keeps them. Nothing is woken or asked.
 */
export async function rememberedOn(c: { kind: 'local' | 'cloud'; team?: string }): Promise<RememberedMap> {
  if (c.kind === 'local') return loadMacRemembered();
  return readRemembered((await readCopy(c.team))?.state.remembered);
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let firstPending = 0;
/** written this long after the last change, or at most this long after the first while changes keep coming */
const SAVE_QUIET_MS = 2000;
const SAVE_MAX_WAIT_MS = 10_000;
/** the first copy of a computer, which has none to open from yet: soon, since what a page writes as it closes can be lost (Safari) */
const SAVE_FIRST_WAIT_MS = 1000;

/** Write the on-screen cloud computer's copy now (a switch away, the window hiding), if it holds a good one. */
function saveCopyNow(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  firstPending = 0;
  const key = screenKey();
  const link = useCloudLink.getState();
  // only a whole picture: the computer's hello this time, or the copy it started from; never a half-filled store
  if (!key || (!link.ready && !link.cached)) return;
  // the brain's chats are kept by the Mac's core itself (cloudBrain.ts), never in the cloud computer's copy
  if (made && isBrainClient(made.client)) return;
  const json = serializeComputer(getState(), sendsFor(key));
  copies.set(key, json);
  if (diskless) return;
  const team = link.team;
  void localGateway().call('cloudAccount.cacheSet', { ...slotTarget(team), data: json }, { timeoutMs: 15_000 }).catch((e: unknown) => {
    if (e instanceof GatewayError && e.code === 'unknown_method') diskless = true;
    else console.warn('[cloud] saving the copy failed', errorMessage(e));
  });
}

/** A change on screen worth keeping: written once things are quiet, or within SAVE_MAX_WAIT_MS while a reply streams. */
function saveSoon(): void {
  const now = Date.now();
  if (!firstPending) firstPending = now;
  if (saveTimer) clearTimeout(saveTimer);
  const key = screenKey();
  const most = !key || copies.has(key) || useCloudLink.getState().cached ? SAVE_MAX_WAIT_MS : SAVE_FIRST_WAIT_MS;
  saveTimer = setTimeout(saveCopyNow, Math.max(0, Math.min(SAVE_QUIET_MS, firstPending + most - now)));
}

/** Forget the copies of computers that aren't the person's any more (memory; the core drops the files itself). */
function pruneCopies(view: ReturnType<typeof useCloud.getState>['view'], before?: ReturnType<typeof useCloud.getState>['view']): void {
  if (!view) return;
  const keys = [...new Set([...copies.keys(), ...Object.values(useOutbox.getState().sends).map((q) => q.key)])];
  const gone = lostCloudCaches({
    signedIn: view.signedIn, read: !!view.readAt && !view.error,
    accountStatus: view.account?.status ?? null, ownState: ownCloudState(view),
    teams: view.teams ? view.teams.map((t) => ({ id: t.team.id, state: t.brain ? null : t.computer?.state ?? null })) : null,
    computers: view.computers ? view.computers.filter((c) => c.kind !== 'server').map((c) => ({ id: c.id, state: c.computer?.state ?? null })) : null,
    servers: view.servers && view.computers ? ownServers(view).map((c) => c.id) : null,
  }, keys);
  for (const key of gone) { copies.delete(key); dropSendsFor(key); }
  if (gone.length) dropRosters((k) => gone.some((g) => placeKey('cloud', teamOfCacheKey(g) ?? undefined) === k));
  // one more computer of the person's own that the account no longer lists (its plan ended and it was deleted): off the screen
  const extra = computerOfSlot(made?.info.team);
  if (extra && view.signedIn && view.readAt && !view.error && view.computers && !view.computers.some((c) => c.id === extra)) forgetTeamCloud(made!.info.team!);
  // a shared plan's or team's cloud the person is no longer on, or whose plan ended: said, and off the screen
  const shared = made && 'wire' in made.info ? made.info.team : undefined;
  if (shared && view.signedIn && view.readAt && !view.error && view.teams && !onBrain(view, shared)) {
    const name = before?.teams?.find((t) => t.team.id === shared)?.team.name;
    // still on it: what stopped it is its plan, and it comes back when that does
    const status = view.teams.find((t) => t.team.id === shared)?.team.status;
    const why = status === 'on_hold' ? 'cloud.view.sharedPaused' : status === 'ended' ? 'cloud.view.sharedEnded' : 'cloud.view.lostAccess';
    const here = activeComputer() === 'cloud';
    if (here && name && !useCloud.getState().busy[busyKey('leave', shared)]) pushToast({ title: t(why, { name: computerDisplayName({ team: name }) }), level: 'info', at: APP_SPOT, sticky: true });
    forgetTeamCloud(shared);
    // back to the cloud of their own plan, where they have one (the web build went to it itself)
    if (here && !IS_WEB && ownPlanWorks(view) && (brainWireOn() || (view.brain !== true && workingClouds(view).some((u) => !u.team)))) void switchComputer('cloud');
  }
  // a server the account no longer lists while servers are on (it was removed): off the screen
  const server = serverOfSlot(made?.info.team);
  if (server && view.signedIn && view.readAt && !view.error && view.servers && !ownServers(view).some((c) => c.id === server)) forgetTeamCloud(made!.info.team!);
}

/** the computers whose saved copy was read for the sidebar this run (rosters.ts) */
const rostersRead = new Set<string>();

/**
 * The sidebar's list of each cloud computer or server that isn't on screen and has none yet: its saved copy, read on
 * this Mac (never the backend or the computer, so nothing wakes). One with no copy lists nothing until it is opened.
 */
export function loadRosters(computers: readonly { key: string; kind: 'local' | 'cloud'; team?: string; current: boolean; pending: boolean }[]): void {
  for (const c of computers) {
    if (c.kind !== 'cloud' || c.current || c.pending || rostersRead.has(c.key) || useRosters.getState().lists[c.key]) continue;
    rostersRead.add(c.key);
    void readCopy(c.team).then((copy) => {
      if (copy && !useRosters.getState().lists[c.key] && screenComputerKey() !== c.key) keepRoster(c.key, copy.state, false, { copy: true });
    });
  }
}

/** The account, as read from the backend just now, runs on a computer of its own and not in the new cloud. */
const backOnComputer = (v: ReturnType<typeof useCloud.getState>['view']): boolean =>
  !!v?.readAt && !v.error && v.brain !== true && v.brainHeld !== true && !brainWireOn() && hasComputer(v) && canWork(cloudPhase(v));

/** Keeps the on-screen cloud computer's copy saved as it changes, and drops lost computers' copies. Mount once. */
export function watchCloudCopies(): () => void {
  const watched = (st: AppState) => [st.bots, st.threads, st.convo, st.remembered, st.routines, st.skills, st.channels, st.providers, st.settings, st.system, st.devices, st.files, st.characters, st.voice, st.limits, st.selectedBotId, st.threadPick];
  let prev = watched(getState());
  const offStore = useStore.subscribe((st) => {
    const next = watched(st);
    if (next.every((v, i) => v === prev[i])) return;
    prev = next;
    if (screenKey()) saveSoon();
  });
  const offSends = useOutbox.subscribe((st, before) => { if (st.sends !== before.sends && screenKey()) saveSoon(); });
  const offView = useCloud.subscribe((st, before) => {
    if (st.view === before.view) return;
    pruneCopies(st.view, before.view);
    // the web app opened on the account as it was the last time: their own cloud is reached another way since
    if (IS_WEB && made && !made.info.team && activeComputer() === 'cloud' && st.view?.readAt && !st.view.error && ('wire' in made.info) !== brainWireOn()) { forgetCloud(); void openLaunchComputer(); }
    if (!IS_WEB && made && !made.info.team && activeComputer() === 'cloud' && !useCloudLink.getState().switching) {
      // their own computer, on screen here, moved to the new cloud: its address answers nothing any more, so the window goes over to it
      if (brainWireOn() && !isBrainWireClient(made.client) && !isBrainClient(made.client)) void switchToBrainWire(placeKey('cloud'), 'cloud');
      // and taken back to the computer it was on: only once the account, read well, has that computer and no new cloud, and the new cloud itself refused this window
      else if (isBrainWireClient(made.client) && made.client.state === 'unauthorized' && backOnComputer(st.view)) void switchComputer('cloud', undefined, { again: true });
    }
    // paid while the web app had only the notice to show (CloudPane `usePausedCloud`): their cloud opens now
    if (IS_WEB && reopened && ownCloudPaused(before.view) && !ownCloudPaused(st.view)) void openLaunchComputer();
  });
  // (the window hiding writes it at once: watchCloudVisibility)
  return () => { offStore(); offSends(); offView(); };
}

// nothing of the cloud on screen yet: the person's own
setCloudItself((team) => {
  const on = useCloudLink.getState();
  const slot = team === undefined ? (on.computer === 'cloud' ? on.team : undefined) : team ?? undefined;
  const { view } = useCloud.getState();
  return slot ? brainComputerView(view, slot) : cloudItself(view);
});

setOutboxLink({
  onScreen: screenKey,
  ready: () => {
    const l = useCloudLink.getState();
    return screenKey() && l.ready && made && made.client.state === 'connected' ? made.client : null;
  },
  wake: () => { lookedNow(); reopenIfOnScreen(); },
  noAnswer: () => cloudWords('app.outbox.noAnswerCloud'),
});

/**
 * Shows this Mac's bots or the cloud's. The cloud's client connects (waking the computer) and its hello refills the
 * store; this Mac's reconnects for a fresh hello. `again`: the cloud on screen once more, as the account says it is reached now.
 */
export async function switchComputer(to: ComputerId, team?: string, o: { again?: boolean } = {}): Promise<void> {
  const from = activeComputer();
  const fromTeam = useCloudLink.getState().team;
  const fromKey = placeKey(from, fromTeam);
  if (!o.again && to === from && (to === 'local' || fromTeam === team)) {
    // Try again on a cloud that didn't answer
    if (to === 'cloud' && made && (made.client.state === 'closed' || made.client.state === 'idle' || made.client.state === 'incompatible')) {
      useCloudLink.setState({ error: undefined });
      lookedNow();
      made.client.connect();
    }
    return;
  }
  if (useCloudLink.getState().switching) return;
  if (to === 'cloud' && wireOn(team)) { await switchToBrainWire(fromKey, from, team); return; }
  if (to === 'cloud' && !team && brainOn()) { await switchToBrain(fromKey, from); return; }
  if (to === 'cloud') {
    // the account as the Mac read it (read now when it hasn't yet: a switch right after launch)
    const view = useCloud.getState().view ?? await loadCloud();
    const teamView = team && view ? view.teams?.find((t) => t.team.id === team) : undefined;
    const extra = computerOfSlot(team) ? extraComputers(view).find((c) => c.id === computerOfSlot(team)) : undefined;
    // one of the person's servers: listed is enough (paused or offline, its notice says so on screen)
    const server = serverOfSlot(team) ? serverOf(view, team) : undefined;
    const phase = server ? 'running' : cloudPhase(team && view && (teamView || extra) ? viewOfSlot(view, team) : team ? null : view);
    if (serverOfSlot(team) && !server) { setState({ settingsSection: 'account', settingsTarget: null }); return; }
    if (!canWork(phase) && !(phase === 'on-hold' && view && hasComputer(team ? viewOfSlot(view, team) : view))) {
      // export-only, suspended, being set up: Settings › Account says what to do
      setState({ settingsSection: 'account', settingsTarget: null });
      return;
    }
    useCloudLink.setState({ switching: true, error: undefined });
    // a server paired already must answer through the relay first, or the person stays where they are (serverCheck.ts);
    // a paused one goes on screen for its notice, and an unpaired one's pairing goes through the relay itself
    if (server && serverState(server) !== 'paused') {
      const info = await cloudConnection(team).catch(() => null);
      if (info && 'room' in info && !(await checkServer(server.id, info))) {
        useCloudLink.setState({ switching: false });
        const id = `server-check-${server.id}`;
        pushToast({ id, title: server.name, body: t('shared.server.noAnswer'), level: 'error', actions: [{ label: t('cloud.tryAgain'), primary: true, onClick: () => { dismissToast(id); void switchComputer('cloud', team); } }] });
        return;
      }
    }
    // from another cloud computer: its copy is saved before its client goes
    if (from === 'cloud') saveCopyNow();
    let client: GatewayLike;
    let copy: RestoredComputer | null;
    try {
      // the saved copy is read on this Mac alone (never the backend or the computer) beside reading how to reach it (a
      // local read too once paired), so both are here in a few milliseconds. The computer on screen stays the one the
      // window talks to until then, and for good when this fails.
      let info: ClientInfo | null;
      [info, copy] = await Promise.all([madeFor(team) && !o.again ? null : connectionFor(team), readCopy(team)]);
      client = made && madeFor(team) && !o.again ? made.client : info ? takeClient(team, info) : await ensureClient(team);
    } catch (e) {
      useCloudLink.setState({ switching: false });
      // nobody asked for it: the next reading of the account tries again
      if (e instanceof SaidAlready || o.again) return;
      pushToast({ title: teamOfSlot(team) ? t('cloud.view.openFailedTeam') : cloudWords('cloud.view.openFailed', undefined, team ?? null), body: errorMessage(e), level: 'error' });
      return;
    }
    closeSide();
    swapPlace(fromKey, placeKey('cloud', team), copy);
    setActiveComputer('cloud');
    rememberComputer(placeKey('cloud', team));
    useCloudLink.setState({ computer: 'cloud', team, switching: false, ready: false, conn: client.state, cached: !!copy, cachedAt: copy?.savedAt });
    setState({ conn: client.state === 'idle' || client.state === 'closed' ? 'connecting' : client.state });
    if (!server) welcomeOnce(team, { ...(team && teamView ? { teamName: teamView.team.name } : {}), ...(extra ? { name: extra.name } : {}) });
    // what was on its way there: from the copy, and what this run still holds for it
    const live = sendsFor(cloudCacheKey(team));
    restoreSends([...(copy?.outbox ?? []).filter((q) => !live.some((l) => l.localId === q.localId)), ...live]);
    lookedNow();
    if (client.state === 'connected' && copy) {
      // already open (within the idle window), but its events were left out while away: a fresh hello over the copy
      selfClosed = true;
      client.close();
      client.connect();
    } else if (client.state === 'idle' || client.state === 'closed') {
      client.connect();
    } else if (client.snapshot) {
      // already open with no copy to show: what it said, a reconnect brings it up to date
      useCloudLink.setState({ ready: true });
      applyEvent('hello', client.snapshot as Snapshot);
    }
    return;
  }
  // back to this Mac: its events were left out while the cloud was on screen, so a reconnect brings a fresh hello.
  // It starts while the cloud is still the active one, so its brief "closed" never reads as this Mac going away.
  const local = localGateway();
  local.close();
  local.connect();
  swapPlace(fromKey, 'local');
  setActiveComputer('local');
  rememberComputer('local');
  useCloudLink.setState({ computer: 'local', ready: false, cached: false, cachedAt: undefined });
  scheduleClose();
  setState({ conn: local.state, connError: undefined });
}

/** The first time a cloud is on screen here: what it is, so a fresh one doesn't read as the app reset (CloudWelcome.tsx). */
function welcomeOnce(team: string | undefined, of: { teamName?: string; name?: string } = {}): void {
  if (IS_WEB) return;
  const view = useCloud.getState().view;
  // (`brain`: also while the new cloud is still being asked whether it answers)
  if (!team && !of.name && (view?.brain === true || oneListOn(view))) return;
  const key = cloudCacheKey(team);
  if (cloudWelcomedKeys().includes(key)) return;
  markCloudWelcomed(key);
  ui.openModal({ kind: 'cloud-welcome', ...of });
}

/**
 * The account's cloud brain on screen in place of the person's own cloud computer: no pairing, no saved copy (the
 * Mac's core keeps the brain's chats) and no computer to wake, so it comes on screen at once.
 */
async function switchToBrain(fromKey: string, from: ComputerId): Promise<void> {
  if (useCloudLink.getState().switching) return;
  if (from === 'cloud') saveCopyNow();
  const client = made && isBrainClient(made.client) ? made.client : takeClient(undefined, BRAIN_INFO);
  closeSide();
  swapPlace(fromKey, placeKey('cloud'), null);
  setActiveComputer('cloud');
  rememberComputer(placeKey('cloud'));
  useCloudLink.setState({ computer: 'cloud', team: undefined, switching: false, ready: false, conn: client.state, cached: false, cachedAt: undefined });
  setState({ conn: client.state === 'idle' || client.state === 'closed' ? 'connecting' : client.state });
  welcomeOnce(undefined);
  restoreSends(sendsFor(cloudCacheKey()));
  lookedNow();
  if (client.state === 'idle' || client.state === 'closed') client.connect();
  else if (client.snapshot) {
    useCloudLink.setState({ ready: true });
    applyEvent('hello', client.snapshot as Snapshot);
  }
}

/**
 * The account's brain on screen over its gateway (`team`: a shared plan's or team's): as a cloud computer is (its saved
 * copy first, then its hello), with no pairing and nothing to wake.
 */
async function switchToBrainWire(fromKey: string, from: ComputerId, team?: string): Promise<void> {
  useCloudLink.setState({ switching: true, error: undefined });
  if (from === 'cloud') saveCopyNow();
  let client: GatewayLike;
  let copy: RestoredComputer | null;
  try {
    copy = await readCopy(team);
    client = await ensureClient(team);
  } catch (e) {
    useCloudLink.setState({ switching: false });
    pushToast({ title: cloudWords('cloud.view.openFailed', undefined, team ?? null), body: errorMessage(e), level: 'error' });
    return;
  }
  closeSide();
  swapPlace(fromKey, placeKey('cloud', team), copy);
  setActiveComputer('cloud');
  rememberComputer(placeKey('cloud', team));
  useCloudLink.setState({ computer: 'cloud', team, switching: false, ready: false, conn: client.state, cached: !!copy, cachedAt: copy?.savedAt });
  setState({ conn: client.state === 'idle' || client.state === 'closed' ? 'connecting' : client.state });
  const teamName = team ? useCloud.getState().view?.teams?.find((x) => x.team.id === team)?.team.name : undefined;
  // one stopped by its plan says so on screen instead, and is welcomed once it works
  if (team || !planPaused(useCloud.getState().view)) welcomeOnce(team, teamName ? { teamName } : {});
  const live = sendsFor(cloudCacheKey(team));
  restoreSends([...(copy?.outbox ?? []).filter((q) => !live.some((l) => l.localId === q.localId)), ...live]);
  lookedNow();
  const heard = untold;
  untold = null;
  if (heard && heard.client === client) {
    heard.client.retell(heard.heard);
  } else if (client.state === 'connected' && copy) {
    selfClosed = true;
    client.close();
    client.connect();
  } else if (client.state === 'idle' || client.state === 'closed' || client.state === 'unauthorized') {
    client.connect();
  } else if (client.snapshot) {
    useCloudLink.setState({ ready: true });
    applyEvent('hello', client.snapshot as Snapshot);
    // what it said when it connected, which was off screen: bots brought there since aren't in it, so it is asked again
    if (!IS_WEB && client.state === 'connected') {
      selfClosed = true;
      client.close();
      client.connect();
    }
  }
}

/* ---------- open only while the person is there (plan §5.8 item 4, `cloudHold.ts`) ---------- */

let closeTimer: ReturnType<typeof setTimeout> | null = null;
/** when the person last looked at the cloud (`lookedNow`) */
let lastLookAt = 0;

/** the web app's connection to the brain keeps no computer awake, so a hidden tab may hold it a while */
const freeHold = (): boolean => IS_WEB && !!made && 'wire' in made.info;

/** the window as the hold rules see it (tests and the mock have no focus: a document without `hasFocus` counts as in front) */
function holdState(): HoldState {
  return { visible: document.visibilityState !== 'hidden', focused: typeof document.hasFocus === 'function' ? document.hasFocus() : true, sinceLookMs: Date.now() - lastLookAt, ...(activeComputer() === 'cloud' ? {} : { onScreen: false }), ...(freeHold() ? { free: true as const } : {}) };
}

/** Looks again when the hold would run out as things stand: closes the socket then, or waits on. */
function scheduleCheck(): void {
  if (closeTimer) clearTimeout(closeTimer);
  closeTimer = setTimeout(() => {
    closeTimer = null;
    if (holdsCloud(holdState())) scheduleCheck();
    else closeCloud();
  }, Math.max(1000, holdLeftMs(holdState())));
}

/**
 * The user looked at the cloud (it came on screen, they clicked or typed while it was there, the window came to the
 * front or they left it): the hold counts from here (`holdsCloud`), so a window in front keeps the computer
 * connected and an app left behind lets it sleep after IDLE_CLOSE_MS.
 */
function lookedNow(): void {
  lastLookAt = Date.now();
  scheduleCheck();
}
const scheduleClose = lookedNow;

/** Opens the cloud's socket again after an idle close, when it is on screen. */
function reopenIfOnScreen(): void {
  if (activeComputer() === 'cloud' && made && (made.client.state === 'closed' || made.client.state === 'idle')) made.client.connect();
}

/** how long the cloud may take to answer once the network is said to be gone */
const NETWORK_CHECK_MS = 2500;
/**
 * The network went or came back. Gone: the cloud's socket would go on saying connected for minutes, and a message sent
 * meanwhile would look as if the bot had it, so it is asked for a sign of life and dropped without one. (Asked, not cut:
 * a network the engine doesn't count may still reach it.) Back: the next try is now.
 */
export function networkChanged(gone: boolean): void {
  useNetwork.setState({ gone });
  const c = made?.client;
  if (!c) return;
  if (!gone) { if (c.state === 'reconnecting') c.reconnectNow?.(); return; }
  if (c.state !== 'connected') return;
  c.call('system.ping', {}, { timeoutMs: NETWORK_CHECK_MS }).catch(() => { if (made?.client === c && c.state === 'connected') c.reconnectNow?.(); });
}

/**
 * Keeps the cloud's connection to what the user sees: a hidden window closes it at once (the web app's to the brain
 * IDLE_CLOSE_MS later, the brain told at once that the person left); coming back to the cloud
 * (visible again, in front again, a click, a key) opens it; in front it stays (until AWAY_MS untouched), behind
 * another app it closes IDLE_CLOSE_MS after the last look. Mount once (MainLayout).
 */
export function watchCloudVisibility(): () => void {
  let hiddenAt = 0;
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now();
      saveCopyNow();
      if (freeHold()) { sayPresence(); lookedNow(); return; }
      if (closeTimer) clearTimeout(closeTimer);
      closeTimer = null;
      closeCloud();
      return;
    }
    if (activeComputer() !== 'cloud') return;
    // asleep or frozen past the hold, its timer never ran: that socket is old
    if (freeHold() && hiddenAt && Date.now() - hiddenAt >= IDLE_CLOSE_MS) made?.client.close();
    else if (freeHold()) sayPresence(true);
    lookedNow();
    reopenIfOnScreen();
  };
  // the window going away (quit, the updater's restart, a reload): what changed in the last moments is written now, so
  // the next launch shows it (a save still waiting its quiet two seconds would be lost)
  const onLeave = () => saveCopyNow();
  // the window coming to the front is a look (and opens a closed socket); leaving it starts the IDLE_CLOSE_MS clock
  const onFocus = () => { sayPresence(); if (activeComputer() === 'cloud') { lookedNow(); reopenIfOnScreen(); } };
  const onBlur = () => { sayPresence(); if (activeComputer() === 'cloud') lookedNow(); };
  let lastPoke = 0;
  const onInput = () => {
    if (activeComputer() !== 'cloud') return;
    const now = Date.now();
    if (now - lastPoke < 10_000) return;
    lastPoke = now;
    lookedNow();
    reopenIfOnScreen();
  };
  const onOnline = () => networkChanged(false);
  const onOffline = () => networkChanged(true);
  if (navigator.onLine === false) onOffline();
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);
  window.addEventListener('pagehide', onLeave);
  window.addEventListener('focus', onFocus);
  window.addEventListener('blur', onBlur);
  window.addEventListener('pointerdown', onInput, true);
  window.addEventListener('keydown', onInput, true);
  return () => {
    document.removeEventListener('visibilitychange', onVisibility); window.removeEventListener('pagehide', onLeave);
    window.removeEventListener('online', onOnline); window.removeEventListener('offline', onOffline);
    window.removeEventListener('focus', onFocus);
    window.removeEventListener('blur', onBlur);
    window.removeEventListener('pointerdown', onInput, true);
    window.removeEventListener('keydown', onInput, true);
  };
}

/* ---------- Download my bots ---------- */

/** Waits for the cloud's client to say hello (it may be waking), opening it if it is closed. */
async function connected(client: GatewayLike, timeoutMs = CLOUD_READY_TIMEOUT_MS + 10_000): Promise<void> {
  if (client.state === 'connected') return;
  const team = made?.client === client ? made.info.team ?? null : undefined;
  if (client.state === 'idle' || client.state === 'closed') client.connect();
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { off(); reject(new Error(cloudWords('cloud.view.wakeTimeout', undefined, team))); }, timeoutMs);
    const off = client.onState((st, err) => {
      if (st === 'connected') { clearTimeout(timer); off(); resolve(); }
      else if (st === 'unauthorized' || st === 'incompatible') { clearTimeout(timer); off(); reject(new Error(err ?? cloudWords('cloud.view.refusedThis', machineParams(), team))); }
    });
  });
}

/** A watch connection's client (watchList.ts): only follows the computer's list; the dev mock's stand-in under VITE_APPUBOT_MOCK. */
export function watchClient(info: ClientInfo): GatewayLike {
  return factory ? factory(info) : makeClient(info, { watch: true });
}

/** The same for a cloud whose bots run in the cloud itself: its own connection, which asks nothing. */
export function watchBrainClient(team?: string): GatewayLike {
  if (MOCK && factory) return factory({ hostName: 'AppuBot Cloud', ...(team ? { team } : {}) } as ClientInfo);
  return brainWireClient(brainTransport(team), team ? { account: team } : {});
}

/** Asks the person's own cloud over a connection of its own, which never says they are at this computer: no free week begins by it. */
export async function askCloud<T>(ask: (g: GatewayLike) => Promise<T>): Promise<T> {
  const client = watchBrainClient();
  try { await connected(client); return await ask(client); } finally { client.close(); }
}

/** The computer whose own connection is open, on screen or not (its key): a watch connection to it would be a second one. */
export function heldComputer(): string | null {
  return made && made.client.state !== 'idle' && made.client.state !== 'closed' ? placeKey('cloud', made.info.team) : null;
}

/** The cloud client if made (for the agents' sign-in, which listens to its events). */
export function cloudClientIfAny(): GatewayLike | null { return cloudGateway(); }

/* ---------- the computer used last ---------- */

function rememberComputer(key: string): void {
  try { localStorage.setItem(LAST_COMPUTER_KEY, key); } catch { /* no storage */ }
}

/** The cloud computer to open at launch, if the one used last was one: `{}` the person's own, `{team}` a team's. */
export function lastCloudComputer(saved: string | null): { team?: string } | null {
  return savedCloudComputer(saved);
}

let reopened = false;
/** how long a launch waits behind the splash for its cloud computer: past it this computer shows, and the cloud one when it comes */
const LAUNCH_WAIT_MS = 4000;

/**
 * Runs `fn` once the window has settled on its computer: hydrated, not being put on a cloud computer at launch nor
 * switching, and a cloud computer's bots (or their saved copy) on screen. Moving onto a computer closes what was open
 * (Connect apps, Settings), so a link that arrives with a cold launch waits for it. At once when settled already.
 */
export function whenPlaced(fn: () => void): void {
  const placed = (): boolean => {
    const l = useCloudLink.getState();
    return getState().hydrated && !l.placing && !l.switching && (l.computer === 'local' || l.ready || l.cached);
  };
  if (placed()) { fn(); return; }
  const check = (): void => {
    if (!placed()) return;
    offLink();
    offStore();
    setTimeout(fn, 0);
  };
  const offLink = useCloudLink.subscribe(check);
  const offStore = useStore.subscribe(check);
}
/**
 * Once per launch: onto a cloud computer whenever the person has one that can work, whichever computer was on screen
 * when AppuBot was last used (chat-core `launchCloud`: the cloud computer used last, else their own before a
 * team's). A plan that ended, a sign-out or a team left: this computer stays on screen. The account is this Mac's
 * own copy of it, which the window reads at start anyway. A launch expected to end on a cloud computer keeps the
 * splash up until it has (`placing`), so this computer's bots never show for a moment first.
 */
export async function reopenLastComputer(): Promise<void> {
  if (reopened) return;
  reopened = true;
  const giveUp = setTimeout(() => useCloudLink.setState({ placing: false }), LAUNCH_WAIT_MS);
  try {
    await openLaunchComputer();
  } finally {
    clearTimeout(giveUp);
    useCloudLink.setState({ placing: false });
    try {
      if (activeComputer() === 'cloud') localStorage.setItem(LAUNCHED_ON_CLOUD_KEY, '1'); else localStorage.removeItem(LAUNCHED_ON_CLOUD_KEY);
    } catch { /* no storage */ }
  }
}

/** Resolves once the person's own cloud answers, or turns out not to be there, or after LAUNCH_WAIT_MS. */
function wireAnswered(): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => { clearTimeout(timer); off(); resolve(); };
    const timer = setTimeout(done, LAUNCH_WAIT_MS);
    const off = useCloud.subscribe((st) => { if (brainWireOn() || st.view?.brain !== true) done(); });
  });
}

async function openLaunchComputer(): Promise<void> {
  let saved: string | null = null;
  try { saved = localStorage.getItem(LAST_COMPUTER_KEY); } catch { /* no storage */ }
  if (activeComputer() !== 'local') return;
  let view = useCloud.getState().view ?? await loadCloud();
  if (!view?.signedIn) return;
  // their own cloud is still being asked whether it answers: this computer's bots never show for a moment first, nor
  // does the chat of its first one open and have it say hello
  if (!IS_WEB && saved === 'cloud' && view.brain === true && !brainWireOn()) { await wireAnswered(); view = useCloud.getState().view; }
  const target = launchCloud(view, saved, { web: IS_WEB, wire: brainWireOn() });
  if (!target) return;
  // nothing in the way: the person hasn't gone anywhere yet in the moments this took
  if (activeComputer() !== 'local' || getState().settingsSection || getState().modal) return;
  await switchComputer('cloud', target.team);
}

/** the connection bots are carried over (`whileCarrying`) */
let carrying: GatewayLike | null = null;
/**
 * Runs a move of this computer's bots to the person's cloud over a connection of its own: the window's starts over
 * whenever its cloud comes on screen, and closes once nobody looks at it, which would cut the move short.
 */
export async function whileCarrying<T>(run: () => Promise<T>): Promise<T> {
  if (carrying || MOCK || !wireOn()) return run();
  // the window's own too, so its list follows the bots as they arrive
  await cloudClientReady();
  const client = brainWireClient(brainTransport());
  carrying = client;
  try { return await run(); } finally { carrying = null; client.close(); }
}

/**
 * A connected client for a cloud computer (the person's own, or a team's) without putting it on screen: carrying a
 * bot over needs both computers at once. The computer wakes for it; the connection closes again after the idle
 * window like any look at the cloud.
 */
export async function cloudClientReady(team?: string): Promise<GatewayLike> {
  if (!team && carrying) { await connected(carrying); return carrying; }
  // another cloud computer is on screen: its client stays the window's, this one gets its own
  if (activeComputer() === 'cloud' && made && !madeFor(team)) return sideClient(team);
  const client = await ensureClient(team);
  lookedNow();
  await connected(client);
  return client;
}

/** a cloud computer a bot is carried to while another cloud computer is on screen: its own client, closed after SIDE_IDLE_MS unused */
let side: { team?: string; client: GatewayLike; timer: ReturnType<typeof setTimeout> | null } | null = null;
/** longer than a move's longest step (MoveBotDialog's LONG_MS) */
const SIDE_IDLE_MS = 15 * 60_000;

async function sideClient(team?: string): Promise<GatewayLike> {
  if (side?.team !== team) {
    const info = wireOn(team) ? null : await connectionFor(team);
    if (side?.team !== team) {
      closeSide();
      const client = !info ? brainWireClient(brainTransport(team)) : factory ? factory(info) : makeClient(info);
      if (info) infos.set(client, info);
      side = { ...(team ? { team } : {}), client, timer: null };
    }
  }
  const s = side!;
  if (s.timer) clearTimeout(s.timer);
  s.timer = setTimeout(() => { if (side === s) closeSide(); }, SIDE_IDLE_MS);
  await connected(s.client);
  return s.client;
}

function closeSide(): void {
  if (!side) return;
  if (side.timer) clearTimeout(side.timer);
  side.client.close();
  side = null;
}

/** One of the cloud computer's files, as bytes through its channel (the dev mock has no channel: a stand-in). */
export async function cloudFileBlob(client: GatewayLike, file: { id: string; name: string }): Promise<Blob> {
  if (isBrainWireClient(client)) {
    const r = await client.wireFetch(`/files/${encodeURIComponent(file.id)}?download=1`);
    if (client === cloudGateway() && (await saysDeleted(r))) filesDeleted([file.id]);
    if (!r.ok) throw new Error(t('cloud.files.downloadFailed', { status: r.status }));
    return r.blob();
  }
  const viaChannel = fetches.get(client) ?? made?.fetch;
  const info = infos.get(client) ?? (made && !('brain' in made.info) && !('wire' in made.info) ? made.info : undefined);
  if (!viaChannel || !info) return new Blob([`AppuBot bundle (preview): ${file.name}`], { type: 'application/zip' });
  const r = await viaChannel(`/files/${encodeURIComponent(file.id)}?download=1`, { headers: { authorization: `Bearer ${info.token}` } });
  if (!r.ok) throw new Error(t('cloud.files.downloadFailed', { status: r.status }));
  return r.blob();
}
