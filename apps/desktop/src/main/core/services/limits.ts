/**
 * Plan limits (`providers.limits`, protocol `limits.ts`): how much of each agent's subscription is left, per
 * window and model, read with the agent's own sign-in and kept up live. One snapshot per agent (profiles are agents
 * of their own) and login scope (a team member's own logins on a team's computer; the file keeps every scope).
 *
 * Where the numbers come from (`services/limits/probes.ts`, swapped by `deps.limitsFetch` in tests): Claude Code's
 * own `get_usage` request, Codex's app-server `account/rateLimits/read`, OpenCode Go's usage endpoint (with the
 * OpenCode Console connection's key first, as OpenCode sends it), Grok's `_x.ai/billing` extension method (a
 * handshake-only process of Grok's: `runtime.extMethod`), Cursor's and Kimi's own usage requests with the token
 * their CLIs keep, Google Antigravity's answer to `/usage` (a session of its own, 1.4.1+: older ones would run a
 * model turn on it), the AppuBot AI credit (`CreditService`). Live, for free: Claude Code's `rate_limit_event`s ride
 * every session's usage updates (`ChatService` → `noteRateLimit`), and Codex writes the bucket a turn used into its
 * rollout (`noteTurnEnd` reads the newest line). API-key logins, Bedrock and Vertex have no plan limits:
 * `unavailable`, and the pickers show nothing for them.
 *
 * When it reads (per agent, never two at once, never within `MIN_GAP_MS` of the last read unless forced): at launch,
 * each signed-in agent once its sign-in is known (`readSignedIn`; one signed in later, with the next poll), the picker
 * or Settings › Usage opening (`request {refresh: 'stale'}`: over `STALE_MS` old), `AFTER_TURN_MS` after a turn on
 * that agent ends, every `POLL_MS` while the app is in use (the window focused, or a bot ran within the quarter hour:
 * idle accounts aren't polled at night), `AFTER_RESET_MS` after a window's reset passes, and the Refresh button
 * (`force`). A failure keeps the last good numbers (marked `error`) and backs off `BACKOFF_MS`. Kept in
 * `<dataDir>/provider-limits.json` (0600; percentages, resets and plan names only), so the picker shows numbers at
 * launch before anything is read. A person's own server (`relayReached`) reads nothing by itself until first use: the
 * polling starts when an app asks for limits or a bot's turn reports or ends, never at start.
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { readdir, open, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { PROFILE_HOME_ENV, USAGE_TEXT_MAX, providerBase, type LimitSample, type Provider, type ProviderLimits } from '@appubot/protocol';
import { adapterCli, applyLoginHome, getPathString, mergeEnv, userEnv, withPath, type ClaudeRateLimitInfo, type ProviderSpec, type SessionInfo, type TurnOp } from '@appubot/agent-runtime';
import { addLimitSamples, agentDisplayName, heldWindow, limitsForModel, applyClaudeRateLimit, applyCodexRateLimits, compareVersions, limitAlerts, resetText, runsOutText, limitsFromAntigravity, limitsFromClaudeUsage, limitsFromCodex, limitsFromCredit, limitsFromCursor, limitsFromGrok, limitsFromKimi, limitsFromOpenCodeGo } from '@appubot/chat-core';
import type { CoreCtx } from '../context';
import { relayReached } from '../mode';
import { writeFileAtomic } from '../store';
import { errMsg } from '../util';
import { t } from '../i18n';
import { isAppubotAi } from './credit';
import type { LoginScope } from './logins';
import { defaultLimitsFetch, userHome, type LimitsFetch } from './limits/probes';
import { codexRateLimitsOf } from './usageLogs';

export const STALE_MS = 5 * 60_000;
export const MIN_GAP_MS = 60_000;
export const FORCE_GAP_MS = 10_000;
export const AFTER_TURN_MS = 2 * 60_000;
export const POLL_MS = 5 * 60_000;
export const AFTER_RESET_MS = 30_000;
export const BACKOFF_MS = 30 * 60_000;
/** the app counts as in use this long after a turn ended */
export const IN_USE_MS = 15 * 60_000;
const TICK_MS = 30_000;
/** how much of a Codex rollout's end is read for its newest rate limits */
const ROLLOUT_TAIL = 64 * 1024;
/** the Antigravity that first answers `/usage` by itself (OpenBot's finding); older ones would send it to the model */
const ANTIGRAVITY_USAGE_MIN = '1.4.1';
/** Antigravity's `/usage` read: its start (~6 s here) and the answer */
const ANTIGRAVITY_TIMEOUT_MS = 60_000;
/** Grok's process for one billing answer */
const GROK_TIMEOUT_MS = 20_000;
/** a custom agent's usage command: at most this often, and this long for its answer */
export const CUSTOM_USAGE_GAP_MS = 5 * 60_000;
const CUSTOM_USAGE_TIMEOUT_MS = 60_000;

