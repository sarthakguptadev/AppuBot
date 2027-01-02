/**
 * The user's AppuBot account on their own computer (never on the cloud computer): the session (sealed with the
 * OS keychain where there is one, `<dataDir>/cloud-account.json` 0600), what the apps ask the backend for through this
 * core (`cloudAccount.*`, owner only: the account and the computer as last read, the catalog, checkout, portal and
 * account-page links, plan changes, pairing
 * this Mac to the cloud computer as its owner, desktop links, start, notices, the access log, export, delete), and the
 * cloud's notice counter every CLOUD_NOTICES_POLL_MS, raised as OS notifications ("Ada finished", "Ada needs you")
 * with no content while the window is hidden. Everything goes through `CloudApi` (packages/client), which checks the
 * backend's answers against protocol `cloud.ts`.
 *
 * Teams (Work plans): the account lists the teams this person is in; each team's shared
 * computer is one more target (`team` on every computer and billing method), paired as this person (an admin's
 * device is an owner there, a member's full), with its own connection and notice mark kept beside the personal one.
 *
 * More computers of the person's own: where the account lists them (`computers`, only where the backend sells
 * them), each is one more target by its id (`computer` on every computer and billing method; here a target is one
 * word, chat-core `computerSlot`: a team's id, or `c:<id>`), paired as the person's own with its connection and
 * notice mark kept under its id. Nothing asks the backend about one while the account lists none.
 *
 * The person's own servers (`computers` entries of kind `server`, only while servers are switched on): each is reached
 * through AppuBot Connect's relay, never a public address. This Mac pairs with one by a grant the backend signs
 * (`/v1/servers/:id/grant`): it opens the server's room, pins the key the grant's answer names and posts the grant to
 * `/api/pair` inside the channel; the token is kept under `servers[<id>]` (a slot of its own, `s:<id>`: chat-core
 * `serverSlot`). Claiming one (`serverClaim`…) and removing it go to the backend. Every call about a server is refused
 * unless the account read lists it.
 *
 * Nothing needs this service: a phone talks to the backend itself with the same client and pairs as the owner of a
 * cloud computer bought on the web. `APPUBOT_CLOUD_FAKE` (dev) puts an in-process fake
 * backend behind it (`cloudFake.ts`).
 */
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import {
  ACCOUNT_URL, LEGACY_ACCOUNT_URL, ROOM_ID_RE, type CloudServerClaim, type CloudServerClaimStatus, type CloudServerConnection,
  CLOUD_NOTICES_POLL_MS, CLOUD_SIGNED_IN_LINK, ConnectTicketResponseSchema, fromBase64Url, newId, toBase64Url, type ConnectTicketResponse,
  type CloudCreditSettings, type CloudPromo, type CloudSupportIdentity, type HeyAppuCloudToken, type CloudAccountView, type CloudBackupList, type CloudOverview, type CloudRepairRequest, type CloudRepairResponse, type CloudTeam, type CloudTeamLogins, type CloudTeamRole, type CloudTeamView, type CloudCheckoutRequest, type CloudComputer, type CloudConnection, type CloudDevice, type CloudNotice, type CloudPairedDevice, type CloudPairedDevices, type CloudPlanChangePreview, type CloudPlanChangeRequest, type CloudPlanChangeResponse, type CloudWorkspace, type CloudWorkspaceView, type PairResponse,
} from '@appubot/protocol';
import type { Credits, CreditsHistory, SandboxComputers, SandboxPick, SandboxScreen, SandboxStart, SandboxStatus } from '@appubot/protocol';
import { CloudApi, CloudApiError, cloudDirectUrl, directSession, relayFetch, relaySession, retryRelaySoon, sandboxDesktopLink, startPkce, type CloudScope, type RelayTransportCtor, type WebSocketLike } from '@appubot/client';
import { cloudNoticeTitle, computerOfSlot, hasComputer, computerSlot, extraComputers, firstComputerName, onBrain, ownServers, repairActive, serverOfSlot, serverSlot, teamOfSlot, computerDisplayName, owesPayment } from '@appubot/chat-core';
import type { CoreCtx } from '../context';
import { writeFileAtomic } from '../store';
import { installIdFor } from './installId';
import { CloudAddress } from './cloudAddress';
import { CloudFakeBackend } from './cloudFake';
import { CloudCache } from './cloudCache';
import { CloudPages, type KeptPage } from './cloudPages';
import { CloudPush } from './cloudPush';
import { CloudBrain } from './cloudBrain';
import { BrainLink } from './brainLink';
import { BrainWire, type BrainWireFetch, type BrainWireResponse, type BrainWireTicket } from './brainWire';
import { errMsg, notFound, RpcError } from '../util';
import { t } from '../i18n';

/** where the backend lives unless `CoreDeps.cloudBackendUrl` says otherwise */
export const CLOUD_BACKEND_URL = ACCOUNT_URL;
/** a sign-in started but not finished is forgotten after this long */
const SIGN_IN_TTL_MS = 15 * 60_000;
/**
 * How the view is kept fresh (every read is one backend request, `GET /v1/overview`, and Workers bill per request):
 * - `status()` (the window opening a page, coming to the front, reconnecting) answers from a view younger than
 *   VIEW_FRESH_MS, joins a read already running, and only otherwise reads;
 * - `status(true)` (a page watching something in progress, every few seconds) reads when the view is older than
 *   QUICK_FRESH_MS, so pages and triggers asking at once share one read;
 * - a change this core made (a plan change, a team change…) reads again at once (`refresh`);
 * - the timer reads every POLL_VISIBLE_MS while the window shows, every POLL_HIDDEN_MS while it is hidden and only
 *   when there is a computer whose notices to raise, never for an account with nothing to watch (`nothingToWatch`: no
 *   plan, team or invite), every POLL_BUSY_MS while something is in progress (setting up,
 *   waking, a repair, a checkout just made), and never while signed out (a refused session signs out);
 * - a failed read waits ERROR_BACKOFF_MS, doubling up to ERROR_BACKOFF_MAX_MS, before the next one.
 */
const VIEW_FRESH_MS = 60_000;
const QUICK_FRESH_MS = 3_000;
const POLL_VISIBLE_MS = CLOUD_NOTICES_POLL_MS;
const POLL_HIDDEN_MS = 5 * 60_000;
const POLL_BUSY_MS = 15_000;
const ERROR_BACKOFF_MS = 30_000;
const ERROR_BACKOFF_MAX_MS = 5 * 60_000;
/** after a checkout comes back, the plan and computer usually appear within this long: the timer reads quickly meanwhile */
const AFTER_CHECKOUT_MS = 3 * 60_000;
/** a checkout opened from here is waited for this long: until its plan or computer shows, a look at the window reads the account at once */
const CHECKOUT_OPEN_MS = 60 * 60_000;
/** the catalog is read with the view at most this often */
const CATALOG_EVERY_MS = 60 * 60_000;
/** how long pairing over the channel may take: a sleeping cloud computer is woken by the connection (up to 3 min) */
const PAIR_TIMEOUT_MS = 200_000;

/** this Mac paired to a cloud computer: its device token (sealed when `sealed`) and what the window needs */
type StoredCloud = Omit<CloudConnection, 'token'> & { token: string; sealed: boolean };
/** this Mac paired to one of the person's own servers: its room, the key pinned from the grant's answer, the device token (sealed when `sealed`) */
type StoredServer = Omit<CloudServerConnection, 'token'> & { token: string; sealed: boolean };
/** how long pairing with a server may take: it is never asleep, but the relay and its channel come first */
const SERVER_PAIR_TIMEOUT_MS = 60_000;
/** a server confirmed from here gets onto the relay a little after: opening it tries again this long, this often */
const SERVER_CONFIRMED_MS = 75_000;
const SERVER_AGAIN_MS = 2_000;

/** The session file: the token sealed (`secretBox`) or plain where there is no keychain, the pairing, the notice mark. */
interface StoredAccount {
  token: string; sealed: boolean; email?: string; signedInAt: number;
  /** this Mac paired to the person's own cloud computer */
  cloud?: StoredCloud;
  /** each team's shared computer this Mac is paired to, and its notice mark (by team id; absent in files from before teams) */
  teams?: Record<string, { cloud?: StoredCloud; noticeSeq?: number }>;
  /** each of the person's computers beyond their first this Mac is paired to, and its notice mark (by the computer's id; absent in files from before them) */
  computers?: Record<string, { cloud?: StoredCloud; noticeSeq?: number }>;
  /** each of the person's own servers this Mac is paired to, and its notice mark (by the server's id; absent in files from before them) */
  servers?: Record<string, { server?: StoredServer; noticeSeq?: number }>;
  /** the id this Mac pairs as (made once, so a re-pair replaces the same device) */
  deviceId?: string;
  /** the last cloud notice raised here */
  noticeSeq?: number;
}

const ws: RelayTransportCtor = WebSocket as unknown as RelayTransportCtor;

export class CloudAccountService {
  private account: StoredAccount | null = null;
  private signIn: { state: string; verifier: string; at: number } | null = null;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private polling = false;
  /** consecutive failed reads, and when the next may go */
  private failures = 0;
  private retryAt = 0;
  private lastTry = 0;
  /** a checkout came back: read quickly until then */
  private expectUntil = 0;
  /** a checkout opened from here, until when it is waited for, and what the account held as it opened */
  private buying: { until: number; held: string } | null = null;
  /** the server confirmed from here last, and until when it may still be on its way onto the relay */
  private confirmed: { id: string; until: number } | null = null;
  /** backend requests made by reads (tests and the dev log count them) */
  readonly counts = { reads: 0 };
  private api: CloudApi;
  /** which of the backend's addresses is in use, and every request to it (`cloudAddress.ts`) */
  readonly address: CloudAddress;
  private fake: CloudFakeBackend | null = null;
  private pairIdentity: string | null = null;
  private view: CloudAccountView;
  private lastSent = '';
  private reading: Promise<CloudAccountView> | null = null;
  private again: Promise<CloudAccountView> | null = null;
  private catalogAt = 0;
  private catalogReading: Promise<Partial<CloudAccountView>> | null = null;
  /** the window's saved copies of the cloud computers' chats (`cacheGet`/`cacheSet`), bound to this account */
  readonly cache: CloudCache;
  /** pages bots showed on those computers, kept beside their file copies (`pageGet`/`pageSet`) */
  readonly pages: CloudPages;
  /** the account's push (`cloudPush.ts`): a computer of theirs woke or slept, read now */
  readonly push: CloudPush;
  /** the account's cloud brain (`cloudBrain.ts`), followed only while the account's overview says it is on */
  readonly brain: CloudBrain;
  /** the account's brain as a gateway (`brainWire.ts`): asked only while the account's overview says the brain is on */
  readonly wire: BrainWire;
  /** this core's own connection to the brain's gateway (`brainLink.ts`): the menu bar's and Hey Appu's cloud bots */
  readonly link: BrainLink;
  /** the same to each shared plan's or team's brain, by its id: their notices while the window is hidden */
  private shared = new Map<string, BrainLink>();

