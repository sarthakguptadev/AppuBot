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
import { CloudApi, CloudApiError, cloudDirectUrl, directSession, relayFetch, type CloudScope } from '@appubot/client';
import {
  SettingsSchema, fromBase64Url, marketItemOf, newId, setChannelCipher, webCryptoChannelCipher,
  type CloudAccountView, type CloudComputer, type CloudConnection, type CloudDevice, type CloudOverview, type CloudTeamView, type CloudWorkspace, type CloudWorkspaceView,
  type EventName, type FileAttachment, type MethodName, type MethodParams, type MethodResult, type Settings, type Snapshot,
} from '@appubot/protocol';
import { computerOfSlot, computerSlot, serverOfSlot, teamOfSlot } from '@appubot/chat-core';
import { GatewayError, type CallOptions, type ConnectionState, type GatewayLike } from '../lib/gateway';
import { browserName, browserOs, kvGet, kvKeys, kvSet } from './webNative';

/** where the app and the backend live: `/app` on this host (the dev server proxies it) */
export const WEB_BASE = (import.meta.env.BASE_URL || '/app/').replace(/\/+$/, '');
/** the header that marks the app's own requests (the backend takes the session cookie only with it) */
export const WEB_HEADER = 'x-appubot-web';

/** how often the account is read while the tab is in use (the push says sooner when a computer wakes or sleeps) */
const READ_EVERY_MS = 2 * 60_000;
/** a view younger than this answers `status()` as it is */
const VIEW_FRESH_MS = 20_000;
/** `status(true)` (a page watching progress) reads when the view is older than this */
const QUICK_FRESH_MS = 4_000;
const SETTINGS_KEY = 'appubot:web:settings';
const DEVICE_KEY = 'appubot:web:deviceId';
const SIGN_IN_AT_KEY = 'appubot:web:signInAt';
const PAIR_TIMEOUT_MS = 240_000;

interface Pairing { publicUrl: string; key: string; token: string; deviceId: string; hostName: string; role: 'owner' | 'full'; pairedAt: number; team?: string; computer?: string }

/** the sign-in page, coming back to the app (on the app or Marketplace item its address still asks for: `?app=<slug>`, `?bot=`, `?skill=`, web/openApp.ts) */
export function signInUrl(): string {
  const q = new URLSearchParams(location.search);
  const app = q.get('app');
  const item = marketItemOf(q);
  const next = app && /^[a-z0-9_]{1,64}$/.test(app) ? `/?app=${app}` : item ? `/?${item.kind}=${item.slug}` : '/';
  return `${WEB_BASE}/account/sign-in?next=${encodeURIComponent(next)}`;
}

const OS_LABEL = { darwin: 'Mac', win32: 'Windows', linux: 'Linux' } as const;