/** agents with plan limits, by their base or registry id (`kindOf`) */
const AGENTS = new Set(['claude-code', 'codex', 'opencode', 'grok', 'cursor', 'kimi', 'antigravity-acp']);
/** `antigravity-acp` for a registry agent added under another id too */
const kindOf = (p: { id: string; registry?: { id: string } }): string => (AGENTS.has(providerBase(p.id)) ? providerBase(p.id) : p.registry?.id ?? providerBase(p.id));

interface Entry {
  limits: ProviderLimits;
  /** when a read last started and ended (ms) */
  fetchedAt?: number;
  failedAt?: number;
}
/** `alerted`: the limit alerts already sent (`limitAlerts`' keys), so a restart doesn't send them again */
interface Stored { v: 1; entries: Record<string, ProviderLimits>; alerted?: string[] }
/** `provider-limits-history.json`: `[providerId, windowId, ts, usedPercent]`, oldest first */
interface StoredHistory { v: 1; samples: [string, string, number, number][] }
/** how many sent alerts are remembered (the newest; a window's keys change when it resets) */
const ALERTED_KEPT = 200;

const keyOf = (scope: LoginScope, providerId: string): string => (scope ? `${scope}\u0000${providerId}` : providerId);
const splitKey = (key: string): { scope: LoginScope; providerId: string } => {
  const i = key.indexOf('\u0000');
  return i < 0 ? { scope: '', providerId: key } : { scope: key.slice(0, i), providerId: key.slice(i + 1) };
};

export class LimitsService {
  private entries = new Map<string, Entry>();
  private alerted = new Set<string>();
  private inflight = new Map<string, Promise<void>>();
  private afterTurn = new Map<string, ReturnType<typeof setTimeout>>();
  private lastTurnAt = 0;
  private lastPollAt = 0;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private readonly fetch: LimitsFetch;
  private loaded = false;
  /** how this computer's own logins' windows were used (`addLimitSamples`), oldest first; read from its file on first use */
  private samples: LimitSample[] | null = null;
  /** a person's own server: the polling waits for first use */
  private onFirstUse = false;
  /**
   * Models an agent refused for a usage limit its meters don't show (`holdModel`): each shown as a window of its own
   * until `until`, so the rings, the picker and the backups treat them as used up. Kept in memory only.
   */
  private held = new Map<string, { scope: LoginScope; providerId: string; model: { id: string; name?: string }; until: number; resetsAt?: number; timer: ReturnType<typeof setTimeout> }>();

  constructor(private ctx: CoreCtx) {
    this.fetch = { ...defaultLimitsFetch, ...(ctx.deps.limitsFetch ?? {}) };
  }

  private get file(): string { return join(this.ctx.paths.dataDir, 'provider-limits.json'); }

  private load(): void {
    if (this.loaded) return;
    this.loaded = true;
    try {
      if (!existsSync(this.file)) return;
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as Stored;
      if (raw?.v !== 1 || !raw.entries || typeof raw.entries !== 'object') return;
      for (const [key, limits] of Object.entries(raw.entries)) if (limits && typeof limits === 'object' && Array.isArray(limits.windows)) this.entries.set(key, { limits });
      if (Array.isArray(raw.alerted)) for (const k of raw.alerted.slice(-ALERTED_KEPT)) if (typeof k === 'string') this.alerted.add(k);
    } catch (e) { this.ctx.log.warn('limits: could not read the saved plan limits', errMsg(e)); }
  }

  private save(): void {
    const entries: Record<string, ProviderLimits> = {};
    for (const [k, e] of this.entries) entries[k] = e.limits;
    const alerted = [...this.alerted].slice(-ALERTED_KEPT);
    try { writeFileAtomic(this.file, JSON.stringify({ v: 1, entries, ...(alerted.length ? { alerted } : {}) } satisfies Stored), 0o600); } catch (e) { this.ctx.log.warn('limits: could not save the plan limits', errMsg(e)); }
  }

  private get historyFile(): string { return join(this.ctx.paths.dataDir, 'provider-limits-history.json'); }