  constructor(private ctx: CoreCtx) {
    this.account = this.read();
    // an install from before the id had a file of its own: written now, so it survives the next sign-out
    if (this.account?.deviceId && !ctx.deps.cloud) this.pairId();
    const deps = ctx.deps;
    if (deps.cloudFake && !deps.cloud) {
      this.fake = new CloudFakeBackend({
        state: deps.cloudFake.state, file: deps.cloudFake.file ?? join(ctx.paths.dataDir, 'cloud-fake.json'),
        pairing: async () => {
          const info = await ctx.s.devices.startPairing(300, { role: 'full' });
          return { code: info.code, key: info.connectKey ?? ctx.s.connect.key(), hosts: ['127.0.0.1'], port: ctx.gateway.port, hostName: `${deps.hostName} (cloud stand-in)`, publicUrl: `http://127.0.0.1:${ctx.gateway.port}`, expiresAt: info.expiresAt };
        },
        publicUrl: () => `http://127.0.0.1:${ctx.gateway.port}`,
        onChange: () => { void this.refresh().catch(() => undefined); },
        log: (m) => ctx.log.info(m),
      });
      ctx.log.info(`cloud: FAKE backend (state ${this.fake.state}); change it in ${deps.cloudFake.file ?? join(ctx.paths.dataDir, 'cloud-fake.json')}`);
    }
    const address = new CloudAddress({
      first: this.backendUrl, second: this.fake || deps.cloud || deps.cloudBackendUrl ? null : LEGACY_ACCOUNT_URL, file: join(ctx.paths.dataDir, 'cloud-address.json'),
      fetch: this.fake?.fetch ?? deps.cloudFetch ?? deps.fetch, log: ctx.log,
      // a socket still trying the other address starts again at this one
      onMoved: () => { if (this.push.running) { this.push.stop(); this.push.start(); } },
      onBlocked: (blocked) => {
        const said = t('cloud.networkBlocks');
        this.publish(blocked ? { networkBlocks: true, error: said } : { networkBlocks: undefined, ...(this.view.error === said ? { error: undefined } : {}) });
      },
    });
    this.address = address;
    this.api = new CloudApi({
      baseUrl: this.backendUrl, token: this.token(), fetch: address.fetch,
      onUnauthorized: () => this.sessionRefused(),
    });
    this.view = { signedIn: !!this.account, paired: !!this.account?.cloud };
    // the last run's view, so the window's Account and Billing pages show at once while the first read runs
    const last = this.readLastView();
    if (last) { this.view = { ...last, signedIn: true, paired: !!this.account?.cloud }; this.restored = true; }
    const owner = () => (this.account ? { ...(this.account.email ? { email: this.account.email } : {}), ...(this.view.account?.id ? { id: this.view.account.id } : {}) } : null);
    this.cache = new CloudCache(ctx, owner);
    this.push = new CloudPush({
      get baseUrl() { return address.now; }, token: () => this.token(), onNudge: () => { void this.refresh().catch(() => undefined); }, onBrain: (p) => this.brain.pushed(p), log: ctx.log,
    });
    this.brain = new CloudBrain({
      baseUrl: this.backendUrl, token: () => this.token(), owner, dataDir: ctx.paths.dataDir,
      emit: (event, payload) => ctx.bus.emit(event, payload),
      notify: (o) => ctx.s.notifications.notify(o),
      hidden: () => ctx.deps.windowHidden?.() ?? !ctx.deps.isAppFocused?.(),
      ...(deps.downloadsDir ? { downloadsDir: deps.downloadsDir } : {}),
      ...(deps.secretBox ? { secretBox: deps.secretBox } : {}),
      fetch: address.fetch,
      openSocket: (url) => new WebSocket(address.at(url), { handshakeTimeout: 15_000 }) as unknown as WebSocketLike,
      log: ctx.log,
    });
    this.wire = new BrainWire({
      get baseUrl() { return address.now; }, token: () => this.token(), log: ctx.log, fetch: address.fetch,
    });
    this.link = this.makeLink();
    this.pages = new CloudPages({
      dataDir: ctx.paths.dataDir, owner, secretBox: deps.secretBox,
      viewKey: (id) => ctx.s.files.pageViewKey(id),
      capMb: () => ctx.s.settings.get().storage.cloudCopyMb,
      warn: (m, d) => ctx.log.warn(m, d),
    });
  }

  /** A connection to the person's own brain, or with `team` to a shared plan's or team's. */
  private makeLink(team?: string): BrainLink {
    const { deps } = this.ctx;
    return new BrainLink({
      wire: this.wire, ...(team ? { account: team } : {}), deviceId: () => this.pairId(), hostName: deps.hostName, version: deps.version, log: this.ctx.log,
      // the brain's notices: the window says the cloud's on screen itself, and marks this one by them while it isn't;
      // hidden, they are the OS's, and a click opens that cloud
      onNotice: (n) => {
        const computer = team ? `cloud:${team}` : 'cloud';
        this.ctx.bus.emit('cloudAccount.notice', { computer, id: n.id, title: n.title, body: n.body, level: n.level, ...(n.kind ? { kind: n.kind } : {}), ...(n.threadId ? { threadId: n.threadId } : {}), ...(n.groupId ? { groupId: n.groupId } : {}) });
        if (!(deps.windowHidden?.() ?? !deps.isAppFocused?.())) return;
        this.ctx.s.notifications.notify({ title: n.title, body: n.body, level: n.level, computer, ...(n.threadId ? { threadId: n.threadId } : {}), ...(n.kind ? { kind: n.kind } : {}), about: n.about ?? n.kind });
      },
    });
  }

  /** One connection to each shared plan's or team's brain the person is on, for its notices. */
  private followShared(): void {
    const ids = new Set(this.view.signedIn ? (this.view.teams ?? []).filter((t) => t.brain).map((t) => t.team.id) : []);
    for (const [id, link] of this.shared) if (!ids.has(id)) { link.shutdown(); this.shared.delete(id); }
    for (const id of ids) {
      let link = this.shared.get(id);
      if (!link) { link = this.makeLink(id); this.shared.set(id, link); }
      link.follow(true);
    }
  }

  private get idFile(): string { return join(this.ctx.paths.dataDir, 'cloud-device.json'); }

  /**
   * The id this computer pairs as, made once per install and kept apart from the session: a cloud computer keeps a few
   * devices only (`PAIRED_DEVICES_MAX`) and gives a device pairing again its old place by this id, so it has to outlive
   * a sign-out and a session that ended. Kept with the session alone (as it was), every new sign-in was a new device
   * to the cloud computer, took another place there, and the third locked this computer out of it.
   */
  private pairId(): string {
    if (this.pairIdentity) return this.pairIdentity;
    let id = this.account?.deviceId;
    if (!id) {
      try {
        const raw = JSON.parse(readFileSync(this.idFile, 'utf8')) as { id?: unknown };
        if (typeof raw.id === 'string' && /^[\w-]{6,80}$/.test(raw.id)) id = raw.id;
      } catch { /* none yet */ }
    }
    id ??= newId('dev');
    try { writeFileAtomic(this.idFile, JSON.stringify({ id }), 0o600); } catch (e) { this.ctx.log.warn('saving this computer’s pairing id failed', errMsg(e)); }
    this.pairIdentity = id;
    return id;
  }

  /** what is kept for a target that isn't the person's first computer: a team's by its id, one more computer of theirs by its id */
  private keptOf(team: string): { cloud?: StoredCloud; noticeSeq?: number } | undefined {
    const server = serverOfSlot(team);
    if (server) return this.account?.servers?.[server];
    const computer = computerOfSlot(team);
    return computer ? this.account?.computers?.[computer] : this.account?.teams?.[team];
  }

  private keep(team: string, change: (was: { cloud?: StoredCloud; noticeSeq?: number }) => { cloud?: StoredCloud; noticeSeq?: number }): void {
    if (!this.account) return;
    const server = serverOfSlot(team);
    if (server) {
      const all = { ...(this.account.servers ?? {}) };
      const { server: kept, ...rest } = all[server] ?? {};
      all[server] = { ...change(rest), ...(kept ? { server: kept } : {}) };
      this.save({ ...this.account, servers: all });
      return;
    }
    const computer = computerOfSlot(team);
    const all = { ...((computer ? this.account.computers : this.account.teams) ?? {}) };
    all[computer ?? team] = change({ ...(all[computer ?? team] ?? {}) });
    this.save({ ...this.account, ...(computer ? { computers: all } : { teams: all }) });
  }

  /** the stored pairing of a target: the person's own computer, a team's, or one more of the person's own (a server's: `serverPairing`) */
  private cloudOf(team?: string): StoredCloud | undefined {
    if (serverOfSlot(team)) return undefined;
    return team ? this.keptOf(team)?.cloud : this.account?.cloud;
  }

  /** this Mac's pairing with one of the person's servers */
  private serverPairing(id: string): StoredServer | undefined {
    return this.account?.servers?.[id]?.server;
  }

  /** remember (or forget, `undefined`) this Mac's pairing with a server */
  private setServerPairing(id: string, server: StoredServer | undefined): void {
    if (!this.account) return;
    const all = { ...(this.account.servers ?? {}) };
    const { server: _was, ...rest } = all[id] ?? {};
    all[id] = server ? { ...rest, server } : rest;
    this.save({ ...this.account, servers: all });
  }

  /** whether an id is one of the person's servers: listed as one by the account read, or paired with here */
  isServer(id: string): boolean {
    return !!this.account?.servers?.[id] || (this.view.computers ?? []).some((c) => c.id === id && c.kind === 'server');
  }

