/**
 * The web build's own "computer" (appu.bot/app): what the desktop window gets from this Mac's gateway, done in the tab.
 * There are no bots here, so the window opens on the person's cloud computer and the switchers leave this one out,
 * reached as from the desktop app (features/cloud/cloudClient.ts: the end-to-end channel to its public port). What
 * the Mac's core does for the account (`cloudAccount.*`, main's services/cloudAccount.ts) is done here with the same
 * typed client against the backend on this host, signed in by the account pages' own session cookie (HttpOnly: never
 * read here). Anything that needs a Mac is refused as `unsupported`.
 *
 * Each browser pairs once with each cloud computer as a device of its own ("Chrome on Mac"); the device token and the
 * pinned key are kept in this origin's IndexedDB under the account, and forgotten at sign-out.
 */
import { BrainClient, CloudApi, CloudApiError, PlansApiError, PlansClient, cloudDirectUrl, directSession, relayFetch, relaySession, retryRelaySoon, sandboxDesktopLink, type CloudScope } from '@appubot/client';
import {
  ROOM_ID_RE, SettingsSchema, fromBase64Url, marketItemOf, newId, setChannelCipher, webCryptoChannelCipher,
  type CloudAccountView, type CloudComputer, type CloudConnection, type CloudDevice, type CloudOverview, type CloudServerConnection, type CloudSupportIdentity, type CloudTeamView, type CloudWorkspace, type CloudWorkspaceView,
  type EventName, type FileAttachment, type MethodName, type MethodParams, type MethodResult, type Settings, type Snapshot,
} from '@appubot/protocol';
import { cloudFilesDir, computerOfSlot, computerSlot, extraComputers, hasComputer, onBrain, ownServers, serverOfSlot, serverSlot, teamOfSlot, owesPayment } from '@appubot/chat-core';
import { GatewayError, cloudGateway, type CallOptions, type ConnectionState, type GatewayLike } from '../lib/gateway';
import { browserTitle, readBrowser } from './browserInfo';
import { kvGet, kvSet } from './webNative';
import { copyKey, dropCopies, forgetKept, hidePage, keepStart, lastSlot, readAhead, readKeptCopy } from './kept';
import { KeptFiles } from './keptFiles';
import { setWebKeep } from '../lib/webKeep';
import { PERSON_KEY, clearStorage, pagePerson, storageIsMine } from './ownStorage';
import { isBrainWireClient, setWebBrainTransport, webTransport, webWireAnswers } from '../features/brain/brainWire';
import { loadCredits } from '../features/brain/credits';
import { IDLE_CLOSE_MS } from '../features/cloud/cloudHold';
import { closeBrainEarly, forgetWindowCloud, openBrainEarly } from '../features/cloud/brainEarly';
import { loadWebBrainStatus, setWebBrainStatusSource } from '../features/brain/webBrainStatus';

/** where the app and the backend live: `/app` on this host (the dev server proxies it) */
export const WEB_BASE = (import.meta.env.BASE_URL || '/app/').replace(/\/+$/, '');
/** the header that marks the app's own requests (the backend takes the session cookie only with it) */
export const WEB_HEADER = 'x-appubot-web';
/** whose page this is, sent with each request: the backend refuses it once the browser is signed in as somebody else (`other_person`) */
export const PERSON_HEADER = 'x-appubot-person';

/**
 * How often the account is read while the tab shows, for what nothing announces (a plan or a sign-out on another
 * device; in this browser, the return to the tab reads it). Every CHECK_EVERY_MS while the account has a computer whose
 * push isn't connected.
 */
const READ_EVERY_MS = 10 * 60_000;
const CHECK_EVERY_MS = 2 * 60_000;
/** away from the tab for less than this, nobody bought a plan or signed out in another one */
const AWAY_READ_MS = 5_000;
/** a view younger than this answers `status()` as it is */
const VIEW_FRESH_MS = 20_000;
/** `status(true)` (a page watching progress) reads when the view is older than this */
const QUICK_FRESH_MS = 4_000;
/** a checkout opened in another tab: this long after it opened, and again after each return to this one, the account is read every PAYING_EVERY_MS until its plan shows */
const PAYING_MS = 3 * 60_000;
const PAYING_EVERY_MS = 5_000;
/** a checkout opened longer ago than this is waited for no more */
const PAYING_FOR_MS = 60 * 60_000;
/** the account gave no reason of its own: it couldn't be reached, or said something this page can't read */
const NO_ANSWER = new Set<string>(['network', 'bad_answer']);
const SETTINGS_KEY = 'appubot:web:settings';
const DEVICE_KEY = 'appubot:web:deviceId';
const SIGN_IN_AT_KEY = 'appubot:web:signInAt';
/** written at a sign-out: this browser's other tabs hear it (`storage`) and check their session */
const SIGNED_OUT_KEY = 'appubot:web:signedOutAt';
const PAIR_TIMEOUT_MS = 240_000;
/** a server never sleeps: it answers the pairing soon or not at all */
const SERVER_PAIR_TIMEOUT_MS = 30_000;
/** but one just confirmed hears so within a minute, and is tried again until then */
const SERVER_CONFIRMED_MS = 75_000;
const SERVER_AGAIN_MS = 2_000;
/** how long the brain's gateway's answer (whether it is on for this account) holds */
const WIRE_CHECK_MS = 10 * 60_000;
/** and once it answered (its own switch is all that turns it off again) */
const WIRE_ON_MS = 60 * 60_000;

interface Pairing { publicUrl: string; key: string; token: string; deviceId: string; hostName: string; role: 'owner' | 'full'; pairedAt: number; team?: string; computer?: string; /** a server's room on AppuBot Connect (it has no address), and its relay where the account named one */ room?: string; relay?: string }

/** what a payment changes: the person's plan, or the computers of their own beside it (one still being paid isn't theirs yet) */
const boughtOf = ({ account: a, computers }: CloudAccountView): string => {
  const plan = a?.subscription?.status === 'pending' ? [] : [a?.plan, a?.interval, a?.subscription?.status];
  return JSON.stringify([...plan, ...(computers ?? []).filter((c) => c.subscription?.status !== 'pending').map((c) => c.id)].filter(Boolean));
};