  private historyList(): LimitSample[] {
    if (this.samples) return this.samples;
    this.samples = [];
    try {
      if (!existsSync(this.historyFile)) return this.samples;
      const raw = JSON.parse(readFileSync(this.historyFile, 'utf8')) as StoredHistory;
      if (raw?.v !== 1 || !Array.isArray(raw.samples)) return this.samples;
      for (const x of raw.samples) {
        if (Array.isArray(x) && typeof x[0] === 'string' && typeof x[1] === 'string' && typeof x[2] === 'number' && typeof x[3] === 'number') this.samples.push({ providerId: x[0], windowId: x[1], ts: x[2], usedPercent: x[3] });
      }
      this.samples.sort((a, b) => a.ts - b.ts);
    } catch (e) { this.ctx.log.warn('limits: could not read the limit history', errMsg(e)); }
    return this.samples;
  }

  private record(l: ProviderLimits, now = Date.now()): void {
    const samples = this.historyList();
    if (!addLimitSamples(samples, l, now)) return;
    const stored: StoredHistory = { v: 1, samples: samples.map((x) => [x.providerId, x.windowId, x.ts, x.usedPercent]) };
    try { writeFileAtomic(this.historyFile, JSON.stringify(stored), 0o600); } catch (e) { this.ctx.log.warn('limits: could not save the limit history', errMsg(e)); }
  }

  /** how this computer's own logins' windows were used (`providers.limitsHistory`), oldest first; another person's scope has none */
  history(scope: LoginScope, ids?: string[], since?: number): LimitSample[] {
    if (scope) return [];
    return this.historyList().filter((x) => (since === undefined || x.ts >= since) && (!ids || ids.includes(x.providerId)));
  }

  start(): void {
    if (this.ticker) return;
    if (relayReached(this.ctx.deps)) { this.onFirstUse = true; return; }
    this.poll();
  }

  /**
   * Once the agents' sign-ins are known after launch (app.ts): read each signed-in agent's limits, so the rail's rings
   * show within seconds rather than after the first turn or a visit to Usage. The usual gaps hold: an agent read
   * recently, backing off or with fresh numbers isn't read again. A server still waits for its first use.
   */
  readSignedIn(scope: LoginScope = ''): Promise<void> {
    if (this.onFirstUse) return Promise.resolve();
    const signedIn = this.candidates(scope).filter((p) => isAppubotAi(p.id) || p.auth?.state === 'logged_in');
    return Promise.allSettled(signedIn.map((p) => this.refreshOne(scope, p.id, false))).then(() => undefined);
  }

  stop(): void {
    this.onFirstUse = false;
    if (this.ticker) clearInterval(this.ticker);
    this.ticker = null;
    for (const t of this.afterTurn.values()) clearTimeout(t);
    this.afterTurn.clear();
  }

  /** what is known for a scope, without reading anything (the snapshot) */
  /** `held`: include the models held on a limit the meters don't show (`holdModel`) */
  list(scope: LoginScope = '', held = true): ProviderLimits[] {
    this.load();
    const out: ProviderLimits[] = [];
    const ids = new Set(this.candidates(scope).map((p) => p.id));
    for (const [k, e] of this.entries) {
      const { scope: s, providerId } = splitKey(k);
      if (s === scope && ids.has(providerId)) out.push(e.limits);
    }
    // the credit's numbers are always current (they come with every heartbeat)
    const list = out.map((l) => (isAppubotAi(l.providerId) ? this.creditLimits(l.providerId) ?? l : l));
    return held ? this.withHeld(scope, list) : list;
  }

  /** each held model as a used-up window of its own, unless its agent's windows already say it's used up */
  private withHeld(scope: LoginScope, list: ProviderLimits[], now = Date.now()): ProviderLimits[] {
    const out = [...list];
    for (const h of this.held.values()) {
      if (h.scope !== scope || h.until <= now) continue;
      const i = out.findIndex((l) => l.providerId === h.providerId);
      const l = out[i];
      if (l && limitsForModel(l, h.model, now)?.tone === 'out') continue;
      const w = heldWindow(h.model, h.resetsAt);
      if (l) out[i] = { ...l, windows: [...l.windows, w] };
      else out.push({ providerId: h.providerId, status: 'live', windows: [w], updatedAt: now, source: 'live' });
    }
    return out;
  }

