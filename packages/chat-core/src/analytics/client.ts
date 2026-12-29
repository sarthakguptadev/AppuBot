/**
 * The analytics client the apps share (desktop main, cloud computers, the web app, the phone): typed `track` over the
 * catalog, sent to Databuddy's events API with the public Client ID (no secret ships in an app). One anonymous id per
 * install, and once signed in the account id as the profile, so the same person is one profile on every device; the
 * paying account rides on each event as the account group (`group_account`). Also the daily rollups (`usage_daily`,
 * `feature_used`), the first finished task, and errors for Databuddy's error tracking. Analytics is always on and
 * cookieless: a build without a Client ID (development, tests, clones) sends nothing. Platform code gives it storage
 * and fetch.
 */
import {
  ACCOUNT_GROUP, type AnalyticsAgent, type AnalyticsApp, type AnalyticsEvent, type AnalyticsFeature, type EventProps,
  type ProfileTraits, cleanEvent, cleanProfileTraits, cleanValue, isMoneyEvent, utcDay,
} from './catalog';
import { DATABUDDY } from '@appubot/protocol';
import { errorReport } from './exceptions';

/** Databuddy's ingestion host (events, errors, identify) */
export const DATABUDDY_BASKET: string = DATABUDDY.basket;

/** one event as Databuddy's `/track` takes it */
export interface TrackItem {
  eventId: string;
  name: string;
  timestamp: number;
  properties: Record<string, string | number | boolean>;
  websiteId: string;
  anonymousId: string;
  profileId?: string;
  source: AnalyticsApp;
  anonymizeVisitorIds: false;
}

/** one error as Databuddy's `/errors` takes it */
export interface ErrorItem {
  eventId: string;
  timestamp: number;
  websiteId: string;
  anonymousId: string;
  message: string;
  errorType: string;
  stack?: string;
  filename?: string;
  lineno?: number;
  colno?: number;
}

/**
 * What the client keeps: `id` this install's anonymous id, `account` the signed-in account (the profile), `group`
 * the paying account, `opened` the install's first open was queued, `daily` the rollups, `first_task` the
 * profiles whose first finished task was sent, `queue` the events not sent yet (with `keepQueue`).
 */
export type AnalyticsKey = 'id' | 'account' | 'group' | 'opened' | 'daily' | 'first_task' | 'queue';

/**
 * Where the web app (appu.bot/app) keeps each key in its browser's localStorage. The site shares that origin and
 * reads `account` to identify its own tracker as the signed-in person.
 */
export const webAnalyticsKey = (k: AnalyticsKey): string => `appubot:analytics:${k}`;

export interface AnalyticsStorage {
  get(key: AnalyticsKey): string | null | undefined;
  set(key: AnalyticsKey, value: string): void;
  remove(key: AnalyticsKey): void;
}