/** the sign-in page, coming back to the app (on the app or Marketplace item its address still asks for: `?app=<slug>`, `?bot=`, `?skill=`, web/openApp.ts) */
export function signInUrl(): string {
  const q = new URLSearchParams(location.search);
  const app = q.get('app');
  const item = marketItemOf(q);
  const next = app && /^[a-z0-9_]{1,64}$/.test(app) ? `/?app=${app}` : item ? `/?${item.kind}=${item.slug}` : '/';
  return `${WEB_BASE}/account/sign-in?next=${encodeURIComponent(next)}`;
}


let leaving = false;
/** Signed in as somebody else by now (in another tab): this page is the last person's, so it goes and theirs comes. */
function startOver(): void {
  if (leaving) return;
  leaving = true;
  storageIsMine();
  hidePage();
  location.reload();
}

function webFetch(): typeof fetch {
  const person = pagePerson();
  return async (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set(WEB_HEADER, '1');
    if (person) headers.set(PERSON_HEADER, person);
    headers.delete('authorization');
    const r = await fetch(input, { ...init, headers, credentials: 'same-origin' });
    if (r.status === 409 && person && r.headers.get(PERSON_HEADER) === 'other') startOver();
    return r;
  };
}

/** who the signed-in account is to the support chat, signed by the backend; null when it can't be read */
export async function supportIdentity(): Promise<CloudSupportIdentity | null> {
  return new CloudApi({ baseUrl: `${location.origin}${WEB_BASE}`, token: null, fetch: webFetch() }).supportIdentity().catch(() => null);
}

/**
 * The window's settings as a tab has them: what only the desktop app's own window does (the windows over other
 * apps, opening at login, OS notifications) is left out, so Settings shows no row for it (each row reads the Mac's
 * value and shows nothing without one).
 */
function windowOnly(s: Settings): Settings {
  const { floating: _floating, launchAtLogin: _login, ...rest } = s;
  const { desktop: _desktop, ...notifications } = s.notifications;
  return { ...rest, notifications } as Settings;
}

function emptySystem(): Snapshot['system'] {
  return {
    version: '', hostName: '', platform: 'linux', arch: 'x64', homeDir: '', dataDir: '', uptimeSec: 0,
    tailscale: { installed: false, running: false, ips: [] }, gateway: { port: 0, bind: 'loopback' },
  } as unknown as Snapshot['system'];
}

export class WebCore implements GatewayLike {
  state: ConnectionState = 'idle';
  snapshot: Snapshot | null = null;
  readonly serverFeatures: readonly string[] = [];
  private any = new Set<(event: EventName, payload: unknown, seq: number) => void>();
  private states = new Set<(s: ConnectionState, err?: string) => void>();
  private seq = 0;
  private settings: Settings;
  private api: CloudApi;
  /** the person's own AI plans for the cloud computers, with the page's own session */
  private plans: PlansClient;
  private view: CloudAccountView = { signedIn: false, paired: false };
  private reading: Promise<CloudAccountView> | null = null;
  private pairings: Record<string, Pairing> = {};
  private pairingsOf: string | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  /** a checkout opened from here, until what it buys shows */
  private paying: { was: string; until: number; end: number; timer: ReturnType<typeof setInterval> | null } | null = null;
  private push: WebSocket | null = null;
  /** when the tab was last hidden; the push stays open IDLE_CLOSE_MS after it, for a quick return */
  private hiddenAt = 0;
  private pushClose: ReturnType<typeof setTimeout> | null = null;
  private pushRetry: ReturnType<typeof setTimeout> | null = null;
  private signedOut = false;
  /** whether the brain's gateway answers for this account, and when that was asked */
  private wire: { on: boolean | undefined; at: number } = { on: undefined, at: 0 };
  /** the brain's socket opened beside the first read: whether the brain answered on it */
  private early: Promise<boolean> | null = null;
  /** the view is the one kept from the last visit: nothing has been read yet */
  private kept = false;
  private catalogRead = false;
  /** the pages and pictures of the person's chats kept here */
  private files: KeptFiles;

  constructor(private origin = location.origin) {
    const c = webCryptoChannelCipher();
    if (c) setChannelCipher(c);
    this.settings = this.loadSettings();
    this.api = new CloudApi({ baseUrl: `${origin}${WEB_BASE}`, token: null, fetch: webFetch(), onUnauthorized: () => this.toSignIn() });
    // the brain's gateway on this origin: its ticket and files with the page's own cookie (features/brain/brainWire.ts)
    setWebBrainTransport((account) => webTransport({ origin, base: WEB_BASE, header: WEB_HEADER, fetch: webFetch(), person: pagePerson(), deviceId: () => this.pairId(), describe: () => ({ name: this.device().name, browser: readBrowser() }), ...(account ? { account } : {}) }));
    // the brain's plan and usage for Settings › Usage, with the page's own session (no Mac follows the brain here)
    // (the cookie is the session: webFetch drops the bearer this placeholder makes)
    const brain = new BrainClient({ baseUrl: `${origin}${WEB_BASE}`, token: () => 'cookie', fetch: webFetch() });
    setWebBrainStatusSource(() => brain.status());
    this.files = new KeptFiles((dark) => `${origin}${WEB_BASE}/v1/brain/gw/pages/frame?theme=${dark ? 'dark' : 'light'}`);
    setWebKeep(this.files);
    this.plans = new PlansClient({ baseUrl: `${origin}${WEB_BASE}`, token: () => 'cookie', fetch: webFetch() });
  }