  /** A turn on this model was refused for a usage limit the meters don't show: it counts as used up until `until`. */
  holdModel(scope: LoginScope, providerId: string, model: { id: string; name?: string }, until: number, resetsAt?: number): void {
    const key = `${keyOf(scope, providerId)}\u0000${model.id}`;
    clearTimeout(this.held.get(key)?.timer);
    const timer = setTimeout(() => { if (this.held.get(key)?.timer === timer) this.releaseModel(scope, providerId, model.id); }, Math.max(0, until - Date.now()));
    timer.unref?.();
    this.held.set(key, { scope, providerId, model, until, ...(resetsAt ? { resetsAt } : {}), timer });
    if (!scope) this.ctx.bus.emit('providers.limits', this.list(''));
  }

  /** it answered again, or its time passed: no longer held */
  releaseModel(scope: LoginScope, providerId: string, modelId: string): void {
    const key = `${keyOf(scope, providerId)}\u0000${modelId}`;
    const h = this.held.get(key);
    if (!h) return;
    clearTimeout(h.timer);
    this.held.delete(key);
    if (!scope) this.ctx.bus.emit('providers.limits', this.list(''));
  }

  /**
   * `providers.limits`: read again what's stale (or everything, forced), then answer. A `limited` phone gets the
   * windows without the plan's name.
   */
  async request(scope: LoginScope, ids?: string[], refresh?: 'stale' | 'force', limited = false): Promise<{ limits: ProviderLimits[] }> {
    this.used();
    this.load();
    if (refresh) {
      const wanted = this.candidates(scope).filter((p) => !ids || ids.includes(p.id));
      await Promise.allSettled(wanted.map((p) => this.refreshOne(scope, p.id, refresh === 'force')));
    }
    let limits = this.list(scope);
    if (ids) limits = limits.filter((l) => ids.includes(l.providerId));
    if (limited) limits = limits.map(({ plan: _plan, ...rest }) => rest);
    return { limits };
  }

  /** Claude Code's word on its limits, from a running session (the runtime's `rateLimit` op) */
  noteRateLimit(providerId: string, scope: LoginScope, info: ClaudeRateLimitInfo, modelId?: string): void {
    this.used();
    this.load();
    if (providerBase(providerId) !== 'claude-code' || isAppubotAi(providerId)) return;
    const key = keyOf(scope, providerId);
    const prev = this.entries.get(key);
    const next = applyClaudeRateLimit(prev?.limits.status === 'unavailable' ? undefined : prev?.limits, providerId, info, modelId);
    // an answer that said "no plan limits" stays: a live event from an API-key session would be odd, but the CLI knows better
    if (prev?.limits.status === 'unavailable' && !next.windows.length) return;
    this.put(key, { ...prev, limits: next });
  }

  /** a turn on this agent ended: Codex wrote the bucket it used; every agent is read again a little later */
  noteTurnEnd(providerId: string, scope: LoginScope): void {
    this.used();
    this.load();
    this.lastTurnAt = Date.now();
    const provider = this.candidates(scope).find((p) => p.id === providerId);
    if (!provider || isAppubotAi(providerId)) return;
    const key = keyOf(scope, providerId);
    if (providerBase(providerId) === 'codex') void this.readCodexRollout(scope, providerId).catch((e) => this.ctx.log.warn('limits: codex rollout', errMsg(e)));
    const t = this.afterTurn.get(key);
    if (t) clearTimeout(t);
    const timer = setTimeout(() => {
      this.afterTurn.delete(key);
      void this.refreshOne(scope, providerId, false).catch(() => undefined);
    }, AFTER_TURN_MS);
    timer.unref?.();
    this.afterTurn.set(key, timer);
  }

  /* ---------------------------------------------------------------- internals */

  /** a server's first use (an app's request, a bot's turn): the polling starts now */
  private used(): void {
    if (!this.onFirstUse) return;
    this.onFirstUse = false;
    this.poll();
  }

  private poll(): void {
    if (this.ticker) return;
    this.ticker = setInterval(() => this.tick(), TICK_MS);
    this.ticker.unref?.();
  }

  /** the agents whose limits are worth reading: installed and on, of a kind that has plan limits, or AppuBot AI */
  private candidates(scope: LoginScope): Provider[] {
    let list: Provider[] = [];
    try { list = this.ctx.s.providers.list(scope); } catch (e) { this.ctx.log.warn('limits: providers', errMsg(e)); }
    return list.filter((p) => (p.installed && p.enabled !== false && (AGENTS.has(kindOf(p)) || isAppubotAi(p.id) || !!p.usageCommand)));
  }

  /** the home the scope's agents read their files from (a member's own on a team's computer) */
  private homeFor(scope: LoginScope): string {
    return this.ctx.s.logins.homeOf(scope) ?? userHome(this.ctx.deps.homeDir);
  }