export type AnalyticsFetch = (url: string, init: { method: 'POST'; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number }>;

export interface AnalyticsClientOptions {
  /** Databuddy's public Client ID; none: nothing is ever sent */
  clientId: string | undefined;
  /** Databuddy's ingestion host, without a trailing slash */
  apiUrl?: string;
  /** sent as each event's `source` */
  app: AnalyticsApp;
  storage: AnalyticsStorage;
  fetch?: AnalyticsFetch;
  newId?: () => string;
  now?: () => number;
  flushEveryMs?: number;
  flushAt?: number;
  maxQueue?: number;
  /**
   * Keep the events not sent yet in `storage` (`queue`) until Databuddy has them, and send them at the next start:
   * for apps whose JavaScript can stop at any moment (the phone starts over on each update it puts on, and the OS ends
   * it in the background).
   */
  keepQueue?: boolean;
  log?: (message: string, detail?: unknown) => void;
}

/** what a finished task was: one bot turn that answered a request */
export interface TaskDone { agent: AnalyticsAgent; usedComputer: boolean; success: boolean; seconds: number; steps: number }

/** a model's use to add to today's `usage_daily` */
export interface UsageCount { model: string; agent: AnalyticsAgent; messages?: number; inputTokens?: number; outputTokens?: number }

/** the rollups as kept: today's features sent, and the message and token counts of each day not sent yet */
interface Daily {
  /** the day `features` are for, and each `profile\tfeature` sent that day */
  day: string;
  features: string[];
  /** day → `profile\tmodel\tagent` → [messages, input tokens, output tokens]; '' profile: not signed in */
  usage: Record<string, Record<string, [number, number, number]>>;
}

const TICK_MS = 60_000;
const MAX_FIRST_TASKS = 20;

const uuid = (): string => {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
};

const ACCOUNT_ID = /^[\w.:-]{1,128}$/;

export class AnalyticsClient {
  private queue: TrackItem[] = [];
  private errors: ErrorItem[] = [];
  private sending: Promise<void> | null = null;
  /** the batch being sent right now: still kept (`keepQueue`) until Databuddy has it */
  private inFlight: TrackItem[] = [];
  private restored = false;
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private readonly apiUrl: string;

  constructor(private readonly o: AnalyticsClientOptions) {
    this.apiUrl = (o.apiUrl ?? DATABUDDY_BASKET).replace(/\/+$/, '');
  }

  private now(): number { return this.o.now?.() ?? Date.now(); }
  private newId(): string { return (this.o.newId ?? uuid)(); }

  /** sending is possible: a build with a Client ID */
  get on(): boolean { return !!this.o.clientId; }

  /** this install's anonymous id (made on first use) */
  get anonymousId(): string {
    let id = this.o.storage.get('id');
    if (!id) {
      id = this.newId();
      this.o.storage.set('id', id);
    }
    return id;
  }

  /** the signed-in account the events are about, else null */
  get profileId(): string | null { return this.o.storage.get('account') || null; }

  /** the paying account the events belong to (the account group), else null */
  get group(): string | null { return this.o.storage.get('group') || null; }

  /**
   * Starts the timers and sends what is due at once: what an earlier run kept (`keepQueue`), `app_first_open` once
   * per install (`first`, the platform and version), and the rollups of days that ended.
   */
  start(first?: EventProps<'app_first_open'>): void {
    if (!this.on) return;
    this.restoreQueue();
    if (first && !this.o.storage.get('opened')) {
      this.track('app_first_open', first, { eventId: `app_first_open:${this.anonymousId}` });
      this.o.storage.set('opened', '1');
    }
    this.rollover();
    this.flushTimer ??= setInterval(() => { void this.flush(); }, this.o.flushEveryMs ?? 30_000);
    this.tickTimer ??= setInterval(() => this.rollover(), TICK_MS);
    (this.flushTimer as { unref?: () => void }).unref?.();
    (this.tickTimer as { unref?: () => void }).unref?.();
    if (this.queue.length) void this.flush();
  }

  /** what an earlier run kept and never sent, ahead of this run's events */
  private restoreQueue(): void {
    if (!this.o.keepQueue || this.restored) return;
    this.restored = true;
    let kept: unknown;
    try { kept = JSON.parse(this.o.storage.get('queue') ?? '[]'); } catch { kept = []; }
    const have = new Set(this.queue.map((e) => e.eventId));
    const earlier = (Array.isArray(kept) ? kept : []).filter((e): e is TrackItem => {
      const t = e as Partial<TrackItem> | null;
      return !!t && typeof t.eventId === 'string' && typeof t.name === 'string' && t.websiteId === this.o.clientId && !have.has(t.eventId);
    });
    this.queue.unshift(...earlier);
    this.trimQueue();
    this.saveQueue();
  }

  private trimQueue(): void {
    const max = this.o.maxQueue ?? 500;
    if (this.queue.length > max) this.queue.splice(0, this.queue.length - max);
  }

  /** keeps what is not sent yet (`keepQueue`): the batch on its way and the queue */
  private saveQueue(): void {
    if (!this.o.keepQueue) return;
    try {
      const all = [...this.inFlight, ...this.queue];
      if (all.length) this.o.storage.set('queue', JSON.stringify(all));
      else this.o.storage.remove('queue');
    } catch (e) { this.o.log?.('keeping analytics failed', e); }
  }

  /** one catalog event; anything outside the catalog, and money events (the backend's alone), never leave */
  track<E extends AnalyticsEvent>(event: E, props?: EventProps<E>, opts: { eventId?: string; timestamp?: number } = {}): void {
    if (isMoneyEvent(event)) return;
    const clean = cleanEvent(event, props as Record<string, unknown> | undefined);
    if (!clean) return;
    this.push(event, clean, { profileId: this.profileId, ...opts });
  }

  /**
   * Signed in: the account id becomes the profile on every event from here on (linked to this install's anonymous
   * id), and `group` the paying account (a team member's team; else their own). `traits` go on the profile. Another
   * account signing in where one was starts a new anonymous id first, as a sign-out does.
   */
  identify(accountId: string, o: { group?: string | null; traits?: ProfileTraits } = {}): void {
    if (!ACCOUNT_ID.test(accountId)) return;
    const was = this.profileId;
    if (was && was !== accountId) this.newVisitor();
    this.o.storage.set('account', accountId);
    this.setGroup(o.group === undefined ? accountId : o.group);
    const traits = cleanProfileTraits(o.traits as Record<string, unknown> | undefined);
    if (was === accountId && !Object.keys(traits).length) return;
    void this.identified({
      websiteId: this.o.clientId, profileId: accountId, anonymousId: this.anonymousId, anonymizeVisitorIds: false,
      ...(Object.keys(traits).length ? { traits } : {}),
    });
  }

  /** one that couldn't be sent is let go: nothing of the app waits on it */
  private identified(body: Record<string, unknown>): Promise<unknown> { return this.post('/identify', 'client_id', body).catch(() => undefined); }

  /** traits on the signed-in profile (the onboarding's "Where did you hear about AppuBot?") */
  setTraits(traits: ProfileTraits): void {
    const profile = this.profileId;
    const clean = cleanProfileTraits(traits as Record<string, unknown>);
    if (!profile || !Object.keys(clean).length) return;
    void this.identified({ websiteId: this.o.clientId, profileId: profile, anonymousId: this.anonymousId, anonymizeVisitorIds: false, traits: clean });
  }

  /** the paying account each event belongs to; null: none */
  setGroup(key: string | null): void {
    if (key && ACCOUNT_ID.test(key)) this.o.storage.set('group', key);
    else this.o.storage.remove('group');
  }

  /**
   * Signed out: events are anonymous again, under a new anonymous id when someone was signed in, so the next person
   * on this device is never linked to the last one.
   */
  signOut(): void {
    if (this.profileId) this.newVisitor();
    this.o.storage.remove('account');
    this.o.storage.remove('group');
  }

  /** the next event starts a new anonymous id */
  private newVisitor(): void { this.o.storage.remove('id'); }

  private readDaily(): Daily {
    try {
      const d = JSON.parse(this.o.storage.get('daily') ?? '') as Partial<Daily>;
      if (d && typeof d.day === 'string' && Array.isArray(d.features) && d.usage && typeof d.usage === 'object') return d as Daily;
    } catch { /* none yet, or unreadable: start again */ }
    return { day: utcDay(this.now()), features: [], usage: {} };
  }

  private writeDaily(d: Daily): void { this.o.storage.set('daily', JSON.stringify(d)); }

  /** a feature used: `feature_used` at most once per feature, account and UTC day */
  featureUsed(feature: AnalyticsFeature): void {
    if (!this.on || !cleanEvent('feature_used', { feature })?.feature) return;
    const day = utcDay(this.now());
    const d = this.readDaily();
    if (d.day !== day) { d.day = day; d.features = []; }
    const who = this.profileId ?? '';
    const key = `${who}\t${feature}`;
    if (d.features.includes(key)) return;
    d.features.push(key);
    this.writeDaily(d);
    this.track('feature_used', { feature }, { eventId: `feature_used:${day}:${who || this.anonymousId}:${feature}` });
  }

  /** messages and tokens to add to today's `usage_daily` for this model (sent once the UTC day ends) */
  countUsage(u: UsageCount): void {
    if (!this.on) return;
    const model = cleanValue('model', u.model);
    if (typeof model !== 'string') return;
    const agent = (cleanEvent('usage_daily', { agent: u.agent })?.agent as string | undefined) ?? 'other';
    const n = (v: number | undefined) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
    const d = this.readDaily();
    const day = utcDay(this.now());
    const key = `${this.profileId ?? ''}\t${model}\t${agent}`;
    const row = ((d.usage[day] ??= {})[key] ??= [0, 0, 0]);
    row[0] += n(u.messages);
    row[1] += n(u.inputTokens);
    row[2] += n(u.outputTokens);
    this.writeDaily(d);
  }

  /** sends `usage_daily` for every day that has ended: one per model and account, stamped at the day's end */
  rollover(): void {
    if (!this.on) return;
    const today = utcDay(this.now());
    const d = this.readDaily();
    const ended = Object.keys(d.usage).filter((day) => day < today).sort();
    if (!ended.length) return;
    for (const day of ended) {
      for (const [key, [messages, input, output]] of Object.entries(d.usage[day]!)) {
        const [profile, model, agent] = key.split('\t') as [string, string, string];
        if (!messages && !input && !output) continue;
        const clean = cleanEvent('usage_daily', { model, agent, messages, input_tokens: input, output_tokens: output });
        if (!clean) continue;
        this.push('usage_daily', clean, {
          profileId: profile || null,
          group: profile && profile === this.profileId ? this.group : null,
          timestamp: Date.parse(`${day}T23:59:59.999Z`),
          eventId: `usage_daily:${day}:${profile || '-'}:${model}:${agent}:${this.anonymousId}`,
        });
      }
      delete d.usage[day];
    }
    this.writeDaily(d);
  }

  /** a bot finished a task: `task_finished`, and the profile's first successful one as `first_task_done` */
  taskFinished(t: TaskDone): void {
    this.track('task_finished', { agent: t.agent, used_computer: t.usedComputer, success: t.success, seconds: t.seconds, steps: t.steps });
    if (!t.success || !this.on) return;
    const who = this.profileId ?? `anon:${this.anonymousId}`;
    let done: string[] = [];
    try { done = JSON.parse(this.o.storage.get('first_task') ?? '[]') as string[]; } catch { /* unreadable */ }
    if (!Array.isArray(done)) done = [];
    if (done.includes(who)) return;
    this.o.storage.set('first_task', JSON.stringify([...done, who].slice(-MAX_FIRST_TASKS)));
    this.track('first_task_done', { agent: t.agent, used_computer: t.usedComputer, seconds: t.seconds }, { eventId: `first_task_done:${who}` });
  }

  /** an error, scrubbed of anything personal, for Databuddy's error tracking */
  captureException(error: unknown): void {
    if (!this.on) return;
    const report = errorReport(error);
    if (!report) return;
    this.errors.push({ eventId: this.newId(), timestamp: this.now(), websiteId: this.o.clientId!, anonymousId: this.anonymousId, ...report });
    if (this.errors.length > 50) this.errors.splice(0, this.errors.length - 50);
    if (this.errors.length >= 10) void this.flush();
  }

  private push(name: string, properties: Record<string, string | number | boolean>, o: { profileId: string | null; group?: string | null; eventId?: string; timestamp?: number }): void {
    if (!this.on) return;
    const group = o.group === undefined ? this.group : o.group;
    this.restoreQueue();
    const item: TrackItem = {
      eventId: o.eventId ?? this.newId(),
      name,
      timestamp: o.timestamp ?? this.now(),
      properties: { ...properties, ...(group ? { [`group_${ACCOUNT_GROUP}`]: group } : {}) },
      websiteId: this.o.clientId!,
      anonymousId: this.anonymousId,
      ...(o.profileId ? { profileId: o.profileId } : {}),
      source: this.o.app,
      anonymizeVisitorIds: false,
    };
    this.queue.push(item);
    this.trimQueue();
    this.saveQueue();
    if (this.queue.length >= (this.o.flushAt ?? 20)) void this.flush();
  }

  /** what waits right now (tests and the quit path read it) */
  pending(): readonly TrackItem[] { return this.queue; }
  pendingErrors(): readonly ErrorItem[] { return this.errors; }

  private async post(path: string, param: 'website_id' | 'client_id', body: unknown): Promise<void> {
    const send = this.o.fetch ?? (globalThis.fetch as unknown as AnalyticsFetch | undefined);
    if (!this.on || !send) return;
    const timeout = (AbortSignal as { timeout?: (ms: number) => AbortSignal }).timeout?.(10_000);
    const res = await send(`${this.apiUrl}${path}?${param}=${encodeURIComponent(this.o.clientId!)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      ...(timeout ? { signal: timeout } : {}),
    }).catch((e: unknown) => { this.o.log?.('sending analytics failed', e); return null; });
    if (res && !res.ok) this.o.log?.('sending analytics failed', `HTTP ${res.status}`);
    if (!res?.ok) throw new Error('not sent');
  }

  /** sends what waits (after the send under way, if any); on failure it is kept for the next try */
  flush(): Promise<void> {
    if (!this.on) return Promise.resolve();
    if (this.sending) return this.sending.then(() => (this.queue.length || this.errors.length ? this.flush() : undefined));
    if (!this.queue.length && !this.errors.length) return Promise.resolve();
    this.sending = (async () => {
      const batch = this.queue.splice(0);
      const errors = this.errors.splice(0);
      const max = this.o.maxQueue ?? 500;
      if (batch.length) {
        this.inFlight = batch;
        try {
          await this.post('/track', 'website_id', batch);
        } catch {
          const room = max - this.queue.length;
          if (room > 0) this.queue.unshift(...batch.slice(-room));
        }
        this.inFlight = [];
        this.saveQueue();
      }
      if (errors.length) {
        try { await this.post('/errors', 'client_id', errors); } catch { this.errors.unshift(...errors.slice(-(50 - this.errors.length))); }
      }
    })().finally(() => { this.sending = null; });
    return this.sending;
  }

  /** on quit: the last events, never holding the quit up for more than `waitMs` */
  async stop(waitMs = 2000): Promise<void> {
    if (this.flushTimer) clearInterval(this.flushTimer);
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.flushTimer = this.tickTimer = null;
    await Promise.race([this.flush(), new Promise((r) => setTimeout(r, waitMs))]);
  }
}