  /** the one word a call about a computer by its id travels in: a server's slot, else one more computer's of the person's own */
  slotOf(id: string): string {
    return this.isServer(id) ? serverSlot(id) : computerSlot(id);
  }

  /** a server the account read lists (else refused: nothing about a server is asked while servers are off, or after it went) */
  private listedServer(id: string): CloudWorkspace {
    const s = ownServers(this.view).find((c) => c.id === id);
    if (!s) throw notFound('computer', id);
    return s;
  }

  /** remember (or forget, `undefined`) a target's pairing */
  private setCloud(team: string | undefined, cloud: StoredCloud | undefined): void {
    if (!this.account) return;
    if (!team) { this.save({ ...this.account, cloud }); return; }
    this.keep(team, (was) => {
      if (cloud) return { ...was, cloud };
      const { cloud: _gone, ...rest } = was;
      return rest;
    });
  }

  /**
   * How a target is named to the backend: a team by its id, one more computer of the person's own as `{ computer }`
   * (`/v1/computers/:id/...`). Such a computer is only ever asked about while the account lists it, so nothing
   * reaches those routes where the backend sells none.
   */
  private on(team?: string, server = false): CloudScope | undefined {
    const id = serverOfSlot(team);
    // a server answers only what it has (its notices, its access log); anything else about one is refused here
    if (id) { if (!server) throw notFound('computer', id); this.listedServer(id); return { computer: id }; }
    const computer = computerOfSlot(team);
    if (!computer) return team;
    if (!this.view.computers?.some((c) => c.id === computer && c.kind !== 'server')) throw notFound('computer', computer);
    return { computer };
  }

  /* -------------------------------------------------------------- files */

  private get file(): string { return join(this.ctx.paths.dataDir, 'cloud-account.json'); }
  /** the last view read, sealed, so a launch shows it before its first read (never the session or any token) */
  private get viewFile(): string { return join(this.ctx.paths.dataDir, 'cloud-view.json'); }
  /** `view` is the last run's copy, not read yet this run */
  private restored = false;
  private savedView = '';

  private readLastView(): CloudAccountView | null {
    if (!this.account) return null;
    try {
      if (!existsSync(this.viewFile)) return null;
      const f = JSON.parse(readFileSync(this.viewFile, 'utf8')) as { v: number; email?: string; sealed: boolean; data: string };
      const json = f.v === 1 && typeof f.data === 'string' ? this.open(f.data, !!f.sealed) : null;
      const view = json ? (JSON.parse(json) as CloudAccountView) : null;
      // another account's (a sign-in since), or unreadable: dropped
      const email = this.account.email?.toLowerCase();
      if (!view?.account || (email && f.email && f.email.toLowerCase() !== email)) { rmSync(this.viewFile, { force: true }); return null; }
      const { signingIn: _s, error: _e, ...rest } = view;
      return rest;
    } catch {
      try { rmSync(this.viewFile, { force: true }); } catch { /* fine */ }
      return null;
    }
  }

  private saveLastView(): void {
    const v = this.view;
    if (!this.account || !v.account || !v.readAt || v.error) return;
    const { signingIn: _s, error: _e, ...rest } = v;
    const json = JSON.stringify(rest);
    if (json === this.savedView) return;
    this.savedView = json;
    const sealed = this.seal(json);
    try {
      writeFileAtomic(this.viewFile, JSON.stringify({ v: 1, ...(this.account.email ? { email: this.account.email } : {}), sealed: sealed.sealed, data: sealed.value }), 0o600);
    } catch (e) { this.ctx.log.warn('cloud: keeping the account view failed', errMsg(e)); }
  }

  private read(): StoredAccount | null {
    try {
      if (!existsSync(this.file)) return null;
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as StoredAccount;
      if (typeof raw.token !== 'string' || !raw.token) return null;
      return raw;
    } catch (e) {
      this.ctx.log.warn('reading the cloud account failed', errMsg(e));
      return null;
    }
  }

  private save(a: StoredAccount | null): void {
    const was = !!this.account;
    this.account = a;
    if (was !== !!a) {
      // pairing and AppuBot Connect follow the sign-in (ConnectService.wanted)
      queueMicrotask(() => { this.ctx.s.connect?.accountChanged(!!a); this.ctx.s.promo?.accountChanged(); });
    }
    try {
      if (!a) { if (existsSync(this.file)) rmSync(this.file); return; }
      writeFileAtomic(this.file, JSON.stringify(a), 0o600);
    } catch (e) { this.ctx.log.warn('saving the cloud account failed', errMsg(e)); }
  }

  private seal(plain: string): { value: string; sealed: boolean } {
    const box = this.ctx.deps.secretBox;
    if (!box) return { value: plain, sealed: false };
    try { return { value: box.encrypt(plain), sealed: true }; } catch (e) { this.ctx.log.warn('sealing a cloud token failed; kept as is', errMsg(e)); return { value: plain, sealed: false }; }
  }

  private open(value: string, sealed: boolean): string | null {
    if (!sealed) return value;
    try { return this.ctx.deps.secretBox?.decrypt(value) ?? null; } catch (e) { this.ctx.log.warn('opening a cloud token failed', errMsg(e)); return null; }
  }

  /** The session token in the clear, for a request; null when signed out (or the keychain can't open it). */
  private token(): string | null {
    const a = this.account;
    return a ? this.open(a.token, a.sealed) : null;
  }

  get backendUrl(): string { return (this.fake ? 'https://cloud.fake' : this.ctx.deps.cloudBackendUrl ?? CLOUD_BACKEND_URL).replace(/\/+$/, ''); }

  /** what this computer is called on the backend and on the cloud computer */
  private device(): CloudDevice {
    const platform = process.platform === 'darwin' ? 'macos' : process.platform === 'win32' ? 'windows' : 'linux';
    return { name: this.ctx.deps.hostName.slice(0, 80) || 'My computer', platform };
  }