  private creditLimits(providerId: string): ProviderLimits | undefined {
    const status = this.ctx.s.credit?.status();
    return status ? limitsFromCredit(providerId, status) : undefined;
  }

  private put(key: string, entry: Entry): void {
    const prev = this.entries.get(key)?.limits;
    const before = JSON.stringify(prev);
    this.entries.set(key, entry);
    if (JSON.stringify(entry.limits) === before) return;
    if (!splitKey(key).scope) { this.record(entry.limits); this.alert(prev, entry.limits); }
    this.save();
    const { scope } = splitKey(key);
    if (!scope) this.ctx.bus.emit('providers.limits', this.list(''));
  }

  /**
   * Tell the person when an agent's window passes 80% or 95% used, and (when asked for) when a used-up one is back:
   * once per window until it resets, remembered across restarts. One that is switched off is still remembered as
   * sent, so switching it on later doesn't bring old ones.
   */
  private alert(prev: ProviderLimits | undefined, next: ProviderLimits): void {
    const alerts = limitAlerts(prev, next, this.alerted);
    if (!alerts.length) return;
    let on = { limits: true, limitBack: false };
    try { const n = this.ctx.s.settings.get().notifications; on = { limits: n.limits !== false, limitBack: !!n.limitBack }; } catch { /* settings not read yet: the defaults */ }
    const providers = this.ctx.s.providers.list('');
    const p = providers.find((x) => x.id === next.providerId);
    const agent = p ? agentDisplayName(p, providers) : next.providerId;
    for (const a of alerts) {
      for (const k of a.keys) this.alerted.add(k);
      if (a.kind === 'used' && on.limits) {
        const body = runsOutText(a.window, Date.now(), this.history('', [next.providerId]).filter((x) => x.windowId === a.window.id)) || resetText(a.window.resetsAt);
        this.ctx.s.notifications.notify({ title: t('main.limits.alert.used', { agent, percent: a.percent!, window: a.window.label }), ...(body ? { body } : {}), level: a.percent! >= 95 ? 'error' : 'warning' });
      } else if (a.kind === 'back' && on.limitBack) {
        this.ctx.s.notifications.notify({ title: t('main.limits.alert.back', { agent, window: a.window.label }), level: 'success' });
      }
    }
  }

  private async tick(): Promise<void> {
    const now = Date.now();
    const inUse = !!this.ctx.deps.isAppFocused?.() || now - this.lastTurnAt < IN_USE_MS;
    const poll = inUse && now - this.lastPollAt >= POLL_MS;
    if (poll) this.lastPollAt = now;
    for (const [key, e] of this.entries) {
      const { scope, providerId } = splitKey(key);
      if (isAppubotAi(providerId)) continue;
      // a window reset while nobody looked: its numbers refilled, so read them soon after
      const reset = e.limits.windows.some((w) => w.resetsAt && w.resetsAt + AFTER_RESET_MS <= now && w.resetsAt + AFTER_RESET_MS + TICK_MS > now);
      const stale = now - e.limits.updatedAt > STALE_MS;
      if ((reset && inUse) || (poll && stale)) void this.refreshOne(scope, providerId, false).catch(() => undefined);
    }
    // an agent signed in since launch, never read yet: read with the rest
    if (poll) for (const p of this.candidates('')) if (!this.entries.has(keyOf('', p.id)) && p.auth?.state === 'logged_in') void this.refreshOne('', p.id, false).catch(() => undefined);
  }

  /** read one agent's limits unless read recently or backing off; never two reads of the same agent at once */
  private refreshOne(scope: LoginScope, providerId: string, force: boolean): Promise<void> {
    const key = keyOf(scope, providerId);
    const running = this.inflight.get(key);
    if (running) return running;
    const e = this.entries.get(key);
    const now = Date.now();
    if (isAppubotAi(providerId)) {
      const l = this.creditLimits(providerId);
      if (l) this.put(key, { limits: l, fetchedAt: now });
      return Promise.resolve();
    }
    if (!force) {
      if (e?.fetchedAt && now - e.fetchedAt < MIN_GAP_MS) return Promise.resolve();
      if (e?.failedAt && now - e.failedAt < BACKOFF_MS) return Promise.resolve();
      if (e && now - e.limits.updatedAt < STALE_MS && e.limits.status === 'ok') return Promise.resolve();
    } else if (e?.fetchedAt && now - e.fetchedAt < FORCE_GAP_MS) return Promise.resolve();
    const p = this.read(scope, providerId).finally(() => { if (this.inflight.get(key) === p) this.inflight.delete(key); });
    this.inflight.set(key, p);
    return p;
  }