  /** Asks the brain's gateway whether it answers for this account, while the account's brain is on (then every WIRE_CHECK_MS, or WIRE_ON_MS once it does). */
  private async wireFor(brain: boolean): Promise<boolean | undefined> {
    if (!brain) { this.wire = { on: undefined, at: 0 }; return undefined; }
    // its socket is connected: it answers
    const cloud = cloudGateway();
    if (this.wire.on && cloud?.state === 'connected' && isBrainWireClient(cloud)) { this.wire.at = Date.now(); return true; }
    if (this.wire.at && Date.now() - this.wire.at < (this.wire.on ? WIRE_ON_MS : WIRE_CHECK_MS)) return this.wire.on;
    // the socket opened with the first read says it by itself; the brain is asked only when it didn't come up
    const early = this.early;
    this.early = null;
    const on = early && (await early) ? true : await webWireAnswers({ origin: this.origin, base: WEB_BASE, header: WEB_HEADER });
    // no answer: asked again with the next read a minute on, keeping what was known
    this.wire = on === undefined ? { on: this.wire.on, at: Date.now() - (this.wire.on ? WIRE_ON_MS : WIRE_CHECK_MS) + 60_000 } : { on, at: Date.now() };
    return this.wire.on;
  }

  /* ---------- GatewayLike ---------- */

  connect(): void {
    if (this.state === 'connected') return;
    this.setState('connecting');
    void (async () => {
      const kept = await readAhead().start;
      // what is on screen comes from what is kept (the view here, the bots and chats in cloudClient.ts), and everything is asked for behind it
      // a page that names nobody was made for no session: there is no cloud to connect to before the account says so
      const ownFirst = !!pagePerson() && !lastSlot() && (!kept || kept.view.brainWire === true);
      if (ownFirst) this.early = openBrainEarly();
      const read = this.refresh().catch(() => undefined);
      if (kept) await this.showKept(kept.account, kept.view); else await read;
      if (this.signedOut || leaving) return;
      this.snapshot = this.makeSnapshot();
      this.setState('connected');
      this.deliver('hello' as EventName, this.snapshot);
      this.follow();
    })();
  }

  close(): void {
    this.unfollow();
    this.setState('closed');
  }

  private async showKept(account: string, view: CloudAccountView): Promise<void> {
    await this.loadPairings(account);
    // read already, or refused, in the meantime
    if (this.view.account || this.signedOut) return;
    this.kept = true;
    // the gateway answered then: asked again a minute on, unless its socket is up by then
    if (view.brainWire) this.wire = { on: true, at: Date.now() - WIRE_ON_MS + 60_000 };
    this.publish(view);
  }

  onAny(fn: (event: EventName, payload: unknown, seq: number) => void): () => void { this.any.add(fn); return () => { this.any.delete(fn); }; }
  onState(fn: (s: ConnectionState, err?: string) => void): () => void { this.states.add(fn); return () => { this.states.delete(fn); }; }
  fileUrl(file: Pick<FileAttachment, 'url'> | string): string { const raw = typeof file === 'string' ? file : file.url; return /^(data:|blob:|https?:)/.test(raw) ? raw : ''; }

  async call<M extends MethodName>(method: M, params?: MethodParams<M>, _opts?: CallOptions): Promise<MethodResult<M>> {
    const fn = (this.handlers as Record<string, ((p: never) => unknown) | undefined>)[method];
    if (!fn) throw new GatewayError('unsupported', 'Open AppuBot on your computer for this.');
    return (await fn((params ?? {}) as never)) as MethodResult<M>;
  }

  /* ---------- the window's own settings ---------- */

  private loadSettings(): Settings {
    let saved: Partial<Settings> = {};
    try { saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as Partial<Settings>; } catch { /* none */ }
    const s = SettingsSchema.safeParse(saved);
    return windowOnly({ ...(s.success ? s.data : SettingsSchema.parse({})), onboarded: true });
  }