function webFetch(): typeof fetch {
  return (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set(WEB_HEADER, '1');
    headers.delete('authorization');
    return fetch(input, { ...init, headers, credentials: 'same-origin' });
  };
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
    tailscale: { installed: false, running: false }, gateway: { port: 0, bind: 'loopback' },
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
  private view: CloudAccountView = { signedIn: false, paired: false };
  private reading: Promise<CloudAccountView> | null = null;
  private pairings: Record<string, Pairing> = {};
  private pairingsOf: string | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private push: WebSocket | null = null;
  private pushRetry: ReturnType<typeof setTimeout> | null = null;
  private signedOut = false;

  constructor(private origin = location.origin) {
    const c = webCryptoChannelCipher();
    if (c) setChannelCipher(c);
    this.settings = this.loadSettings();
    this.api = new CloudApi({ baseUrl: `${origin}${WEB_BASE}`, token: null, fetch: webFetch(), onUnauthorized: () => this.toSignIn() });
  }

  /* ---------- GatewayLike ---------- */

  connect(): void {
    if (this.state === 'connected') return;
    this.setState('connecting');
    void (async () => {
      await this.refresh().catch(() => undefined);
      if (this.signedOut) return;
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
    const os = browserOs();
    return {
      bots: [], threads: [], providers: [], pendingPermissions: [], devices: [], routines: [], channels: [], skills: [], groups: [], characters: [],
      computer: { backend: 'none', available: false, permissions: { accessibility: false, screenRecording: false } } as unknown as Snapshot['computer'],
      settings: this.settings,
      system: { ...emptySystem(), hostName: `${browserName()} on ${OS_LABEL[os]}` },
    };
  }

  /* ---------- the account ---------- */

  private device(): CloudDevice {
    const os = browserOs();
    return { name: `${browserName()} on ${OS_LABEL[os]}`.slice(0, 80), platform: 'web' };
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
    this.unfollow();
    // once a minute at most: a session the backend keeps refusing right after a sign-in shows the error instead of a loop
    const last = Number(sessionStorage.getItem(SIGN_IN_AT_KEY) ?? 0);
    if (Date.now() - last < 60_000) { this.setState('unauthorized', 'Signing in didn’t work. Reload the page to try again.'); return; }
    sessionStorage.setItem(SIGN_IN_AT_KEY, String(Date.now()));
    location.assign(signInUrl());
  }

  private async loadPairings(accountId: string): Promise<void> {
    if (this.pairingsOf === accountId) return;
    this.pairings = (await kvGet<Record<string, Pairing>>(`pairings:${accountId}`).catch(() => undefined)) ?? {};
    this.pairingsOf = accountId;
  }

  private async savePairings(): Promise<void> {
    if (!this.pairingsOf) return;
    await kvSet(`pairings:${this.pairingsOf}`, this.pairings).catch(() => undefined);
  }

  private slotKey(team?: string): string { return team ?? ''; }

  private publish(next: Partial<CloudAccountView>): CloudAccountView {
    const merged = { ...this.view, ...next };
    const teams = merged.teams?.map((t) => ({ ...t, paired: !!this.pairings[t.team.id] }));
    const computers = merged.computers?.map((c) => ({ ...c, paired: c.kind === 'server' ? false : !!this.pairings[computerSlot(c.id)] }));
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
      return t ? { team: t.team, ...(t.computer ? { computer: t.computer } : {}), paired: !!this.pairings[id] } : before.get(id) ?? null;
    }).filter((t): t is CloudTeamView => !!t);
  }

  private takeComputers(read: CloudWorkspace[] | undefined): CloudWorkspaceView[] | undefined {
    if (!read) return undefined;
    const before = new Map((this.view.computers ?? []).map((c) => [c.id, c]));
    return read.map((c) => ({ ...(c.computer ? {} : before.get(c.id)), ...c, paired: !!this.pairings[computerSlot(c.id)] }));
  }

  refresh(): Promise<CloudAccountView> {
    if (this.reading) return this.reading;
    const p = (async () => {
      try {
        const o = await this.api.overview();
        await this.loadPairings(o.account.id);
        const catalog = this.view.catalog ?? (await this.api.catalog().catch(() => undefined));
        return this.publish({ account: o.account, computer: o.computer, teams: this.takeTeams(o), computers: this.takeComputers(o.computers), servers: o.servers, ...(catalog ? { catalog } : {}), error: undefined, readAt: Date.now() });
      } catch (e) {
        if (e instanceof CloudApiError && e.status === 401) { this.toSignIn(); return this.view; }
        return this.publish({ error: e instanceof Error ? e.message : String(e) });
      }
    })().finally(() => { this.reading = null; });
    this.reading = p;
    return p;
  }

  private status(refresh?: boolean): Promise<CloudAccountView> | CloudAccountView {
    const age = Date.now() - (this.view.readAt ?? 0);
    if (age < (refresh ? QUICK_FRESH_MS : VIEW_FRESH_MS)) return this.view;
    return this.refresh();
  }

  private signedIn(): void {
    if (!this.view.account) throw new GatewayError('signed_out', 'Sign in first.');
  }

  private on(team?: string): CloudScope | undefined {
    const server = serverOfSlot(team);
    if (server) throw new GatewayError('unsupported', 'Open AppuBot on your computer to reach your servers for now.');
    const computer = computerOfSlot(team);
    return computer ? { computer } : team;
  }

  private async act<T>(fn: () => Promise<T>, after = false): Promise<T> {
    this.signedIn();
    try {
      const r = await fn();
      if (after) void this.refresh();
      return r;
    } catch (e) {
      if (e instanceof CloudApiError) throw new GatewayError(e.code === 'unauthorized' ? 'signed_out' : 'cloud_error', e.message);
      throw e;
    }
  }

  /**
   * Pair this browser with a cloud computer as its owner (a team's: as the backend decides by the person's role), as
   * the Mac does: the backend asks the computer for a code, then `POST /api/pair` goes over the channel to its port.
   */
  private async pair(team?: string): Promise<{ paired: true; deviceId: string; replaced?: NonNullable<MethodResult<'cloudAccount.pair'>['replaced']> }> {
    this.signedIn();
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
      if (!r.ok || !body.token || !body.deviceId) throw new GatewayError(r.status === 409 ? 'device_limit' : 'pair_failed', body.error || `The computer answered ${r.status}.`);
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
    for (const k of await kvKeys().catch(() => [] as string[])) if (k.startsWith('pairings:') || k.startsWith('cache:') || k.startsWith('page:')) await kvSet(k, undefined).catch(() => undefined);
    this.pairings = {};
    this.toSignIn();
    return { ok: true };
  }

  private publishComputer(team: string | undefined, c: CloudComputer): void {
    if (!team) { this.publish({ computer: c, readAt: Date.now() }); return; }
    const extra = computerOfSlot(team);
    if (extra) { this.publish({ computers: (this.view.computers ?? []).map((x) => (x.id === extra ? { ...x, computer: c } : x)) }); return; }
    this.publish({ teams: (this.view.teams ?? []).map((t) => (t.team.id === team ? { ...t, computer: c } : t)) });
  }

  private cacheKey(kind: 'cache' | 'page', team: string | undefined, id = ''): string { return `${kind}:${this.pairingsOf ?? ''}:${team ?? ''}${id ? `:${id}` : ''}`; }

  private readonly handlers: { [M in MethodName]?: (p: MethodParams<M>) => MethodResult<M> | Promise<MethodResult<M>> } = {
    'settings.get': () => this.settings,
    'settings.update': (p) => this.updateSettings(p as Partial<Settings>),
    'cloudAccount.status': (p) => this.status(p.refresh),
    'cloudAccount.signIn': () => { location.assign(signInUrl()); return { url: `${this.origin}${signInUrl()}`, state: '' }; },
    'cloudAccount.signOut': () => this.signOut(),
    'cloudAccount.checkout': (p) => this.act(() => this.api.checkout(p)),
    'cloudAccount.addComputer': (p) => this.act(() => this.api.addComputer(p)),
    'cloudAccount.renameComputer': (p) => this.act(() => this.api.renameComputer(p.computer, p.name), true),
    'cloudAccount.portal': (p) => this.act(() => this.api.portal(this.on(p.computer ? computerSlot(p.computer) : p.team))),
    'cloudAccount.accountPage': (p) => ({ url: `${this.origin}${WEB_BASE}/account${p.team ? `/teams/${encodeURIComponent(p.team)}` : ''}` }),
    'cloudAccount.previewPlanChange': (p) => { const { team, computer, ...b } = p; return this.act(() => this.api.previewPlanChange(b, this.on(computer ? computerSlot(computer) : team))); },
    'cloudAccount.changePlan': (p) => { const { team, computer, ...b } = p; return this.act(() => this.api.changePlan(b, this.on(computer ? computerSlot(computer) : team)), true); },
    'cloudAccount.cancelPlanChange': (p) => this.act(() => this.api.cancelPlanChange(this.on(p.computer ? computerSlot(p.computer) : p.team)), true),
    'cloudAccount.pair': (p) => this.pair(p.computer ? computerSlot(p.computer) : p.team),
    'cloudAccount.devices': (p) => this.act(() => this.api.pairedDevices(this.on(p.computer ? computerSlot(p.computer) : p.team))),
    'cloudAccount.removeDevice': async (p) => {
      const slot = p.computer ? computerSlot(p.computer) : p.team;
      const r = await this.act(() => this.api.removePairedDevice(p.id, this.on(slot)));
      if (this.pairings[this.slotKey(slot)]?.deviceId === p.id) await this.forgetPairing(slot);
      return r;
    },
    'cloudAccount.connection': (p) => this.connection(p.computer ? computerSlot(p.computer) : p.team),
    'cloudAccount.cacheGet': async (p) => (await kvGet<{ data: string; savedAt: number }>(this.cacheKey('cache', p.computer ? computerSlot(p.computer) : p.team)).catch(() => undefined)) ?? null,
    'cloudAccount.cacheSet': async (p) => { await kvSet(this.cacheKey('cache', p.computer ? computerSlot(p.computer) : p.team), p.data ? { data: p.data, savedAt: Date.now() } : undefined).catch(() => undefined); return { ok: true as const }; },
    'cloudAccount.pageGet': async () => null,
    'cloudAccount.desktopLink': (p) => this.act(() => this.api.desktopLink(this.on(p.computer ? computerSlot(p.computer) : p.team))),
    'cloudAccount.start': async (p) => { const slot = p.computer ? computerSlot(p.computer) : p.team; const c = await this.act(() => this.api.start(this.on(slot))); this.publishComputer(slot, c); return c; },
    'cloudAccount.notices': (p) => this.act(() => this.api.notices(p.after, this.on(p.computer ? computerSlot(p.computer) : p.team))),
    'cloudAccount.accessLog': (p) => this.act(() => this.api.accessLog(this.on(p.computer ? computerSlot(p.computer) : p.team))),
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
    'cloudAccount.serverConnection': () => null,
  };

  /* ---------- keeping the view fresh, only while the tab is in use ---------- */

  private readonly onVisibility = (): void => {
    if (document.visibilityState === 'visible') { this.startTimers(); void this.refresh(); } else this.stopTimers();
  };

  private follow(): void {
    document.addEventListener('visibilitychange', this.onVisibility);
    if (document.visibilityState === 'visible') this.startTimers();
  }

  private unfollow(): void {
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.stopTimers();
  }

  private startTimers(): void {
    this.timer ??= setInterval(() => void this.refresh(), READ_EVERY_MS);
    this.openPush();
  }

  private stopTimers(): void {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    if (this.pushRetry) { clearTimeout(this.pushRetry); this.pushRetry = null; }
    const ws = this.push;
    this.push = null;
    ws?.close();
  }

  /** the account's push (`/v1/presence`): a nudge to read the account again when a computer wakes or sleeps; it never touches a computer */
  private openPush(tries = 0): void {
    if (this.push || this.signedOut || document.visibilityState !== 'visible') return;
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