  private async read(scope: LoginScope, providerId: string): Promise<void> {
    const key = keyOf(scope, providerId);
    const prev = this.entries.get(key);
    const startedAt = Date.now();
    const fail = (message: string) => {
      this.ctx.log.warn(`limits: ${providerId}: ${message}`);
      const kept = prev?.limits.windows.length ? prev.limits : undefined;
      this.put(key, { limits: { ...(kept ?? { providerId, windows: [], source: 'none' as const }), status: kept ? 'error' as const : 'error' as const, message, updatedAt: kept?.updatedAt ?? startedAt }, fetchedAt: startedAt, failedAt: Date.now() });
    };
    try {
      const provider = this.ctx.s.providers.list(scope).find((p) => p.id === providerId);
      if (provider?.auth?.state === 'logged_out') {
        this.put(key, { limits: { providerId, status: 'signed_out', windows: [], updatedAt: Date.now(), source: 'none' }, fetchedAt: startedAt });
        return;
      }
      const spec = this.ctx.runtime.getProviders().find((s) => s.id === providerId);
      if (!spec) return fail(t('main.limits.notSetUp'));
      const base = kindOf(spec);
      const env = await this.envFor(spec, scope);
      const cwd = this.probeDir(scope);
      mkdirSync(cwd, { recursive: true });
      const runAs = this.ctx.s.logins.loginEnv(scope).runAs ? { runAs: this.ctx.s.logins.loginEnv(scope).runAs } : {};
      const now = () => Date.now();
      const unavailable = (message: string, source: ProviderLimits['source']) => this.put(key, { limits: { providerId, status: 'unavailable', message, windows: [], updatedAt: now(), source }, fetchedAt: startedAt });
      const webFetch = this.ctx.deps.fetch ?? fetch;
      if (spec.usageCommand && !spec.builtin && !spec.registry) {
        // a custom agent's own usage command: asked at most every 5 minutes, its answer shown as it is
        if (prev?.fetchedAt && startedAt - prev.fetchedAt < CUSTOM_USAGE_GAP_MS) return;
        const answer = (await this.sidePrompt(providerId, scope, spec.usageCommand, CUSTOM_USAGE_TIMEOUT_MS)).trim();
        if (!answer) return fail(t('main.limits.noNumbers', { name: spec.name }));
        this.put(key, { limits: { providerId, status: 'ok', windows: [], text: answer.slice(0, USAGE_TEXT_MAX), updatedAt: now(), source: 'none' }, fetchedAt: startedAt });
        return;
      }
      if (base === 'claude-code') {
        const cli = await adapterCli(spec, env);
        if (!cli) return fail(t('main.limits.notInstalled', { name: 'Claude Code' }));
        const res = await this.fetch.claude({ cli, env, cwd, ...runAs });
        let limits = limitsFromClaudeUsage(providerId, res, now());
        if (limits.status === 'unavailable') {
          // a long-lived token (`claude setup-token`) can't read the plan's numbers; what its sessions say still counts
          const live = prev?.limits.windows.length && prev.limits.source === 'live' ? prev.limits : undefined;
          limits = live
            ? { ...live, status: 'live', message: t('main.limits.fromSessions') }
            : { ...limits, message: provider?.auth?.plan === 'API key' ? t('main.limits.ownKey') : t('main.limits.noPlan') };
        } else if (!limits.plan && provider?.auth?.plan && provider.auth.plan !== 'API key') limits.plan = provider.auth.plan;
        this.put(key, { limits, fetchedAt: startedAt });
        return;
      }
      if (base === 'codex') {
        const cli = await adapterCli(spec, env);
        if (!cli) return fail(t('main.limits.notInstalled', { name: 'Codex' }));
        const res = await this.fetch.codex({ cli, env, cwd, ...runAs });
        const limits = limitsFromCodex(providerId, res, now());
        if (!limits.windows.length) return fail(t('main.limits.noNumbers', { name: 'Codex' }));
        this.put(key, { limits, fetchedAt: startedAt });
        return;
      }
      if (base === 'opencode') {
        const res = await this.fetch.opencodeGo({ env, homeDir: this.homeFor(scope), fetch: webFetch });
        if (!res || res.status === 403) return unavailable(res ? t('main.limits.noOpenCodeGo') : t('main.limits.ownProviders'), 'opencode-go');
        if (res.status === 401) return fail(t('main.limits.openCodeExpired'));
        if (res.status < 200 || res.status >= 300) return fail(t('main.limits.answered', { name: 'OpenCode Go', status: res.status }));
        const limits = limitsFromOpenCodeGo(providerId, res.body, now());
        if (!limits.windows.length) return fail(t('main.limits.noNumbers', { name: 'OpenCode Go' }));
        this.put(key, { limits, fetchedAt: startedAt });
        return;
      }
      if (base === 'grok') {
        // an API key (`XAI_API_KEY`) pays as it goes: Grok's billing has no period for it
        if (provider?.auth?.plan === 'API key' || env.XAI_API_KEY?.trim()) return unavailable(t('main.limits.ownKey'), 'grok');
        const res = await this.fetch.grok({ ext: (method, params) => this.ctx.runtime.extMethod(providerId, method, params, { timeoutMs: GROK_TIMEOUT_MS, login: this.ctx.s.logins.loginEnv(scope) }) });
        const limits = limitsFromGrok(providerId, res, now());
        if (!limits.windows.length) return unavailable(t('main.limits.noPlan'), 'grok');
        this.put(key, { limits, fetchedAt: startedAt });
        return;
      }
      if (base === 'cursor') {
        const res = await this.fetch.cursor({ env, homeDir: this.homeFor(scope), fetch: webFetch, keychain: !scope });
        if (!res.ok) return res.reason === 'none' ? unavailable(t('main.limits.notSignedIn', { name: 'Cursor' }), 'cursor') : fail(t('main.limits.cursorRefused'));
        const limits = limitsFromCursor(providerId, res.value.usage, res.value.planInfo, now());
        if (!limits.windows.length) return fail(t('main.limits.noNumbers', { name: 'Cursor' }));
        this.put(key, { limits, fetchedAt: startedAt });
        return;
      }
      if (base === 'kimi') {
        const res = await this.fetch.kimi({ env, homeDir: this.homeFor(scope), fetch: webFetch });
        if (!res.ok) return res.reason === 'none' ? unavailable(t('main.limits.notSignedIn', { name: 'Kimi Code' }), 'kimi') : unavailable(t('main.limits.noKimiPlan'), 'kimi');
        const limits = limitsFromKimi(providerId, res.value, now());
        if (!limits.windows.length) return fail(t('main.limits.noNumbers', { name: 'Kimi' }));
        this.put(key, { limits, fetchedAt: startedAt });
        return;
      }
      if (base === 'antigravity-acp') {
        const version = spec.registry?.version ?? provider?.version;
        if (!version) return unavailable(t('main.limits.antigravityVersion'), 'antigravity');
        if (compareVersions(version, ANTIGRAVITY_USAGE_MIN) < 0) return unavailable(t('main.limits.antigravityTooOld', { min: ANTIGRAVITY_USAGE_MIN, version }), 'antigravity');
        const answer = await this.fetch.antigravity({ prompt: (text) => this.sidePrompt(providerId, scope, text, ANTIGRAVITY_TIMEOUT_MS) });
        const limits = limitsFromAntigravity(providerId, answer, now());
        if (limits.status === 'error') return fail(limits.message ?? t('main.limits.antigravityNoQuota'));
        this.put(key, { limits, fetchedAt: startedAt });
        return;
      }
    } catch (e) {
      fail(errMsg(e));
    }
  }