  /**
   * A relay pass for this computer's AppuBot Connect key (protocol connectTicket.ts): what lets it use the hosted relay.
   * The Mac asks with its session; a cloud computer with its backend token. Null signed out, or when none can be had.
   */
  async connectTicket(edPublic: Uint8Array): Promise<ConnectTicketResponse | null> {
    const publicKey = toBase64Url(edPublic);
    const cloud = this.ctx.deps.cloud;
    try {
      if (cloud) {
        const f = this.ctx.deps.fetch ?? fetch;
        const res = await f(`${cloud.backendUrl.replace(/\/+$/, '')}/v1/connect/ticket`, {
          method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${cloud.backendToken}` },
          body: JSON.stringify({ publicKey }), signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) { this.ctx.log.warn(`connect: no relay pass (the backend answered ${res.status})`); return null; }
        const p = ConnectTicketResponseSchema.safeParse(await res.json());
        return p.success ? p.data : null;
      }
      if (!this.account) return null;
      return await this.api.connectTicket(publicKey);
    } catch (e) {
      this.ctx.log.warn('connect: no relay pass', errMsg(e));
      return null;
    }
  }

  /** Signed in to AppuBot here (an AppuBot Cloud computer is the account's own: always). Pairing and AppuBot Connect need it. */
  isSignedIn(): boolean { return !!this.ctx.deps.cloud || !!this.account; }

  /* ---------------------------------------------------- the free Claude day */

  /** whether a free Claude day is on (public: asked signed out too; `PromoService`) */
  promo(): Promise<CloudPromo> { return this.api.promo(); }
  /** this account's place in it: the pass-through's address and the day's token */
  startPromo(): Promise<CloudCreditSettings> {
    if (!this.account) throw new RpcError('sign_in_required', t('main.cloudAccount.signInFirst'));
    return this.api.startPromo();
  }

  /* ------------------------------------------------- Hey Appu's fast lane */

  /**
   * A token for Hey Appu's fast lane on AppuBot AI, the plan's credit (`heyAppu/cloudLane.ts` keeps it in memory until it
   * expires). Null signed out, and on an AppuBot Cloud computer, where Hey Appu doesn't run.
   */
  heyAppuToken(): Promise<HeyAppuCloudToken> | null {
    if (this.ctx.deps.cloud || !this.account) return null;
    return this.api.heyAppuToken();
  }

  /* -------------------------------------------------------- support chat */

  /** The account's identifier for the support chat and the backend's signature of it (Chatwoot's identity check); null signed out. */
  supportIdentity(): Promise<CloudSupportIdentity> | null {
    if (!this.account) return null;
    return this.api.supportIdentity();
  }

  /* --------------------------------------------------------------- view */

  private notCloud(): void {
    if (this.ctx.deps.cloud) throw new RpcError('unsupported', t('main.cloudAccount.manageElsewhere'));
  }

  private publish(next: Partial<CloudAccountView>): CloudAccountView {
    const merged = { ...this.view, ...next };
    const teams = merged.teams?.map((t) => ({ ...t, paired: !!this.cloudOf(t.team.id) }));
    const computers = merged.computers?.map((c) => ({ ...c, paired: c.kind === 'server' ? !!this.serverPairing(c.id) : !!this.cloudOf(computerSlot(c.id)) }));
    this.view = { ...merged, ...(teams ? { teams } : {}), ...(computers ? { computers } : {}), signedIn: !!this.account, paired: !!this.account?.cloud, ...(this.signingIn() ? { signingIn: true } : { signingIn: undefined }) };
    const json = JSON.stringify(this.view);
    if (json !== this.lastSent) { this.lastSent = json; this.ctx.bus.emit('cloudAccount.updated', this.view); }
    // a fresh read (or a sign-out) may say a computer isn't the person's any more: its saved chats go with it
    if ('readAt' in next || !this.view.signedIn) this.cache.prune(this.view);
    if (next.readAt) this.restored = false;
    // the next launch opens on the cloud at once where its gateway is known to answer
    if (next.readAt || (next.brainWire && !this.restored)) this.saveLastView();
    this.pushFits();
    // the brain is followed only on this Mac's own account, never on a cloud computer
    if (!this.ctx.deps.cloud) {
      if ('readAt' in next || next.catalog) {
        const { account, computers, teams } = this.view;
        this.ctx.s.reach?.accountRead({ ...(next.catalog ? { ruled: next.catalog.reachPlan === true } : {}), plan: JSON.stringify([account?.plan, account?.status, computers?.map((c) => [c.id, c.status]), teams?.map((x) => x.team.id)]) });
      }
      const on = this.view.signedIn && this.view.brain === true;
      this.brain.follow(on, on && this.view.brainWire === true, this.view.signedIn && !!this.view.teams?.some((t) => t.brain));
      if ('readAt' in next) this.brain.planIs(JSON.stringify([this.view.account?.plan, this.view.account?.subscription?.status]));
      this.link.follow(on && this.view.brainWire === true);
      // a plan chosen, a sign-in again: a refused ticket may be given now
      this.followShared();
      if ('readAt' in next) for (const link of [this.link, ...this.shared.values()]) link.retry();
      this.checkWire(on);
    }
    return this.view;
  }

  /**
   * The person's bots live in the cloud itself: their own, or a shared plan's or team's. By the account as last read,
   * also before its gateway has answered: a launch's first second asks this already.
   */
  botsInCloud(): boolean {
    if (this.ctx.deps.cloud || !this.view.signedIn) return false;
    return this.view.brain === true || !!this.view.teams?.some((x) => x.brain);
  }

  /** The account's own cloud is its brain, reached as a gateway, with no computer of its own: its computer is the one on demand. */
  private brainOwn(): boolean {
    return !this.ctx.deps.cloud && this.view.signedIn && this.view.brain === true && this.view.brainWire === true && !hasComputer(this.view);
  }

  /** Whether a cloud's computer is the one on demand: the person's own, or a shared plan's or team's. */
  private onDemand(team?: string): boolean {
    return team ? !this.ctx.deps.cloud && onBrain(this.view, team) : this.brainOwn();
  }

  private needOnDemand(team?: string): void {
    this.signedIn();
    if (!this.onDemand(team)) throw new RpcError('unavailable', 'This account has no computer on demand.');
  }

  /** Where the computer on demand is. */
  async sandbox(team?: string): Promise<SandboxStatus> {
    this.needOnDemand(team);
    return this.call(() => this.api.sandbox(team));
  }

  /** All the account's computers; null while the backend keeps only the one. */
  async sandboxComputers(team?: string): Promise<SandboxComputers | null> {
    this.needOnDemand(team);
    return this.call(() => this.api.sandboxComputers(team));
  }

  /** The computer on demand made now (unless one is there or on its way). */
  async sandboxStart(o: SandboxStart = {}, team?: string): Promise<SandboxStatus> {
    this.needOnDemand(team);
    return this.call(() => this.api.sandboxStart(o, team));
  }

  /** The computer on demand saved and deleted now, unless a bot is working on it. */
  async sandboxStop(o: SandboxPick = {}, team?: string): Promise<SandboxStatus> {
    this.needOnDemand(team);
    return this.call(() => this.api.sandboxStop(o, team));
  }

  /** Its screen's links, signed for a minute (`not_ready` until it is ready). */
  async sandboxScreen(o: SandboxPick = {}, team?: string): Promise<SandboxScreen> {
    this.needOnDemand(team);
    return this.call(() => this.api.sandboxScreen(o, team));
  }

  /** The account's Usage Credits; null where it has none to show. */
  async credits(): Promise<Credits | null> { this.signedIn(); return this.call(() => this.api.credits()); }
  /** What moved them, newest first. */
  async creditsHistory(cursor?: string): Promise<CreditsHistory> { this.signedIn(); return this.call(() => this.api.creditsHistory(cursor)); }

  /** Open desktop on the computer on demand (client `sandboxDesktop.ts`): one that isn't ready is started and waited for. */
  private sandboxDesktop(team?: string): Promise<{ websocketUrl: string; expiresAt: number }> {
    return sandboxDesktopLink({
      screen: () => this.sandboxScreen({}, team), start: () => this.sandboxStart({}, team), status: () => this.sandbox(team),
      notReady: (e) => e instanceof RpcError && e.code === 'not_ready',
      refused: (code, message) => new RpcError(code === 'limit' ? 'limit' : 'unavailable', message),
    });
  }

  /**
   * Whether the brain answers as a gateway (`brainWire.ts`), asked while the account's brain is on: the first time
   * it is seen on, then at most every CHECK_EVERY_MS. Off (or signed out), nothing is asked and nothing is said.
   */
  private checkWire(on: boolean): void {
    if (!on) {
      if (this.view.brainWire !== undefined || this.wire.asked) { this.wire.reset(); this.publish({ brainWire: undefined }); }
      return;
    }
    void this.wire.check(!this.wire.asked).then((known) => {
      if (!this.view.signedIn || this.view.brain !== true) return;
      const next = known === true || this.wire.ended ? true : undefined;
      if (this.view.brainWire !== next) this.publish({ brainWire: next });
    });
  }

  /** A ticket for the brain's gateway socket (the window opens it), the person's own or a shared plan's or team's by its id; refused when that brain is off or over. */
  brainWireTicket(account?: string): Promise<BrainWireTicket> {
    this.notCloud();
    if (!this.account) throw new RpcError('signed_out', 'Sign in first.');
    return this.wire.ticket(account);
  }

  /** One of the brain's gateway files or pages, or an upload to it, with this Mac's session. */
  brainWireFetch(path: string, o: BrainWireFetch = {}): Promise<BrainWireResponse> {
    this.notCloud();
    if (!this.account) throw new RpcError('signed_out', 'Sign in first.');
    return this.wire.fetch(path, o);
  }

  /** the id this install goes by on the brain's gateway (the one it pairs with computers as) */
  brainWireDevice(): string { return this.pairId(); }

  /**
   * The push is open while the timer runs and the person has a cloud computer that sleeps (their own, one more, or a
   * team's): a free user or one with servers alone (they never sleep) holds no socket.
   */
  private pushFits(): void {
    if (!this.push) return;
    const v = this.view;
    const sleeps = !!v.computer?.computer || !!v.teams?.some((x) => !!x.computer?.computer) || extraComputers(v).some((c) => !!c.computer?.computer);
    if (this.polling && !this.fake && this.account && sleeps) this.push.start();
    else if (this.push.running) this.push.stop();
  }

  private signingIn(): boolean { return !!this.signIn && Date.now() - this.signIn.at < SIGN_IN_TTL_MS; }

  /**
   * The view as last read, read again only when it is older than VIEW_FRESH_MS (`refresh`: QUICK_FRESH_MS); a read
   * already running is joined, and a backend that failed lately isn't asked again before its backoff. Never wakes the
   * computer.
   */
  async status(refresh = false): Promise<CloudAccountView> {
    this.notCloud();
    // signed out: the plans still show (the catalog is public), read at most hourly
    if (!this.account) return this.publish(await this.catalogIfStale(refresh && !this.view.catalog));
    // the first ask of a launch gets the last run's view at once; the read it starts lands as `cloudAccount.updated`
    if (this.restored && !refresh) {
      void this.readIfOlder(VIEW_FRESH_MS).catch(() => undefined);
      return this.publish({});
    }
    // back at the window with a checkout open: it may just have been paid, and its webhook land a little after
    const buying = this.stillBuying();
    if (buying) { this.expectUntil = Date.now() + AFTER_CHECKOUT_MS; this.schedule(); }
    return this.readIfOlder(refresh || buying ? QUICK_FRESH_MS : VIEW_FRESH_MS);
  }

  /** what a checkout changes on the account: the plan (once its payment is through), the person's other computers, the teams */
  private held(): string {
    const v = this.view;
    const sub = v.account?.subscription;
    return JSON.stringify([sub && sub.status !== 'pending' ? [sub.plan, sub.status] : null, (v.computers ?? []).map((c) => c.id), (v.teams ?? []).map((x) => [x.team.id, x.team.plan])]);
  }

  private stillBuying(): boolean {
    if (this.buying && (Date.now() > this.buying.until || this.held() !== this.buying.held)) this.buying = null;
    return !!this.buying;
  }

  /** A checkout from here is open in the browser: the account is read quickly for a while, and at each look at the window until what it bought shows. */
  private async openCheckout(url: string): Promise<void> {
    await this.openPage(url);
    this.buying = { until: Date.now() + CHECKOUT_OPEN_MS, held: this.held() };
    this.expectUntil = Date.now() + AFTER_CHECKOUT_MS;
    this.schedule();
  }

  /** A page of the account in the browser (the fake has none); says so when nothing here opens it. */
  private async openPage(url: string): Promise<void> {
    if (this.fake) return;
    try { await this.ctx.deps.openExternal(url); } catch { throw new RpcError('not_opened', t('app.error.linkNoApp')); }
  }

  /** a read unless the view is younger than `maxAge` (or one is running, or the backend is in its error backoff) */
  private readIfOlder(maxAge: number): Promise<CloudAccountView> {
    // a read already asked for: the one queued after the running one (it sees a change made meanwhile), else that one
    if (this.reading) return this.again ?? this.reading;
    const now = Date.now();
    if (this.view.readAt && now - this.view.readAt < maxAge) return Promise.resolve(this.publish({}));
    // after a failure: a quick ask may go after ERROR_BACKOFF_MS at most, anything else waits the whole backoff
    if (this.failures && now < Math.min(this.retryAt, maxAge <= QUICK_FRESH_MS ? this.lastTry + ERROR_BACKOFF_MS : Infinity)) return Promise.resolve(this.publish({}));
    return this.refresh();
  }

  /** Dodo's checkout came back (`appubot://cloud/checkout-done`): read now, and quickly for a while (the webhook may land after). */
  afterCheckout(): Promise<CloudAccountView> {
    this.expectUntil = Date.now() + AFTER_CHECKOUT_MS;
    this.schedule();
    return this.refresh();
  }

  /**
   * Reads the account, the computer, the teams and (now and then) the catalog; one read at a time, and a refresh asked
   * for while one runs gets one more read after it (a change made meanwhile isn't missed); an error keeps the last view.
   */
  refresh(): Promise<CloudAccountView> {
    if (this.reading) {
      const running = this.reading;
      this.again ??= running.catch(() => undefined).then(() => { this.again = null; return this.refresh(); });
      return this.again;
    }
    const p = this.doRefresh().finally(() => { if (this.reading === p) this.reading = null; });
    this.reading = p;
    return p;
  }

  /** the catalog when the last one is over CATALOG_EVERY_MS old (one read at a time; a failure waits 5 minutes, unless asked `now`) */
  private catalogIfStale(now = false): Promise<Partial<CloudAccountView>> {
    if (!now && Date.now() - this.catalogAt <= CATALOG_EVERY_MS) return Promise.resolve({});
    // a failed catalog read is tried again with a read 5 minutes on, not with every one
    this.catalogAt = Date.now() - CATALOG_EVERY_MS + 5 * 60_000;
    return this.catalogReading ??= this.api.catalog()
      .then((catalog) => { this.catalogAt = Date.now(); return { catalog }; })
      .catch((e: unknown) => { this.ctx.log.debug('cloud: reading the catalog failed', errMsg(e)); return {}; })
      .finally(() => { this.catalogReading = null; });
  }

  private async doRefresh(): Promise<CloudAccountView> {
    if (!this.account) return this.publish({ account: undefined, computer: undefined, teams: undefined, computers: undefined, servers: undefined, workspace: undefined, ...(await this.catalogIfStale()) });
    this.lastTry = Date.now();
    this.counts.reads += 1;
    try {
      // one request for the account, the computer and every team (an older backend: the client reads the parts)
      const o = await this.api.overview();
      const { account, computer } = o;
      const teams = this.takeTeams(account.teams?.map((t) => t.id) ?? [], o.teams, o.failedTeams ?? []);
      const computers = this.takeComputers(o.computers, !!o.servers);
      const next: Partial<CloudAccountView> = { account, computer, teams, computers, servers: o.servers, workspace: o.workspace, brain: o.brain === true ? true : undefined, brainHeld: o.brainHeld === true ? true : undefined, error: undefined, readAt: Date.now() };
      Object.assign(next, await this.catalogIfStale());
      if (this.account?.email !== account.email) this.save({ ...this.account, email: account.email });
      this.failures = 0;
      const out = this.publish(next);
      await this.noticesFrom(computer);
      for (const t of teams) if (t.computer && !t.brain) await this.noticesFrom(t.computer, t.team);
      for (const c of extraComputers(out)) if (c.computer) await this.noticesFrom(c.computer, undefined, c);
      for (const c of ownServers(out)) if (c.computer) await this.noticesFrom(c.computer, undefined, c, true);
      return out;
    } catch (e) {
      // a refused session already signed out (`sessionRefused`), with its own word on why
      if (!this.account) return this.publish({});
      this.failures += 1;
      this.retryAt = Date.now() + Math.min(ERROR_BACKOFF_MS * 2 ** (this.failures - 1), ERROR_BACKOFF_MAX_MS);
      return this.publish({ error: this.address.blocked ? t('cloud.networkBlocks') : errMsg(e) });
    } finally {
      this.schedule();
    }
  }

  /**
   * The teams as the overview read them (a team that failed to read keeps what was read before, so one hiccup doesn't
   * empty the switcher); pairings of teams this person left are forgotten.
   */
  private takeTeams(ids: string[], read: CloudOverview['teams'], failed: string[]): CloudTeamView[] {
    const before = new Map((this.view.teams ?? []).map((t) => [t.team.id, t]));
    const got = new Map(read.map((t) => [t.team.id, t]));
    if (failed.length) this.ctx.log.debug(`cloud: reading team(s) ${failed.join(', ')} failed`);
    const out = ids.map((id): CloudTeamView | null => {
      const t = got.get(id);
      if (t) return { team: t.team, ...(t.computer ? { computer: t.computer } : {}), paired: !!this.cloudOf(id), ...(t.brain ? { brain: true } : {}) };
      return before.get(id) ?? null;
    });
    const stale = Object.keys(this.account?.teams ?? {}).filter((id) => !ids.includes(id));
    if (stale.length && this.account) {
      const teams = { ...(this.account.teams ?? {}) };
      for (const id of stale) delete teams[id];
      this.save({ ...this.account, teams });
    }
    return out.filter((t): t is CloudTeamView => !!t);
  }

  /**
   * The person's computers beyond their first as the overview listed them, each with whether this Mac is paired to
   * it; none where the account lists none (the backend sells none there, and nothing here then asks about one). One
   * that failed to read comes by its id and name alone and keeps what was read before. Pairings of computers the list
   * no longer has are forgotten; with no list, nothing saved is touched.
   */
  private takeComputers(read: CloudWorkspace[] | undefined, serversOn: boolean): CloudWorkspaceView[] | undefined {
    if (!read) return undefined;
    const before = new Map((this.view.computers ?? []).map((c) => [c.id, c]));
    const stale = Object.keys(this.account?.computers ?? {}).filter((id) => !read.some((c) => c.id === id));
    if (stale.length && this.account) {
      const computers = { ...(this.account.computers ?? {}) };
      for (const id of stale) delete computers[id];
      this.save({ ...this.account, computers });
    }
    // a server the list no longer has while servers are on (it was removed): its pairing goes too. With servers
    // switched off they are only hidden, and come back with the switch: nothing saved is touched then
    const goneServers = serversOn ? Object.keys(this.account?.servers ?? {}).filter((id) => !read.some((c) => c.id === id && c.kind === 'server')) : [];
    if (goneServers.length && this.account) {
      const servers = { ...(this.account.servers ?? {}) };
      for (const id of goneServers) delete servers[id];
      this.save({ ...this.account, servers });
    }
    return read.map((c) => ({ ...(c.computer ? {} : before.get(c.id)), ...c, paired: c.kind === 'server' ? !!this.serverPairing(c.id) : !!this.cloudOf(computerSlot(c.id)) }));
  }

  /* ------------------------------------------------------------ sign-in */

  /**
   * Starts the browser sign-in: the backend's page (Firebase: Google, Apple, email + password) returns to
   * `appubot://cloud/signed-in?code&state`, which main hands to `finishSignIn` (electron/cloudLinks.ts); PKCE binds the
   * code to this computer. The page opens at the address that answers (`cloudAddress.ts`), found out at launch.
   */
  /** `signup`: the page opens on Create account (`mode=signup`) rather than Sign in. */
  async startSignIn(p: { signup?: boolean } = {}): Promise<{ url: string; state: string }> {
    this.notCloud();
    await this.address.confirm();
    const pk = await startPkce(this.address.now, this.ctx.deps.cloudSignInReturn ?? CLOUD_SIGNED_IN_LINK);
    if (p.signup) pk.url += '&mode=signup';
    this.signIn = { state: pk.state, verifier: pk.verifier, at: Date.now() };
    this.publish({ error: this.address.blocked ? t('cloud.networkBlocks') : undefined });
    if (this.fake) {
      // no page to open: the fake signs in by itself a moment later
      const state = pk.state;
      setTimeout(() => { void this.finishSignIn({ code: 'fake', state }).catch((e) => this.ctx.log.warn('cloud fake: sign-in failed', errMsg(e))); }, 1200).unref?.();
    } else {
      await Promise.resolve(this.ctx.deps.openExternal(pk.url)).catch((e: unknown) => this.ctx.log.warn('cloud: could not open the sign-in page', errMsg(e)));
    }
    return { url: pk.url, state: pk.state };
  }

  /** The browser came back with a code: it is swapped for a session (the token never shows in a URL). */
  async finishSignIn(p: { code?: string; state?: string; error?: string }): Promise<CloudAccountView> {
    this.notCloud();
    const s = this.signIn;
    if (p.error) { this.signIn = null; throw this.unfinished('sign_in_failed', t('main.cloudAccount.unfinished'), t('main.cloudAccount.signInFailed', { error: p.error })); }
    if (!s) throw this.unfinished('sign_in_expired', t('main.cloudAccount.unfinished'));
    if (Date.now() - s.at > SIGN_IN_TTL_MS) { this.signIn = null; throw this.unfinished('sign_in_expired', t('main.cloudAccount.tooLong')); }
    // the one started here may still come back
    if (!p.code || p.state !== s.state) throw this.unfinished('sign_in_failed', t('main.cloudAccount.notOurs'));
    let r;
    const installId = await installIdFor(this.ctx.paths.dataDir).catch(() => undefined);
    try { r = await this.api.redeemGrant(p.code, s.verifier, this.device(), installId); } catch (e) {
      const err = this.wrap(e);
      if (this.signIn === s) this.signIn = null;
      throw this.unfinished(err.code, err.message);
    }
    this.signIn = null;
    this.api.setToken(r.token);
    const sealed = this.seal(r.token);
    this.save({ token: sealed.value, sealed: sealed.sealed, email: r.session.account.email, signedInAt: Date.now(), deviceId: this.pairId(), noticeSeq: 0 });
    this.ctx.log.info(`cloud: signed in as ${r.session.account.email}`);
    this.publish({ account: r.session.account, error: undefined });
    this.startPolling();
    // startPolling's read is running: joined, not doubled
    return this.readIfOlder(0);
  }

  /**
   * A browser sign-in that came back without a session: the window's sign-in says `said`. Never what the link itself
   * says (any page can open one): that is for the log (`why`). Someone signed in already is told nothing.
   */
  private unfinished(code: string, said: string, why = said): RpcError {
    this.publish(this.account ? {} : { error: said });
    return new RpcError(code, why);
  }

  async signOut(): Promise<{ ok: true }> {
    this.notCloud();
    if (this.account) await this.api.signOut().catch((e) => this.ctx.log.info('cloud: sign-out call failed; forgetting the session anyway', errMsg(e)));
    this.forget();
    return { ok: true };
  }

  /**
   * The person deletes their account for good (Settings › Account › Delete account, asked first): only where the
   * account says `canDelete`. The backend closes it as support would; then this Mac forgets the session.
   */
  async deleteAccount(): Promise<{ ok: true }> {
    this.signedIn();
    try { await this.api.deleteAccount(); } catch (e) { throw this.wrap(e); }
    this.ctx.log.info('cloud: the account was deleted');
    this.forget();
    return { ok: true };
  }

  /** Sponsored cards on or off for the account: they show only in the web app. */
  async setSponsored(on: boolean): Promise<{ ok: true }> { this.signedIn(); return this.call(() => this.api.setSponsored(on)); }

  /** the backend answered 401: the session is gone (expired, revoked) */
  private sessionRefused(): void {
    if (!this.account) return;
    this.ctx.log.info('cloud: the session was refused; signed out');
    this.forget(t('main.cloudAccount.sessionEnded'));
  }

  private forget(error?: string): void {
    this.save(null);
    this.cache.clear();
    this.restored = false;
    this.savedView = '';
    try { rmSync(this.viewFile, { force: true }); } catch { /* gone next time */ }
    this.api.setToken(null);
    this.stopPolling();
    this.failures = 0;
    this.expectUntil = 0;
    this.publish({ account: undefined, computer: undefined, teams: undefined, computers: undefined, servers: undefined, workspace: undefined, readAt: undefined, error });
  }

  /* ------------------------------------------------------------ the API */

  private wrap(e: unknown): RpcError {
    if (e instanceof RpcError) return e;
    if (e instanceof CloudApiError) return new RpcError(e.code === 'network' ? 'cloud_unreachable' : e.code, e.code === 'network' && this.address.blocked ? t('cloud.networkBlocks') : e.message, e.retryAfter ? { retryAfter: e.retryAfter } : undefined);
    return new RpcError('cloud_error', errMsg(e));
  }

  private signedIn(): void {
    this.notCloud();
    if (!this.account || !this.api.signedIn) throw new RpcError('signed_out', t('main.cloudAccount.signInFirstSettings'));
  }

  private async call<T>(fn: () => Promise<T>): Promise<T> {
    this.signedIn();
    try { return await fn(); } catch (e) { throw this.wrap(e); }
  }

  /** A hosted checkout for a plan at an interval, opened in the browser (the fake's isn't: there is no page). */
  async checkout(req: CloudCheckoutRequest): Promise<{ checkoutUrl: string; sessionId: string }> {
    const r = await this.call(() => this.api.checkout(req));
    await this.openCheckout(r.checkoutUrl);
    return r;
  }

  /**
   * A hosted checkout for one more computer of the person's own, beside their first, opened in the browser as a first
   * plan's is (its return is the same link: `afterCheckout`). Only where the account lists `computers`: the backend
   * sells them there, and refuses at the most a person may hold or until their own plan is live.
   */
  async addComputer(req: Pick<CloudCheckoutRequest, 'plan' | 'interval' | 'region' | 'name' | 'code'>): Promise<{ checkoutUrl: string; sessionId: string }> {
    this.signedIn();
    if (!this.view.computers) throw notFound('computer', 'new');
    const r = await this.call(() => this.api.addComputer(req));
    await this.openCheckout(r.checkoutUrl);
    return r;
  }

  /**
   * Rename one of the person's computers: one beyond their first by its id, their first by the account's own id (its
   * name is its host name from then on). Only where the account lists `computers`. The view follows.
   */
  async renameComputer(id: string, name: string): Promise<CloudWorkspace> {
    this.signedIn();
    const first = id === this.view.account?.id;
    // a server is renamed by the same route (its name is the person's; its host name stays the machine's)
    if (!this.view.computers || !(first || this.view.computers.some((c) => c.id === id))) throw notFound('computer', id);
    const w = await this.call(() => this.api.renameComputer(id, name));
    const mine = this.view.computer;
    if (!first) this.publish({ computers: (this.view.computers ?? []).map((c) => (c.id === id ? { ...c, name: w.name } : c)) });
    else if (mine?.computer) this.publish({ computer: { ...mine, computer: { ...mine.computer, hostName: w.name } } });
    void this.refresh().catch(() => undefined);
    return w;
  }

  /** The web account page (the plan picker, Change plan, billing; a team's: its members, seats and plan), opened in the browser; the user signs in there with the same account. */
  async accountPage(team?: string): Promise<{ url: string }> {
    this.signedIn();
    const url = team ? `${this.address.now}/account/teams/${encodeURIComponent(team)}` : `${this.address.now}/account`;
    await this.openPage(url);
    return { url };
  }

  /** What a plan change would do (charged now, or when it applies). */
  previewPlanChange(req: CloudPlanChangeRequest & { team?: string }): Promise<CloudPlanChangePreview> {
    const { team, ...body } = req;
    return this.call(() => this.api.previewPlanChange(body, this.on(team)));
  }

  /** Change the plan: an upgrade now with proration, a downgrade at the period's end; the view follows. */
  async changePlan(req: CloudPlanChangeRequest & { team?: string }): Promise<CloudPlanChangeResponse> {
    const { team, ...body } = req;
    const r = await this.call(() => this.api.changePlan(body, this.on(team)));
    void this.refresh().catch(() => undefined);
    return r;
  }

  /** Call a scheduled downgrade off; the view follows. */
  async cancelPlanChange(team?: string): Promise<{ ok: true }> {
    await this.call(() => this.api.cancelPlanChange(this.on(team)));
    void this.refresh().catch(() => undefined);
    return { ok: true };
  }

  /** A plan set to end goes on after all; the view follows. */
  async keepPlan(team?: string): Promise<{ ok: true }> {
    await this.call(() => this.api.keepPlan(this.on(team)));
    void this.refresh().catch(() => undefined);
    return { ok: true };
  }

  /** The customer portal (invoices, card, cancel at period end), opened in the browser; a failed payment made good there is waited for as a checkout's is. */
  async portal(team?: string): Promise<{ url: string; expiresAt: number }> {
    const r = await this.call(() => this.api.portal(this.on(team)));
    if (!team && owesPayment(this.view)) await this.openCheckout(r.url); else await this.openPage(r.url);
    return r;
  }

  /** A short-lived signed link to the computer's VNC socket for the window's own viewer (no page; nothing is opened in a browser). */
  desktopLink(team?: string): Promise<{ websocketUrl: string; expiresAt: number }> {
    if (this.onDemand(team)) return this.sandboxDesktop(team);
    return this.call(() => this.api.desktopLink(this.on(team)));
  }

  /** a target's computer as read just now goes into the view */
  private publishComputer(team: string | undefined, c: CloudComputer): void {
    if (!team) { this.publish({ computer: c, readAt: Date.now() }); return; }
    const extra = computerOfSlot(team);
    if (extra) { this.publish({ computers: (this.view.computers ?? []).map((x) => (x.id === extra ? { ...x, computer: c } : x)) }); return; }
    this.publish({ teams: (this.view.teams ?? []).map((t) => (t.team.id === team ? { ...t, computer: c } : t)) });
  }

  /** Wake the computer now (refused on hold / after the plan ended); the view follows. */
  async start(team?: string): Promise<CloudComputer> {
    const c = await this.call(() => this.api.start(this.on(team)));
    this.publishComputer(team, c);
    return c;
  }

  notices(after: number, team?: string): Promise<{ seq: number; items: CloudNotice[] }> { return this.call(() => this.api.notices(after, this.on(team, true))); }
  accessLog(team?: string): Promise<{ items: { at: number; action: string; actor: 'system' | 'user' | 'support'; reason?: string }[] }> {
    // the account's own cloud is its brain (no computer of its own): the brain's log
    if (!team && this.view.brain === true && !hasComputer(this.view)) return this.call(() => this.api.brainAccessLog());
    return this.call(() => this.api.accessLog(this.on(team, true)));
  }

  /** Fix your computer: the saved copies Reset can go back to (owners; a team's admins). */
  backups(team?: string): Promise<CloudBackupList> { return this.call(() => this.api.backups(this.on(team))); }

  /**
   * Fix your computer: Update, Recover or Reset (the backend runs it; the window follows `computer.repair`). The
   * computer is read again at once so the view shows it queued.
   */
  async repair(req: CloudRepairRequest & { team?: string }): Promise<CloudRepairResponse> {
    const { team, ...body } = req;
    const r = await this.call(() => this.api.repair(body, this.on(team)));
    try { this.publishComputer(team, await this.api.computer(this.on(team))); } catch { /* the next poll reads it */ }
    return r;
  }

  /** Wakes a live computer for "Download my bots" (the backend refuses one on hold or whose plan ended). */
  async exportStart(team?: string): Promise<CloudComputer> {
    const c = await this.call(() => this.api.exportStart(this.on(team)));
    this.publishComputer(team, c);
    return c;
  }

  /* -------------------------------------------------------------- teams */

  /** a team change answered with the team: the view takes it at once, then reads everything again */
  private async teamCall(fn: () => Promise<CloudTeam>): Promise<CloudTeam> {
    const team = await this.call(fn);
    // the person's own plan's people: never one of their teams
    if (team.workspace && team.id === this.view.account?.id) {
      this.publish({ workspace: team });
      void this.refresh().catch(() => undefined);
      return team;
    }
    const known = (this.view.teams ?? []).some((t) => t.team.id === team.id);
    this.publish({ teams: known ? (this.view.teams ?? []).map((t) => (t.team.id === team.id ? { ...t, team } : t)) : [...(this.view.teams ?? []), { team, paired: !!this.cloudOf(team.id) }] });
    void this.refresh().catch(() => undefined);
    return team;
  }

  /** a team, fresh from the backend (members, seats, plan) */
  team(team: string): Promise<CloudTeam> { return this.teamCall(() => this.api.team(team)); }
  invite(team: string, email: string, role?: CloudTeamRole): Promise<CloudTeam> { return this.teamCall(() => this.api.invite(team, email, role)); }
  resendInvite(team: string, inviteId: string): Promise<CloudTeam> { return this.teamCall(() => this.api.resendInvite(team, inviteId)); }
  /** `dropSeat`: their seat goes too, at the next billing date */
  revokeInvite(team: string, inviteId: string, opts: { dropSeat?: boolean } = {}): Promise<CloudTeam> { return this.teamCall(() => this.api.revokeInvite(team, inviteId, opts)); }
  setMemberRole(team: string, memberId: string, role: CloudTeamRole): Promise<CloudTeam> { return this.teamCall(() => this.api.setMemberRole(team, memberId, role)); }
  removeMember(team: string, memberId: string, opts: { dropSeat?: boolean } = {}): Promise<CloudTeam> { return this.teamCall(() => this.api.removeMember(team, memberId, opts)); }
  renameTeam(team: string, name: string): Promise<CloudTeam> { return this.teamCall(() => this.api.renameTeam(team, name)); }
  /** admins: each person's own logins on the team's computer, or one shared set (§6.11); the backend tells the computer */
  setTeamLogins(team: string, logins: CloudTeamLogins): Promise<CloudTeam> { return this.teamCall(() => this.api.setTeamLogins(team, logins)); }
  acceptInvite(by: { inviteId?: string; token?: string }): Promise<CloudTeam> { return this.teamCall(() => this.api.acceptInvite(by)); }

  async declineInvite(inviteId: string): Promise<{ ok: true }> {
    await this.call(() => this.api.declineInvite(inviteId));
    await this.refresh();
    return { ok: true };
  }

  /** Leave a team (the last admin can't: the backend says so); this Mac's pairing to its computer is forgotten. */
  async leaveTeam(team: string): Promise<{ ok: true }> {
    await this.call(() => this.api.leaveTeam(team));
    if (this.account?.teams?.[team]) {
      const teams = { ...this.account.teams };
      delete teams[team];
      this.save({ ...this.account, teams });
    }
    this.publish({ teams: (this.view.teams ?? []).filter((t) => t.team.id !== team) });
    void this.refresh().catch(() => undefined);
    return { ok: true };
  }

  /**
   * Pair this computer to the cloud computer as its owner: the backend asks the cloud computer's control API for a
   * pairing and answers with the code, the pinned key and the public address; then, over the end-to-end channel at
   * `wss://<slug>.agent37.app/secure` (which wakes it), `POST /api/pair` as on the Wi-Fi. The device token stays here
   * (`cloudAccount.connection` hands it to the window, never to an event).
   */
  async pair(team?: string): Promise<{ paired: true; deviceId: string; replaced?: CloudPairedDevice[] }> {
    this.signedIn();
    const server = serverOfSlot(team);
    if (server) return this.pairServer(server);
    const deviceId = this.pairId();
    // the person's own computer: this Mac as its owner; a team's: the backend decides by the person's role there
    // (the id it pairs as goes along: a cloud computer that is full makes room for a new device, never for one coming back)
    // one more computer of the person's own is theirs like the first: `extra` its id, `ofTeam` unset
    const extra = computerOfSlot(team);
    const ofTeam = teamOfSlot(team);
    const p = await this.call(() => this.api.pair(this.device(), ofTeam ? undefined : 'owner', this.on(team), deviceId));
    const key = fromBase64Url(p.key);
    if (!key) throw new RpcError('cloud_error', t('main.cloudAccount.badKey'));
    const known = extra ? this.view.computers?.find((c) => c.id === extra)?.computer : ofTeam ? this.view.teams?.find((t) => t.team.id === ofTeam)?.computer : this.view.computer;
    const publicUrl = known?.computer?.publicUrl ?? `https://${p.hosts[0] ?? ''}`;
    const session = directSession({ url: cloudDirectUrl(publicUrl), macKey: key, WebSocketImpl: ws, idleMs: 1000, requestTimeoutMs: PAIR_TIMEOUT_MS, log: (...a) => this.ctx.log.debug('cloud pair', a.map(String).join(' ')) });
    let res: PairResponse;
    try {
      const r = await relayFetch(session)(`${publicUrl}/api/pair`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: p.code, device: { id: deviceId, name: this.device().name, platform: 'desktop', appVersion: this.ctx.deps.version } }),
      });
      const body = (await res_json(r)) as PairResponse | { error?: string };
      // 409: it already keeps the most devices it allows. The window then offers to remove one through the account
      // (`devices`, `removeDevice`), since this computer can't reach the cloud computer's own Settings › Devices
      if (!r.ok || !('token' in body)) throw new RpcError(r.status === 409 ? 'device_limit' : 'pair_failed', ('error' in body && body.error) || (ofTeam ? t('main.cloudAccount.teamAnswered', { status: r.status }) : t('main.cloudAccount.yoursAnswered', { status: r.status })));
      res = body;
    } catch (e) {
      if (e instanceof RpcError) throw e;
      throw new RpcError('cloud_unreachable', (ofTeam ? t('main.cloudAccount.teamUnreachable', { error: errMsg(e) }) : t('main.cloudAccount.yoursUnreachable', { error: errMsg(e) })));
    } finally {
      session.close();
    }
    const sealed = this.seal(res.token);
    if (this.account) this.save({ ...this.account, deviceId });
    this.setCloud(team, { publicUrl, key: p.key, token: sealed.value, sealed: sealed.sealed, deviceId: res.deviceId, hostName: res.hostName || p.hostName, role: res.role === 'owner' ? 'owner' : 'full', pairedAt: Date.now(), ...(extra ? { computer: extra } : ofTeam ? { team: ofTeam } : {}) });
    this.ctx.log.info(`cloud: paired with ${res.hostName || p.hostName}${ofTeam ? ' (a team’s)' : ''} as ${res.role}`);
    this.publish({});
    // `replaced`: the devices the backend removed from a full computer to let this one in (the window says which)
    return { paired: true, deviceId: res.deviceId, ...(p.replaced?.length ? { replaced: p.replaced } : {}) };
  }

  /**
   * The devices paired with a cloud computer, read through the account (the backend asks the computer; it wakes), and
   * one of them removed: for when `pair` is refused with `device_limit`. On a team's computer, this person's own.
   */
  devices(team?: string): Promise<CloudPairedDevices> {
    this.notCloud();
    return this.call(() => this.api.pairedDevices(this.on(team)));
  }

  removeDevice(id: string, team?: string): Promise<CloudPairedDevices> {
    this.notCloud();
    return this.call(() => this.api.removePairedDevice(id, this.on(team)));
  }

  /** The window's saved copy of a cloud computer's chats (a file on this Mac: never the backend or the computer). */
  cacheGet(team?: string): { data: string; savedAt: number } | null {
    this.notCloud();
    return this.cache.get(team);
  }

  /** Keep the window's copy of a cloud computer's chats (`''` drops it); refused while signed out. */
  cacheSet(team: string | undefined, data: string): { ok: true } {
    this.notCloud();
    if (!this.account && data) throw new RpcError('not_signed_in', t('main.cloudAccount.signInAccountFirst'));
    this.cache.set(team, data);
    return { ok: true };
  }

  /** This Mac's copy of a page a bot showed on a cloud computer (never the backend or the computer). */
  pageGet(team: string | undefined, id: string): KeptPage | null {
    this.notCloud();
    return this.pages.get(team, id);
  }

  /** Keep a cloud computer's page as the window brought it; refused while signed out. */
  pageSet(team: string | undefined, id: string, html: string): KeptPage & { changed: boolean } {
    this.notCloud();
    if (!this.account) throw new RpcError('not_signed_in', t('main.cloudAccount.signInAccountFirst'));
    return this.pages.set(team, id, html);
  }

  /** How the window reaches the cloud computer's channel (null until paired). Owner only; never in an event. */
  connection(team?: string): CloudConnection | null {
    this.notCloud();
    // a server has no public address: the window asks `serverConnection` for its room
    if (serverOfSlot(team)) return null;
    const c = this.cloudOf(team);
    if (!c) return null;
    const token = this.open(c.token, c.sealed);
    if (!token) return null;
    return { publicUrl: c.publicUrl, key: c.key, token, deviceId: c.deviceId, hostName: c.hostName, role: c.role, pairedAt: c.pairedAt, ...(computerOfSlot(team) ? { computer: computerOfSlot(team)! } : team ? { team } : {}) };
  }

  /* ------------------------------------------------- the person's servers */

  /** servers are offered here: the account read says how many places the person's plans include (absent while servers are off) */
  private serversOffered(): void {
    this.signedIn();
    if (!this.view.servers) throw notFound('server', 'claim');
  }

  /** A claim code and the line to run on the server. Refused without a paid plan or a free place (the backend's `no_subscription`, `plan_limit`). */
  serverClaim(): Promise<CloudServerClaim> {
    this.serversOffered();
    return this.call(() => this.api.serverClaim());
  }

  /** whether the server has used the code yet, and what it says it is */
  serverClaimStatus(id: string): Promise<CloudServerClaimStatus> {
    this.serversOffered();
    return this.call(() => this.api.serverClaimStatus(id));
  }

  /** The found server is the person's: it joins their computers under `name`; the view takes it at once, then reads again. */
  async serverClaimConfirm(id: string, name: string): Promise<CloudWorkspace> {
    this.serversOffered();
    const w = await this.call(() => this.api.serverClaimConfirm(id, name));
    this.confirmed = { id: w.id, until: Date.now() + SERVER_CONFIRMED_MS };
    const list = this.view.computers ?? [];
    if (w.kind === 'server') this.publish({ computers: list.some((c) => c.id === w.id) ? list.map((c) => (c.id === w.id ? { ...c, ...w } : c)) : [...list, { ...w, paired: !!this.serverPairing(w.id) }] });
    await this.refresh().catch(() => undefined);
    return w;
  }

  /** Not mine, or not now: the code stops working and a server found for it is forgotten. */
  async serverClaimCancel(id: string): Promise<{ ok: true }> {
    this.serversOffered();
    await this.call(() => this.api.serverClaimCancel(id));
    return { ok: true };
  }

  /** Take a server off the account: this Mac forgets its pairing at once and the server stops by itself (its files stay on it). */
  async serverRemove(id: string): Promise<{ ok: true }> {
    this.signedIn();
    this.listedServer(id);
    await this.call(() => this.api.serverRemove(id));
    if (this.account?.servers?.[id]) {
      const servers = { ...this.account.servers };
      delete servers[id];
      this.save({ ...this.account, servers });
    }
    this.publish({ computers: (this.view.computers ?? []).filter((c) => c.id !== id), ...(this.view.servers ? { servers: { ...this.view.servers, used: Math.max(0, this.view.servers.used - 1) } } : {}) });
    void this.refresh().catch(() => undefined);
    return { ok: true };
  }

  /** How the window reaches a server's channel: its room, the pinned key and this Mac's device token (null until paired). Never in an event. */
  serverConnection(id: string): CloudServerConnection | null {
    this.notCloud();
    this.listedServer(id);
    const c = this.serverPairing(id);
    if (!c) return null;
    const token = this.open(c.token, c.sealed);
    if (!token) return null;
    return { computer: id, room: c.room, ...(c.relay ? { relay: c.relay } : {}), key: c.key, token, deviceId: c.deviceId, hostName: c.hostName, role: c.role, pairedAt: c.pairedAt };
  }

  /**
   * Pair this Mac with one of the person's servers: a grant from the backend for this Mac's id (`/v1/servers/:id/grant`,
   * refused while the server is paused or out of reach), then the server's room on AppuBot Connect's relay with the key
   * the grant's answer names pinned, and `POST /api/pair` with `{ grant, device }` inside the channel. The server checks
   * the grant itself and issues the device token, kept here under `servers[<id>]`.
   */
  private async pairServer(id: string): Promise<{ paired: true; deviceId: string }> {
    const listed = this.listedServer(id);
    const deviceId = this.pairId();
    const g = await this.call(() => this.api.serverGrant(id, this.device(), deviceId, 'owner'));
    const key = fromBase64Url(g.key);
    if (!key || key.length !== 32 || !ROOM_ID_RE.test(g.room)) throw new RpcError('cloud_error', t('main.cloudAccount.badKey'));
    const relayUrl = g.relay ?? this.ctx.deps.connect?.relayUrl ?? process.env.APPUBOT_CONNECT_URL;
    const session = () => relaySession({ connectId: g.room, macKey: key, WebSocketImpl: ws, idleMs: 1000, requestTimeoutMs: SERVER_PAIR_TIMEOUT_MS, ...(relayUrl ? { relayUrl } : {}), log: (...a) => this.ctx.log.debug('server pair', a.map(String).join(' ')) });
    const name = listed.name || g.hostName;
    let res: PairResponse;
    for (;;) {
      const channel = session();
      try {
        const r = await relayFetch(channel)(`connect://${g.room}/api/pair`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ grant: g.grant, device: { id: deviceId, name: this.device().name, platform: 'desktop', appVersion: this.ctx.deps.version } }),
        });
        const body = (await res_json(r)) as PairResponse | { error?: string };
        if (!r.ok || !('token' in body)) throw new RpcError('pair_failed', ('error' in body && body.error) || t('main.cloudAccount.yoursAnswered', { status: r.status }));
        res = body;
        break;
      } catch (e) {
        if (e instanceof RpcError) throw e;
        if (this.confirmed?.id !== id || Date.now() > this.confirmed.until) throw new RpcError('cloud_unreachable', t('main.cloudAccount.yoursUnreachable', { error: errMsg(e) }));
      } finally {
        channel.close();
      }
      await new Promise((ok) => setTimeout(ok, SERVER_AGAIN_MS));
      retryRelaySoon(g.room);
    }
    const sealed = this.seal(res.token);
    if (this.account) this.save({ ...this.account, deviceId });
    this.setServerPairing(id, { computer: id, room: g.room, ...(g.relay ? { relay: g.relay } : {}), key: g.key, token: sealed.value, sealed: sealed.sealed, deviceId: res.deviceId, hostName: res.hostName || g.hostName, role: res.role === 'owner' ? 'owner' : 'full', pairedAt: Date.now() });
    this.ctx.log.info(`cloud: paired with the server ${name} as ${res.role}`);
    this.publish({});
    return { paired: true, deviceId: res.deviceId };
  }

  /* ----------------------------------------------------- notices, polling */

  /**
   * While signed in, the view is read on a timer (a backend read never wakes the computer): the meter and state stay
   * fresh, and new notices reach the user as OS notifications while the window is hidden (opening it shows the real
   * content). How often: see VIEW_FRESH_MS's note. Only on the user's own computer, only with an account.
   */
  startPolling(): void {
    if (this.polling || this.ctx.deps.cloud) return;
    // nobody signed in: which address works is found out now, so the sign-in page opens as soon as it is asked for
    if (!this.account) { void this.address.confirm(); return; }
    this.polling = true;
    void this.readIfOlder(QUICK_FRESH_MS).catch(() => undefined);
    this.schedule();
    this.pushFits();
  }

  stopPolling(): void {
    this.polling = false;
    this.push.stop();
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = null;
  }

  /** something is under way whose end the person waits for: setting up, waking, a repair, a checkout just made */
  private inProgress(): boolean {
    if (Date.now() < this.expectUntil) return true;
    const moving = (c: CloudComputer | undefined) => !!c && (c.state === 'provisioning' || c.state === 'waking' || repairActive(c.repair));
    return moving(this.view.computer) || (this.view.teams ?? []).some((t) => moving(t.computer)) || extraComputers(this.view).some((c) => moving(c.computer));
  }

  /**
   * Nothing on the account to keep an eye on: no computer or plan of their own, no team, no invite waiting, nothing in
   * progress (a free user on their Mac). The timer then reads nothing; opening Settings › Account or Billing, the
   * window's focus and a checkout's return still read (2026-11-07: before, every such user read every 2 minutes with
   * the window open, 240 requests a day for an answer that never changes).
   */
  private nothingToWatch(): boolean {
    if (this.inProgress() || this.hearsNotices()) return false;
    const v = this.view;
    return !v.computer?.plan && !v.account?.plan && !v.teams?.length && !v.computers?.length && !v.account?.invites?.length && (v.computer?.state ?? 'none') === 'none';
  }

  /** a computer whose notices this Mac raises while hidden: the person's own, or a team's (or one more of theirs) this Mac is paired to */
  private hearsNotices(): boolean {
    return !!this.view.computer?.computer || !!this.account?.cloud || [...Object.values(this.account?.teams ?? {}), ...Object.values(this.account?.computers ?? {})].some((t) => !!t.cloud) || Object.values(this.account?.servers ?? {}).some((x) => !!x.server);
  }

  private windowHidden(): boolean {
    const d = this.ctx.deps;
    return d.windowHidden ? d.windowHidden() : d.isAppFocused ? !d.isAppFocused() : false;
  }

  /**
   * The timer's next look (re-planned after every read): quick while something is in progress, every couple of minutes
   * while the window shows, seldom while it is hidden and only with notices to raise; it reads only when the view is
   * old by then (a read the window asked for meanwhile counts).
   */
  private schedule(): void {
    if (!this.polling) return;
    if (this.pollTimer) clearTimeout(this.pollTimer);
    const every = this.inProgress() ? POLL_BUSY_MS : this.windowHidden() ? POLL_HIDDEN_MS : POLL_VISIBLE_MS;
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      if (!this.polling || !this.account) return;
      const hidden = this.windowHidden();
      const maxAge = this.inProgress() ? POLL_BUSY_MS - 2_000 : hidden ? (this.hearsNotices() ? POLL_HIDDEN_MS - 5_000 : Infinity) : this.nothingToWatch() ? Infinity : POLL_VISIBLE_MS - 5_000;
      // hidden with no notices to raise, or nothing on the account to watch: nothing is read (the window asks for itself)
      if (maxAge === Infinity) { this.schedule(); return; }
      // a read reschedules when it ends; nothing to read: look again later
      if (this.reading || (this.view.readAt && Date.now() - this.view.readAt < maxAge)) { this.schedule(); return; }
      void this.readIfOlder(maxAge).catch(() => undefined).finally(() => { if (!this.pollTimer) this.schedule(); });
    }, every);
    this.pollTimer.unref?.();
  }

  shutdown(): void {
    this.stopPolling();
    this.brain.shutdown();
    this.link.shutdown();
    for (const link of this.shared.values()) link.shutdown();
    this.shared.clear();
    this.fake?.close();
  }

  /** One look at the notices (the timer's, through `refresh`, or a test's). */
  async poll(): Promise<void> { await this.refresh(); }

  /** a target's notice mark: the person's own computer's, a team's, or one more computer's of the person's own */
  private noticeMark(team?: string): number { return (team ? this.keptOf(team)?.noticeSeq : this.account?.noticeSeq) ?? 0; }
  private setNoticeMark(team: string | undefined, seq: number): void {
    if (!this.account) return;
    if (!team) { this.save({ ...this.account, noticeSeq: seq }); return; }
    this.keep(team, (was) => ({ ...was, noticeSeq: seq }));
  }

  /** `extra`: one more computer of the person's own (its id and name), where it is neither their first nor a team's; `server`: that one is a server */
  private async noticesFrom(computer: CloudComputer, team?: CloudTeam, extra?: Pick<CloudWorkspace, 'id' | 'name'>, server = false): Promise<void> {
    if (!this.account) return;
    const id = team?.id ?? (extra ? (server ? serverSlot(extra.id) : computerSlot(extra.id)) : undefined);
    // a team's notices, and those of one more computer of the person's own or a server, only once this Mac is paired to it (the person uses it from here)
    if (id && !(server && extra ? this.serverPairing(extra.id) : this.cloudOf(id))) return;
    const last = this.noticeMark(id);
    // a counter that went backwards is a replaced computer: start from its new count
    if (computer.noticeSeq < last) this.setNoticeMark(id, 0);
    const from = this.noticeMark(id);
    if (computer.noticeSeq <= from) return;
    let r: { seq: number; items: CloudNotice[] };
    try { r = await this.api.notices(from, this.on(id, true)); } catch (e) { this.ctx.log.debug('cloud: reading notices failed', errMsg(e)); return; }
    const hidden = this.ctx.deps.windowHidden?.() ?? !this.ctx.deps.isAppFocused?.();
    let seq = from;
    for (const n of r.items) {
      if (n.seq <= seq) continue;
      seq = n.seq;
      this.ctx.bus.emit('cloudAccount.notice', n);
      // only the bot's name and the kind, like a phone push with previews off; the window shows the rest
      // a team's computer is named: "Ada finished · Acme Cloud Computer"; the body says where: "On Sarthak’s Cloud Computer"
      const where = extra ? extra.name : team ? computerDisplayName({ team: team.name }) : firstComputerName(this.view);
      const title = id ? `${cloudNoticeTitle(n.kind, n.bot)} · ${where}` : cloudNoticeTitle(n.kind, n.bot);
      // a click opens that computer, then the chat the notice is about
      if (hidden) this.ctx.s.notifications.notify({ title, body: `On ${where}`, level: n.kind === 'failed' ? 'error' : n.kind === 'needs-you' ? 'warning' : 'success', about: n.kind === 'needs-you' ? 'question' : n.kind, computer: server && extra ? `server:${extra.id}` : id ? `cloud:${id}` : 'cloud', ...(n.threadId ? { threadId: n.threadId } : {}) });
    }
    if (r.seq > seq) seq = r.seq;
    if (this.account && seq !== from) this.setNoticeMark(id, seq);
  }
}

async function res_json(r: Response): Promise<unknown> {
  const text = await r.text();
  try { return text ? JSON.parse(text) : {}; } catch { return { error: text.slice(0, 200) }; }
}