  private updateSettings(patch: Partial<Settings>): Settings {
    this.settings = windowOnly({ ...this.settings, ...patch, onboarded: true });
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings)); } catch { /* private mode */ }
    if (this.snapshot) this.snapshot = { ...this.snapshot, settings: this.settings };
    this.deliver('settings.updated' as EventName, this.settings);
    return this.settings;
  }

  private makeSnapshot(): Snapshot {
    return {
      bots: [], threads: [], providers: [], pendingPermissions: [], devices: [], routines: [], channels: [], skills: [], groups: [], characters: [],
      computer: { backend: 'none', available: false, permissions: { accessibility: false, screenRecording: false } } as unknown as Snapshot['computer'],
      settings: this.settings,
      system: { ...emptySystem(), hostName: browserTitle(readBrowser()) },
    };
  }

  /* ---------- the account ---------- */

  private device(): CloudDevice {
    return { name: browserTitle(readBrowser()).slice(0, 80), platform: 'web' };
  }

  private pairId(): string {
    let id: string | null = null;
    try { id = localStorage.getItem(DEVICE_KEY); } catch { /* none */ }
    if (!id || !/^[\w-]{6,80}$/.test(id)) {
      id = newId('dev');
      try { localStorage.setItem(DEVICE_KEY, id); } catch { /* private mode: one per load */ }
    }
    return id;
  }

  private toSignIn(): void {
    if (this.signedOut) return;
    this.signedOut = true;
    this.files.account = null;
    this.unfollow();
    closeBrainEarly();
    void forgetKept();
    storageIsMine();
    // once a minute at most: a session the backend keeps refusing right after a sign-in shows the error instead of a loop
    const last = Number(sessionStorage.getItem(SIGN_IN_AT_KEY) ?? 0);
    if (Date.now() - last < 60_000) { forgetWindowCloud(); this.setState('unauthorized', 'Signing in didn’t work. Reload the page to try again.'); return; }
    sessionStorage.setItem(SIGN_IN_AT_KEY, String(Date.now()));
    hidePage();
    location.assign(signInUrl());
  }

  private async loadPairings(accountId: string): Promise<void> {
    if (!this.signedOut) this.files.account = accountId;
    if (this.pairingsOf === accountId) return;
    this.pairings = (await kvGet<Record<string, Pairing>>(`pairings:${accountId}`).catch(() => undefined)) ?? {};
    this.pairingsOf = accountId;
  }

  private async savePairings(): Promise<void> {
    if (!this.pairingsOf) return;
    await kvSet(`pairings:${this.pairingsOf}`, this.pairings).catch(() => undefined);
  }

  private slotKey(team?: string): string { return team ?? ''; }

  /** the slot a computer of the person's own is kept and reached under: a server's, or one more cloud computer's */
  private slotOf(c: Pick<CloudWorkspace, 'id' | 'kind'>): string { return c.kind === 'server' ? serverSlot(c.id) : computerSlot(c.id); }
  private slotOfId(id: string): string { return ownServers(this.view).some((c) => c.id === id) ? serverSlot(id) : computerSlot(id); }

  /** The pairings with servers the account no longer lists go (one removed, here or on another device). */
  private async dropGoneServers(): Promise<void> {
    if (!this.view.servers || !this.view.computers) return;
    const gone = Object.keys(this.pairings).filter((k) => { const id = serverOfSlot(k); return id && !ownServers(this.view).some((c) => c.id === id); });
    if (!gone.length) return;
    for (const k of gone) delete this.pairings[k];
    await this.savePairings();
  }

  /** What is kept here of a shared plan's, a team's or another computer's cloud goes once the account no longer lists it. */
  private async dropGoneClouds(): Promise<void> {
    const { account, teams, computers } = this.view;
    if (!account || !teams) return;
    const slots = ['', ...teams.map((t) => t.team.id), ...(computers ?? []).map((c) => this.slotOf(c))];
    // computers the account said nothing of are left alone
    const unread = (slot: string): boolean => !computers && !teamOfSlot(slot);
    await dropCopies(account.id, (slot) => slots.includes(slot) || unread(slot));
    const dirs = new Set(slots.map((s) => cloudFilesDir(s)));
    await this.files.only((dir) => dirs.has(dir) || (!computers && !dir.startsWith('team-')));
  }

  private publish(next: Partial<CloudAccountView>): CloudAccountView {
    const merged = { ...this.view, ...next };
    const teams = merged.teams?.map((t) => ({ ...t, paired: !!this.pairings[t.team.id] }));
    const computers = merged.computers?.map((c) => ({ ...c, paired: !!this.pairings[this.slotOf(c)] }));
    this.view = { ...merged, ...(teams ? { teams } : {}), ...(computers ? { computers } : {}), signedIn: !!merged.account, paired: !!this.pairings[''] };
    this.deliver('cloudAccount.updated' as EventName, this.view);
    return this.view;
  }

  private takeTeams(o: CloudOverview): CloudTeamView[] {
    const ids = o.account.teams?.map((t) => t.id) ?? [];
    const got = new Map(o.teams.map((t) => [t.team.id, t]));
    const before = new Map((this.view.teams ?? []).map((t) => [t.team.id, t]));
    return ids.map((id) => {
      const t = got.get(id);
      return t ? { team: t.team, ...(t.computer ? { computer: t.computer } : {}), paired: !!this.pairings[id], ...(t.brain ? { brain: true } : {}) } : before.get(id) ?? null;
    }).filter((t): t is CloudTeamView => !!t);
  }

  private takeComputers(read: CloudWorkspace[] | undefined): CloudWorkspaceView[] | undefined {
    if (!read) return undefined;
    const before = new Map((this.view.computers ?? []).map((c) => [c.id, c]));
    return read.map((c) => ({ ...(c.computer ? {} : before.get(c.id)), ...c, paired: !!this.pairings[this.slotOf(c)] }));
  }

  refresh(): Promise<CloudAccountView> {
    if (this.reading) return this.reading;
    const p = (async () => {
      try {
        const catalog = this.readCatalog();
        const o = await this.api.overview();
        await this.loadPairings(o.account.id);
        const brain = o.brain === true;
        if (!brain) { closeBrainEarly(); this.early = null; }
        const wire = await this.wireFor(brain);
        const was = this.view.account && { id: this.view.account.id, bought: boughtOf(this.view) };
        // signed out meanwhile: nothing is put back
        if (this.signedOut || leaving) return this.view;
        const first = this.kept || !was;
        this.kept = false;
        const view = this.publish({
          account: o.account, computer: o.computer, teams: this.takeTeams(o), computers: this.takeComputers(o.computers), servers: o.servers, workspace: o.workspace,
          brain: brain ? true : undefined, brainWire: wire === true ? true : undefined, sponsored: o.sponsored, error: undefined, readAt: Date.now(),
        });
        void this.dropGoneServers();
        if (first) void forgetKept(o.account.id);
        void this.dropGoneClouds();
        void keepStart(o.account.id, view);
        void catalog.then((c) => { if (c && !this.signedOut) void keepStart(o.account.id, this.publish({ catalog: c })); });
        // another plan: what the brain allows and the credits are other ones too
        if (was?.id === o.account.id && was.bought !== boughtOf(view) && brain) { void loadWebBrainStatus(); void loadCredits(); }
        if (this.timer) this.openPush();
        if (this.paying && this.paying.was !== boughtOf(view)) this.stopPaying();
        return view;
      } catch (e) {
        if (e instanceof CloudApiError && e.status === 401) {
          // signed out from another device, or its time is up: nothing of theirs stays, unless this browser is somebody else's by now
          if (storageIsMine()) { clearStorage(); void kvSet('chatPicture', undefined).catch(() => undefined); }
          this.toSignIn();
          return this.view;
        }
        return this.publish({ error: e instanceof Error ? e.message : String(e) });
      }
    })().finally(() => { this.reading = null; });
    this.reading = p;
    return p;
  }

  /** The prices, once a visit, beside the account; null when they are here or don't come (asked for again with the next read). */
  private readCatalog(): Promise<CloudAccountView['catalog'] | null> {
    if (this.catalogRead) return Promise.resolve(null);
    this.catalogRead = true;
    return this.api.catalog().catch(() => { this.catalogRead = false; return null; });
  }

  private status(refresh?: boolean): Promise<CloudAccountView> | CloudAccountView {
    // the view kept from the last visit answers at once; the read behind it publishes its own
    if (this.kept && !refresh) { void this.refresh(); return this.view; }
    const age = Date.now() - (this.view.readAt ?? 0);
    if (age < (refresh ? QUICK_FRESH_MS : VIEW_FRESH_MS)) return this.view;
    return this.refresh();
  }

  private signedIn(): void {
    if (!this.view.account) throw new GatewayError('signed_out', 'Sign in first.');
  }

  private on(team?: string): CloudScope | undefined {
    const server = serverOfSlot(team);
    if (server) throw new GatewayError('unsupported', 'A server of your own has none of this here.');
    const computer = computerOfSlot(team);
    return computer ? { computer } : team;
  }

  /** The account's own cloud is its brain, reached as a gateway, with no computer of its own: its computer is the one on demand. */
  private brainOwn(): boolean { return this.view.brain === true && this.view.brainWire === true && !hasComputer(this.view); }
  /** Whether a cloud's computer is the one on demand: the person's own, or a shared plan's or team's. */
  private onDemand(team?: string): boolean { return team ? onBrain(this.view, team) : this.brainOwn(); }
  private needOnDemand(team?: string): void { if (!this.onDemand(team)) throw new GatewayError('unavailable', 'This account has no computer on demand.'); }

  private async act<T>(fn: () => Promise<T>, after = false): Promise<T> {
    this.signedIn();
    try {
      const r = await fn();
      if (after) void this.refresh();
      return r;
    } catch (e) {
      // a plan's refusal keeps its code: `plan_required` opens the plans (features/billing/Locked.tsx)
      if (e instanceof PlansApiError) throw new GatewayError(e.code === 'unauthorized' ? 'signed_out' : e.code, e.message);
      if (e instanceof CloudApiError) throw new GatewayError(e.code === 'unauthorized' ? 'signed_out' : e.code === 'not_ready' ? e.code : NO_ANSWER.has(e.code) ? 'cloud_unreachable' : 'cloud_error', e.message);
      throw e;
    }
  }

  /** Opens a checkout, then watches for what it buys: the payment reaches the account a little after the person is back. */
  private async buy<T>(open: () => Promise<T>): Promise<T> {
    const r = await this.act(open);
    this.stopPaying();
    this.paying = { was: boughtOf(this.view), until: 0, end: Date.now() + PAYING_FOR_MS, timer: null };
    this.watchPaying();
    return r;
  }

  private watchPaying(): void {
    const p = this.paying;
    if (!p) return;
    if (Date.now() > p.end) { this.stopPaying(); return; }
    p.until = Date.now() + PAYING_MS;
    p.timer ??= setInterval(() => { if (Date.now() < p.until) void this.refresh(); else this.restPaying(); }, PAYING_EVERY_MS);
  }

  private restPaying(): void { if (this.paying?.timer) { clearInterval(this.paying.timer); this.paying.timer = null; } }
  private stopPaying(): void { this.restPaying(); this.paying = null; }

  /**
   * Pair this browser with a cloud computer as its owner (a team's: as the backend decides by the person's role), as
   * the Mac does: the backend asks the computer for a code, then `POST /api/pair` goes over the channel to its port.
   */
  private async pair(team?: string): Promise<{ paired: true; deviceId: string; replaced?: NonNullable<MethodResult<'cloudAccount.pair'>['replaced']> }> {
    this.signedIn();
    const server = serverOfSlot(team);
    if (server) return this.pairServer(server);
    const deviceId = this.pairId();
    const extra = computerOfSlot(team);
    const ofTeam = teamOfSlot(team);
    let p;
    try { p = await this.api.pair(this.device(), ofTeam ? undefined : 'owner', this.on(team), deviceId); } catch (e) {
      throw new GatewayError('cloud_error', e instanceof Error ? e.message : String(e));
    }
    const key = fromBase64Url(p.key);
    if (!key) throw new GatewayError('cloud_error', 'The computer’s key didn’t come through. Try again.');
    const known = extra ? this.view.computers?.find((c) => c.id === extra)?.computer : ofTeam ? this.view.teams?.find((t) => t.team.id === ofTeam)?.computer : this.view.computer;
    const publicUrl = known?.computer?.publicUrl ?? `https://${p.hosts[0] ?? ''}`;
    const session = directSession({ url: cloudDirectUrl(publicUrl), macKey: key, idleMs: 1000, requestTimeoutMs: PAIR_TIMEOUT_MS });
    let res: { token: string; deviceId: string; hostName?: string; role?: string };
    try {
      const r = await relayFetch(session)(`${publicUrl}/api/pair`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: p.code, device: { id: deviceId, name: this.device().name, platform: 'web', appVersion: import.meta.env.VITE_APPUBOT_VERSION ?? '' } }),
      });
      const body = (await r.json().catch(() => ({}))) as { token?: string; deviceId?: string; hostName?: string; role?: string; error?: string };
      if (!r.ok || !body.token || !body.deviceId) throw new GatewayError(r.status === 409 ? 'device_limit' : 'pair_failed', body.error || 'The computer isn’t answering right now. Try again in a moment.');
      res = { token: body.token, deviceId: body.deviceId, ...(body.hostName ? { hostName: body.hostName } : {}), ...(body.role ? { role: body.role } : {}) };
    } catch (e) {
      if (e instanceof GatewayError) throw e;
      throw new GatewayError('cloud_unreachable', e instanceof Error ? e.message : String(e));
    } finally {
      session.close();
    }
    this.pairings[this.slotKey(team)] = { publicUrl, key: p.key, token: res.token, deviceId: res.deviceId, hostName: res.hostName || p.hostName, role: res.role === 'owner' ? 'owner' : 'full', pairedAt: Date.now(), ...(extra ? { computer: extra } : ofTeam ? { team: ofTeam } : {}) };
    await this.savePairings();
    this.publish({});
    return { paired: true, deviceId: res.deviceId, ...(p.replaced?.length ? { replaced: p.replaced } : {}) };
  }

  /**
   * Pair this browser with one of the person's servers, as the Mac does: a grant from the backend for this browser's
   * id, then `POST /api/pair` inside the end-to-end channel to the server's room on AppuBot Connect, its key pinned.
   * The server checks the grant itself; the backend and the relay never see the device token it answers with.
   */
  private confirmed: { id: string; until: number } | null = null;
  private async pairServer(id: string): Promise<{ paired: true; deviceId: string }> {
    const identity = this.pairId();
    const g = await this.act(() => this.api.serverGrant(id, this.device(), identity, 'owner'));
    const macKey = fromBase64Url(g.key);
    if (!macKey || macKey.length !== 32 || !ROOM_ID_RE.test(g.room)) throw new GatewayError('cloud_error', 'The server’s key didn’t come through. Try again.');
    let res: { token?: string; deviceId?: string; hostName?: string; role?: string; error?: string };
    for (;;) {
      const session = relaySession({ connectId: g.room, macKey, idleMs: 1000, requestTimeoutMs: SERVER_PAIR_TIMEOUT_MS, ...(g.relay ? { relayUrl: g.relay } : {}) });
      try {
        const r = await relayFetch(session)(`connect://${g.room}/api/pair`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ grant: g.grant, device: { id: identity, name: this.device().name, platform: 'web', appVersion: import.meta.env.VITE_APPUBOT_VERSION ?? '' } }),
        });
        res = (await r.json().catch(() => ({}))) as typeof res;
        if (!r.ok || !res.token || !res.deviceId) throw new GatewayError('pair_failed', res.error || 'The server isn’t answering right now. Try again in a moment.');
        break;
      } catch (e) {
        if (e instanceof GatewayError && e.code === 'pair_failed') throw e;
        // confirmed a moment ago: it gets onto the relay once it hears so
        if (this.confirmed?.id !== id || Date.now() > this.confirmed.until) throw e instanceof GatewayError ? e : new GatewayError('cloud_unreachable', e instanceof Error ? e.message : String(e));
      } finally {
        session.close();
      }
      await new Promise((r) => setTimeout(r, SERVER_AGAIN_MS));
      retryRelaySoon(g.room);
    }
    this.pairings[serverSlot(id)] = { publicUrl: '', room: g.room, ...(g.relay ? { relay: g.relay } : {}), key: g.key, token: res.token!, deviceId: res.deviceId!, hostName: res.hostName || g.hostName, role: res.role === 'owner' ? 'owner' : 'full', pairedAt: Date.now(), computer: id };
    await this.savePairings();
    this.publish({});
    return { paired: true, deviceId: res.deviceId! };
  }

  /** How the window reaches a server's channel (null until this browser is paired with it, and once it is off the account). */
  private serverConnection(id: string): CloudServerConnection | null {
    const c = ownServers(this.view).some((x) => x.id === id) ? this.pairings[serverSlot(id)] : undefined;
    if (!c?.room) return null;
    return { computer: id, room: c.room, ...(c.relay ? { relay: c.relay } : {}), key: c.key, token: c.token, deviceId: c.deviceId, hostName: c.hostName, role: c.role, pairedAt: c.pairedAt };
  }

  private connection(team?: string): CloudConnection | null {
    if (serverOfSlot(team)) return null;
    const c = this.pairings[this.slotKey(team)];
    if (!c) return null;
    return { publicUrl: c.publicUrl, key: c.key, token: c.token, deviceId: c.deviceId, hostName: c.hostName, role: c.role, pairedAt: c.pairedAt, ...(computerOfSlot(team) ? { computer: computerOfSlot(team)! } : team ? { team } : {}) };
  }

  private async forgetPairing(team?: string): Promise<void> {
    delete this.pairings[this.slotKey(team)];
    await this.savePairings();
    this.publish({});
  }

  private async signOut(): Promise<{ ok: true }> {
    await fetch(`${WEB_BASE}/account/sign-out`, { method: 'POST', credentials: 'same-origin', headers: { [WEB_HEADER]: '1' } }).catch(() => undefined);
    clearStorage();
    await Promise.all([forgetKept(), kvSet('chatPicture', undefined).catch(() => undefined)]);
    this.pairings = {};
    try { localStorage.setItem(SIGNED_OUT_KEY, String(Date.now())); } catch { /* private mode */ }
    this.toSignIn();
    return { ok: true };
  }

  private publishComputer(team: string | undefined, c: CloudComputer): void {
    if (!team) { this.publish({ computer: c, readAt: Date.now() }); return; }
    const extra = computerOfSlot(team);
    if (extra) { this.publish({ computers: (this.view.computers ?? []).map((x) => (x.id === extra ? { ...x, computer: c } : x)) }); return; }
    this.publish({ teams: (this.view.teams ?? []).map((t) => (t.team.id === team ? { ...t, computer: c } : t)) });
  }

  private cacheKey(team: string | undefined): string { return copyKey(this.pairingsOf ?? '', team); }

  private readonly handlers: { [M in MethodName]?: (p: MethodParams<M>) => MethodResult<M> | Promise<MethodResult<M>> } = {
    'settings.get': () => this.settings,
    'settings.update': (p) => this.updateSettings(p as Partial<Settings>),
    'cloudAccount.status': (p) => this.status(p.refresh),
    'cloudAccount.signIn': () => { location.assign(signInUrl()); return { url: `${this.origin}${signInUrl()}`, state: '' }; },
    'cloudAccount.signOut': () => this.signOut(),
    'cloudAccount.deleteAccount': async () => { await this.act(() => this.api.deleteAccount()); return this.signOut(); },
    'cloudAccount.setSponsored': async (p) => {
      const r = await this.act(() => this.api.setSponsored(p.on));
      // a read under way may have been answered before the change: what it says is put right
      await this.reading;
      this.publish({ sponsored: p.on ? 'on' : 'off' });
      return r;
    },
    'cloudAccount.checkout': (p) => this.buy(() => this.api.checkout(p)),
    'cloudAccount.addComputer': (p) => this.buy(() => this.api.addComputer(p)),
    'cloudAccount.renameComputer': (p) => this.act(() => this.api.renameComputer(p.computer, p.name), true),
    // a failed payment may be made good there: waited for as a checkout's is
    'cloudAccount.portal': (p) => (!p.computer && !p.team && owesPayment(this.view) ? this.buy(() => this.api.portal()) : this.act(() => this.api.portal(this.on(p.computer ? computerSlot(p.computer) : p.team)))),
    'cloudAccount.accountPage': (p) => ({ url: `${this.origin}${WEB_BASE}/account${p.team ? `/teams/${encodeURIComponent(p.team)}` : ''}` }),
    'cloudAccount.previewPlanChange': (p) => { const { team, computer, ...b } = p; return this.act(() => this.api.previewPlanChange(b, this.on(computer ? computerSlot(computer) : team))); },
    'cloudAccount.changePlan': (p) => { const { team, computer, ...b } = p; return this.act(() => this.api.changePlan(b, this.on(computer ? computerSlot(computer) : team)), true); },
    'cloudAccount.cancelPlanChange': (p) => this.act(() => this.api.cancelPlanChange(this.on(p.computer ? computerSlot(p.computer) : p.team)), true),
    'cloudAccount.keepPlan': (p) => this.act(() => this.api.keepPlan(this.on(p.computer ? computerSlot(p.computer) : p.team)), true),
    'cloudAccount.pair': (p) => this.pair(p.computer ? this.slotOfId(p.computer) : p.team),
    'cloudAccount.devices': (p) => this.act(() => this.api.pairedDevices(this.on(p.computer ? computerSlot(p.computer) : p.team))),
    'cloudAccount.removeDevice': async (p) => {
      const slot = p.computer ? computerSlot(p.computer) : p.team;
      const r = await this.act(() => this.api.removePairedDevice(p.id, this.on(slot)));
      if (this.pairings[this.slotKey(slot)]?.deviceId === p.id) await this.forgetPairing(slot);
      return r;
    },
    'cloudAccount.connection': (p) => this.connection(p.computer ? computerSlot(p.computer) : p.team),
    'cloudAccount.cacheGet': (p) => readKeptCopy(this.cacheKey(p.computer ? this.slotOfId(p.computer) : p.team)),
    'cloudAccount.cacheSet': async (p) => {
      if (this.signedOut || leaving) return { ok: true as const };
      const slot = p.computer ? this.slotOfId(p.computer) : p.team;
      await kvSet(this.cacheKey(slot), p.data ? { data: p.data, savedAt: Date.now() } : undefined).catch(() => undefined);
      await this.files.follow(cloudFilesDir(slot), p.data ?? '');
      return { ok: true as const };
    },
    'cloudAccount.pageGet': async () => null,
    'cloudAccount.desktopLink': (p) => (!p.computer && this.onDemand(p.team)
      ? this.act(() => sandboxDesktopLink({
        screen: () => this.api.sandboxScreen({}, p.team), start: () => this.api.sandboxStart({}, p.team), status: () => this.api.sandbox(p.team),
        notReady: (e) => e instanceof CloudApiError && e.code === 'not_ready',
        refused: (code, message) => new GatewayError(code === 'limit' ? 'limit' : 'unavailable', message),
      }))
      : this.act(() => this.api.desktopLink(this.on(p.computer ? computerSlot(p.computer) : p.team)))),
    // the computer on demand of an account whose cloud is its brain (protocol sandbox.ts)
    'cloudAccount.sandbox': (p) => this.act(() => { this.needOnDemand(p.team); return this.api.sandbox(p.team); }),
    'cloudAccount.sandboxComputers': (p) => this.act(() => { this.needOnDemand(p.team); return this.api.sandboxComputers(p.team); }),
    'cloudAccount.sandboxStart': ({ team, ...p }) => this.act(() => { this.needOnDemand(team); return this.api.sandboxStart(p, team); }),
    'cloudAccount.sandboxStop': ({ team, ...p }) => this.act(() => { this.needOnDemand(team); return this.api.sandboxStop(p, team); }),
    'cloudAccount.sandboxScreen': ({ team, ...p }) => this.act(() => { this.needOnDemand(team); return this.api.sandboxScreen(p, team); }),
    'brain.plans': () => this.act(() => this.plans.list()),
    'brain.planSignIn': (p) => this.act(() => this.plans.signIn(p.plan)),
    'brain.planSignInGet': (p) => this.act(() => this.plans.signInGet(p.id)),
    'brain.planSignInCode': (p) => this.act(() => this.plans.signInCode(p.id, p.code)),
    'brain.planSignInCancel': (p) => this.act(() => this.plans.signInCancel(p.id)),
    'brain.planDisconnect': (p) => this.act(() => this.plans.disconnect(p.plan)),
    'cloudAccount.credits': () => this.act(() => this.api.credits()),
    'cloudAccount.creditsHistory': (p) => this.act(() => this.api.creditsHistory(p.cursor)),
    'cloudAccount.start': async (p) => { const slot = p.computer ? computerSlot(p.computer) : p.team; const c = await this.act(() => this.api.start(this.on(slot))); this.publishComputer(slot, c); return c; },
    'cloudAccount.notices': (p) => this.act(() => this.api.notices(p.after, this.on(p.computer ? computerSlot(p.computer) : p.team))),
    // the account's own cloud is its brain (no computer of its own): the brain's log
    'cloudAccount.accessLog': (p) => this.act(() => (!p.computer && !p.team && this.view.brain === true && !hasComputer(this.view) ? this.api.brainAccessLog() : this.api.accessLog(this.on(p.computer ? computerSlot(p.computer) : p.team)))),
    'cloudAccount.exportStart': (p) => this.act(() => this.api.exportStart(this.on(p.computer ? computerSlot(p.computer) : p.team)), true),
    'cloudAccount.backups': (p) => this.act(() => this.api.backups(this.on(p.computer ? computerSlot(p.computer) : p.team))),
    'cloudAccount.repair': (p) => { const { team, computer, ...b } = p; return this.act(() => this.api.repair(b, this.on(computer ? computerSlot(computer) : team)), true); },
    'cloudAccount.team': (p) => this.act(() => this.api.team(p.team)),
    'cloudAccount.invite': (p) => this.act(() => this.api.invite(p.team, p.email, p.role), true),
    'cloudAccount.resendInvite': (p) => this.act(() => this.api.resendInvite(p.team, p.inviteId)),
    'cloudAccount.revokeInvite': (p) => this.act(() => this.api.revokeInvite(p.team, p.inviteId, p.dropSeat ? { dropSeat: true } : {}), true),
    'cloudAccount.setMemberRole': (p) => this.act(() => this.api.setMemberRole(p.team, p.memberId, p.role), true),
    'cloudAccount.removeMember': (p) => this.act(() => this.api.removeMember(p.team, p.memberId, p.dropSeat ? { dropSeat: true } : {}), true),
    'cloudAccount.renameTeam': (p) => this.act(() => this.api.renameTeam(p.team, p.name), true),
    'cloudAccount.setTeamLogins': (p) => this.act(() => this.api.setTeamLogins(p.team, p.logins), true),
    'cloudAccount.leaveTeam': async (p) => { const r = await this.act(() => this.api.leaveTeam(p.team), true); await this.forgetPairing(p.team); return r; },
    'cloudAccount.acceptInvite': (p) => this.act(() => this.api.acceptInvite({ inviteId: p.inviteId }), true),
    'cloudAccount.declineInvite': (p) => this.act(() => this.api.declineInvite(p.inviteId), true),
    // the person's own servers: claimed and removed at the backend, reached through AppuBot Connect
    'cloudAccount.serverClaim': () => this.act(() => this.api.serverClaim()),
    'cloudAccount.serverClaimStatus': (p) => this.act(() => this.api.serverClaimStatus(p.id)),
    'cloudAccount.serverClaimConfirm': async (p) => { const w = await this.act(() => this.api.serverClaimConfirm(p.id, p.name), true); this.confirmed = { id: w.id, until: Date.now() + SERVER_CONFIRMED_MS }; return w; },
    'cloudAccount.serverClaimCancel': (p) => this.act(() => this.api.serverClaimCancel(p.id)),
    'cloudAccount.serverRemove': async (p) => { const r = await this.act(() => this.api.serverRemove(p.computer), true); await this.forgetPairing(serverSlot(p.computer)); return r; },
    'cloudAccount.serverConnection': (p) => this.serverConnection(p.computer),
  };

  /* ---------- keeping the view fresh, only while the tab is in use ---------- */

  private readonly onVisibility = (): void => {
    if (document.visibilityState !== 'visible') {
      this.hiddenAt = Date.now();
      this.stopReading();
      this.pushClose ??= setTimeout(() => this.closePush(), IDLE_CLOSE_MS);
      return;
    }
    const away = Date.now() - this.hiddenAt;
    // asleep or frozen meanwhile, that timer never ran: the socket is old
    if (away >= IDLE_CLOSE_MS) this.closePush();
    this.startTimers();
    if (away >= AWAY_READ_MS) void this.refresh();
  };

  private readonly onStorage = (e: StorageEvent): void => { if (e.key === SIGNED_OUT_KEY || (e.key === PERSON_KEY && !storageIsMine())) void this.refresh(); };

  /** The push only speaks of computers waking and sleeping: an account whose clouds are all brains has none. */
  private hasPush(): boolean {
    const v = this.view;
    return !!v.account && !(v.brain === true && !v.computer?.computer && !extraComputers(v).length && (v.teams ?? []).every((t) => t.brain));
  }

  private follow(): void {
    document.addEventListener('visibilitychange', this.onVisibility);
    window.addEventListener('storage', this.onStorage);
    if (document.visibilityState === 'visible') this.startTimers(); else this.hiddenAt = Date.now();
  }

  private unfollow(): void {
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('storage', this.onStorage);
    this.stopReading();
    this.closePush();
  }

  private startTimers(): void {
    this.watchPaying();
    this.timer ??= setInterval(() => {
      const age = Date.now() - (this.view.error ? 0 : this.view.readAt ?? 0);
      if (age >= READ_EVERY_MS || (this.hasPush() && this.push?.readyState !== WebSocket.OPEN)) void this.refresh();
    }, CHECK_EVERY_MS);
    if (this.pushClose) { clearTimeout(this.pushClose); this.pushClose = null; }
    this.openPush();
  }

  private stopReading(): void {
    this.restPaying();
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
  }

  private closePush(): void {
    if (this.pushClose) { clearTimeout(this.pushClose); this.pushClose = null; }
    if (this.pushRetry) { clearTimeout(this.pushRetry); this.pushRetry = null; }
    const ws = this.push;
    this.push = null;
    ws?.close();
  }

  /** the account's push (`/v1/presence`): a nudge to read the account again when a computer wakes or sleeps; it never touches a computer */
  private openPush(tries = 0): void {
    if (this.push || this.pushRetry || this.signedOut || !this.hasPush() || document.visibilityState !== 'visible') return;
    const url = `${this.origin.replace(/^http/, 'ws')}${WEB_BASE}/v1/presence`;
    let ws: WebSocket;
    try { ws = new WebSocket(url); } catch { return; }
    this.push = ws;
    let ping: ReturnType<typeof setInterval> | null = null;
    ws.onopen = () => { ping = setInterval(() => { try { ws.send('ping'); } catch { /* closing */ } }, 50_000); };
    ws.onmessage = (e) => { if (e.data !== 'pong') void this.refresh(); };
    ws.onclose = () => {
      if (ping) clearInterval(ping);
      if (this.push !== ws) return;
      this.push = null;
      const wait = [5_000, 15_000, 60_000, 300_000][Math.min(tries, 3)]!;
      this.pushRetry = setTimeout(() => { this.pushRetry = null; this.openPush(tries + 1); }, wait);
    };
  }

  /* ---------- plumbing ---------- */

  private setState(s: ConnectionState, err?: string): void {
    this.state = s;
    for (const h of this.states) { try { h(s, err); } catch (e) { console.warn('[web] state handler', e); } }
  }

  private deliver(event: EventName, payload: unknown): void {
    const seq = ++this.seq;
    for (const h of this.any) { try { h(event, payload, seq); } catch (e) { console.warn('[web] handler', event, e); } }
  }
}

export function createWebCore(): GatewayLike { return new WebCore(); }