  /**
   * One prompt in a session of the agent's own (in `agent-probe`, no chat, no bridge: `ChatService.listenSession`
   * gets its text, its permission requests are refused), closed after the answer: Antigravity's `/usage`.
   */
  /** where an agent asked about its limits runs: a person run as their own OS user, in their home */
  private probeDir(scope: LoginScope): string {
    const home = this.ctx.s.logins.userOf(scope)?.home;
    return home ? join(home, '.appubot', 'agent-probe') : join(this.ctx.paths.dataDir, 'agent-probe');
  }

  private async sidePrompt(providerId: string, scope: LoginScope, text: string, timeoutMs: number): Promise<string> {
    const cwd = this.probeDir(scope);
    mkdirSync(cwd, { recursive: true });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error('the agent took too long to answer')), timeoutMs); });
    late.catch(() => undefined);
    const opening = this.ctx.runtime.createSession({ providerId, cwd, ...this.ctx.s.logins.loginEnv(scope) });
    let info: SessionInfo | undefined;
    try {
      info = await Promise.race([opening, late]);
      let answer = '';
      let part = -1;
      const off = this.ctx.s.chat.listenSession(info.id, (op: TurnOp) => {
        if (op.op !== 'delta' || op.partType !== 'text') return;
        if (part !== op.partIndex && answer) answer += '\n';
        part = op.partIndex;
        answer += op.delta;
      });
      try {
        await Promise.race([this.ctx.runtime.prompt(info.id, [{ type: 'text', text }]), late]);
      } finally { off(); }
      return answer;
    } finally {
      clearTimeout(timer);
      // a session that opens after the wait gave up is closed all the same
      void opening.then((s) => this.ctx.runtime.closeSession(s.id).catch(() => undefined), () => undefined);
    }
  }

  /** the agent's environment as its sessions get it: its profile folder, its saved keys and the scope's home */
  private async envFor(spec: ProviderSpec, scope: LoginScope): Promise<NodeJS.ProcessEnv> {
    const base = this.ctx.deps.homeDir ? { PATH: process.env.PATH, HOME: this.ctx.deps.homeDir } : process.env;
    const env = mergeEnv([withPath(base, await getPathString()), spec.env, this.ctx.s.providers.secretEnv(spec.id, scope)]);
    const home = this.ctx.s.logins.homeOf(scope);
    if (!home) return env;
    const own = applyLoginHome(env, home, Object.values(PROFILE_HOME_ENV), !!spec.profile);
    return this.ctx.s.logins.userOf(scope) ? userEnv(own, home) : own;
  }

  /** the folder of Codex rollouts for an agent in a scope (`<CODEX_HOME>/sessions`) */
  private codexSessionsDir(spec: ProviderSpec, scope: LoginScope): string {
    const home = this.ctx.s.logins.homeOf(scope) ?? userHome(this.ctx.deps.homeDir);
    const codexHome = spec.env[PROFILE_HOME_ENV.codex!] || (this.ctx.deps.homeDir ? undefined : process.env[PROFILE_HOME_ENV.codex!]) || join(home, '.codex');
    return join(codexHome, 'sessions');
  }

  /** Codex writes the limits of the bucket a turn used into its rollout: the newest file's last such line */
  private async readCodexRollout(scope: LoginScope, providerId: string): Promise<void> {
    const spec = this.ctx.runtime.getProviders().find((s) => s.id === providerId);
    if (!spec) return;
    const file = await newestRollout(this.codexSessionsDir(spec, scope));
    if (!file) return;
    const payload = await lastRateLimitsLine(file);
    if (!payload) return;
    const key = keyOf(scope, providerId);
    const prev = this.entries.get(key);
    this.put(key, { ...prev, limits: applyCodexRateLimits(prev?.limits, providerId, payload) });
  }
}

/** the rollout written last: `sessions/<year>/<month>/<day>/*.jsonl`, the newest day's newest file */
export async function newestRollout(sessionsDir: string): Promise<string | undefined> {
  const latestDir = async (dir: string): Promise<string | undefined> => {
    let names: string[];
    try { names = (await readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory() && /^\d+$/.test(e.name)).map((e) => e.name); } catch { return undefined; }
    return names.sort((a, b) => Number(b) - Number(a))[0];
  };
  // the newest day folder that has a rollout (today's may not exist yet)
  const year = await latestDir(sessionsDir);
  if (!year) return undefined;
  for (const y of [year]) {
    const month = await latestDir(join(sessionsDir, y));
    if (!month) continue;
    const day = await latestDir(join(sessionsDir, y, month));
    if (!day) continue;
    const dir = join(sessionsDir, y, month, day);
    let files: string[];
    try { files = (await readdir(dir)).filter((f) => f.endsWith('.jsonl')); } catch { continue; }
    let best: { path: string; mtime: number } | undefined;
    for (const f of files) {
      const path = join(dir, f);
      try { const st = await stat(path); if (!best || st.mtimeMs > best.mtime) best = { path, mtime: st.mtimeMs }; } catch { /* gone */ }
    }
    if (best) return best.path;
  }
  return undefined;
}

/** the last `token_count` line of a rollout that carries `rate_limits`, read from its tail */
export async function lastRateLimitsLine(path: string): Promise<unknown> {
  const fh = await open(path, 'r');
  try {
    const { size } = await fh.stat();
    const start = Math.max(0, size - ROLLOUT_TAIL);
    const buf = Buffer.alloc(size - start);
    await fh.read(buf, 0, buf.length, start);
    const lines = buf.toString('utf8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i]!;
      if (!line.includes('"rate_limits"')) continue;
      const payload = codexRateLimitsOf(line);
      if (payload) return payload;
    }
    return null;
  } finally {
    await fh.close();
  }
}
