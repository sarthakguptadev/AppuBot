/**
 * Dev-only in-memory gateway (VITE_APPUBOT_MOCK=1). Mimics @appubot/client's GatewayClient:
 * connect() → 'connecting' → 'connected' + `hello` (snapshot) through onAny; events carry an
 * incrementing seq; `call` resolves after a little artificial latency.
 *
 * URL switches: ?onboarding=1 (first-run setup: Accessibility, Screen Recording and notifications not given yet; add
 *               &step=welcome|agents|permissions|pair|follow|done to open a step, &perms=granted to start granted)
 *               ?theme=dark|light  ?voice=ready|off (speech models downloaded / unsupported)  ?live=off|old (Codex signed out / too old for live calls)  ?panel=skills|memory|routines|files|computer (computer: with ?screen=asleep|waking|connecting|live|reconnecting|paused|unreachable)  ?page=apps|connected (the Connect apps popup, or its connected apps)
 *               ?settings=providers (or any Settings section)
 *               ?bot=bot_ledger (another bot than Appu)   ?approval=0|purchase   ?forms=1 (a form and a Vault card)   ?apps=onboarding|none|one|many|accounts (signed out of Composio, nothing connected, one Gmail, fifteen connected, apps with several accounts)
 *               ?unread=1 (Ledger pinned, its GSTR-1 reply not seen yet: the tile's blue dot, the chat's NEW line)
 *               ?threadlist=1 (Appu in the list with more threads: two unread, one waiting on you)
 *               ?editor=1 (the bot's side panel open on Details, where it is set up)
 *               ?botscreens=1 (your AppuBot computer's bots with screens of their own: a bot's Computer tab opens its own)
 *               ?characters=off|fail|worn (a computer without characters / Generate failing / Ledger wearing one)
 *               ?fail=skills.list,files.list (those calls refused, as a computer that can't read them)  ?computeruse=off (Settings › Computer use › Allow off)
 *               ?cloud=signed-out|no-plan|sold-out|provisioning|running|asleep|waking|on-hold|past-due|ending|scheduled|export-only|failed|suspended
 *               (AppuBot Cloud's account, dev/mockCloud.ts; &on=cloud starts on the cloud computer's bots, &catalog=0 hides the plans' prices,
 *               &teamcloud=<state> puts the team's shared computer in that state; teams: team-admin|team-member|team-invite|personal-team,
 *               &signedinto=<state> is where a sign-in lands (personal-team: a returning account with two computers),
 *               &billing=y opens the paywall on yearly, &members=<n> a team's plan cards for n people,
 *               &needs=cloud|team|local a bot starts waiting on that computer just after launch: the rail's dot on a computer off screen)
 */
import { APPUBOT_AI_NAME, APPUBOT_AI_PROVIDER_ID } from '@appubot/protocol';
import {
  DUPLICATE_FEATURE, DELETE_MESSAGE_FEATURE, IMESSAGE_FEATURE, PAID_TOOLS_FEATURE, WATCH_CALLS_FEATURE, WATCH_FEATURE, applyDelta, leanThread, newId, setPart,
  type ComputerAction, type ComputerFrame, type EventName, type EventPayload, type FileAttachment, type MethodName,
  type MethodParams, type MethodResult, type Message, type Part, type Snapshot, type Thread,
} from '@appubot/protocol';
import { GatewayError, type ConnectionState, type GatewayLike } from '../lib/gateway';
import { setState, ui } from '../lib/store';
import { openBot, openThread } from '../lib/actions';
import { GROUP_ID, buildSeed, readOptions, seedFiles, seedMemory, type MockOptions } from './mockData';
import { IDS } from './mockIds';
import { mainActions } from './mockMessages';
import { FRAME_H, FRAME_W, frameImage, placeholderFileUrl } from './mockFrame';
import { createHandlers, type Handlers } from './mockHandlers';
import { mockPageUrl } from './mockDocuments';
import { librarySample } from './mockLibrary';

/** `?fail=a,b`: calls refused */
const FAILING = new Set((typeof location === 'undefined' ? '' : new URLSearchParams(location.search).get('fail') ?? '').split(',').filter(Boolean));
import { benchMessages } from './benchThread';
import { installBench } from './mockBench';
import { Runs } from './mockChat';
import { mockBrainWire } from './mockBrainWire';
import { mockCloudState, mockCredit, mockHostOf, mockLive, mockNeeds, mockNeedsAt, mockStartOnCloud, mockWire } from './mockCloud';
import { mockHasTools } from './mockTools';
import { mockLocked, mockPlanAsked, mockStartOnBrain } from './mockBrain';
import { openPlan } from '../features/brain/planStore';
import { brainOn } from '../features/brain/brainStore';
import { setCloudClientFactory, switchComputer, useCloudLink } from '../features/cloud/cloudClient';
import { setServerCheck } from '../features/cloud/serverCheck';
import { keepRoster } from '../features/cloud/rosters';
import { openMarketApps } from '../features/marketplace/marketplaceStore';

type AnyHandler = (event: EventName, payload: unknown, seq: number) => void;
type StateHandler = (s: ConnectionState, err?: string) => void;

export class MockGateway implements GatewayLike {
  /** the mock's own pages, drawn here (a bot's dashboard, a document's preview): the chat frames them like the gateway's */
  pageUrl(path: string, dark: boolean): string | null { return mockPageUrl(path, dark); }

  state: ConnectionState = 'idle';
  snapshot: Snapshot | null = null;

  readonly opts: MockOptions;
  /** live in-memory database (snapshot-shaped; arrays are always replaced, never mutated) */
  db: Snapshot;
  messages: Record<string, Message[]>;
  files: FileAttachment[] = seedFiles.map((f) => ({ ...f }));
  memory: Record<string, string> = { ...seedMemory };
  about?: string;
  readonly runs = new Runs();
  /** misc timers (teach, pairing, …) cleared on close */
  readonly timers = new Set<ReturnType<typeof setTimeout>>();

  private seq = 0;
  private anyHandlers = new Set<AnyHandler>();
  private stateHandlers = new Set<StateHandler>();
  private readonly handlers: Handlers;
  private frameCounter = 0;

  /** the stand-in for the user's AppuBot Cloud computer (features/cloud), not this Mac */
  readonly cloud: boolean;

  /** `?role=full|limited` previews another device's access (the window itself is the owner) */
  get role(): 'owner' | 'full' | 'limited' {
    const r = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('role');
    return r === 'full' || r === 'limited' ? r : 'owner';
  }
  get serverFeatures(): readonly string[] { return [IMESSAGE_FEATURE, DUPLICATE_FEATURE, DELETE_MESSAGE_FEATURE, ...(mockHasTools() ? [PAID_TOOLS_FEATURE] : []), ...(this.cloud && mockLive() ? [WATCH_FEATURE, WATCH_CALLS_FEATURE] : [])]; }

  constructor(opts: { cloud?: boolean; hostName?: string } = {}) {
    this.cloud = !!opts.cloud;
    this.opts = readOptions();
    const seed = buildSeed(this.opts);
    this.db = seed.snapshot;
    this.messages = seed.messages;
    this.handlers = createHandlers(this);
    if (this.cloud) this.becomeCloud(opts.hostName);
    if (mockLocked()) this.db.providers = this.db.providers.map((p) => (p.id === 'opencode' || p.profile?.source === 'credit' ? p : { ...p, locked: true }));
    // the renderer bench (apps/desktop/bench): `?long=600` puts a long history before Appu's main chat, `?bench=1`
    // adds window.__appubotBench
    const q = new URLSearchParams(location.search);
    const long = Number(q.get('long'));
    if (!this.cloud && long > 0) {
      const main = this.threadMessages(IDS.main);
      this.messages[IDS.main] = [...benchMessages(IDS.main, long, (main[0]?.createdAt ?? Date.now()) - 3_600_000), ...main];
      // the long chat is Appu's current one (what opening Appu shows), ahead of the routine chat that runs every few minutes
      const t = this.db.threads.find((x) => x.id === IDS.main);
      if (t) t.lastActiveAt = Date.now();
    }
    // `?pills=` and `?followups=` are about Appu's main chat: it is the one that opens
    if (!this.cloud && (this.opts.pills !== undefined || this.opts.followUps)) {
      const t = this.db.threads.find((x) => x.id === IDS.main);
      if (t) t.lastActiveAt = Date.now();
    }
    if (!this.cloud && q.get('bench') === '1') installBench(this);
  }

  /** A Linux computer in a data centre with bots of its own (renamed copies of the Mac's), its state from `?cloud=`. */
  private becomeCloud(hostName = 'AppuBot computer'): void {
    const s = mockCloudState();
    const state = s === 'on-hold' ? 'on-hold' as const : s === 'export-only' ? 'export-only' as const : 'ok' as const;
    const resetsAt = Date.now() + 9 * 86_400_000;
    const credit = mockCredit();
    this.db.system = { ...this.db.system, hostName, platform: 'linux', arch: 'x64', homeDir: '/home/node', power: undefined, cloud: { state, ...(state === 'on-hold' ? { resetsAt } : {}), publicUrl: 'https://k3v9x2mq8p0w4rt7zb1c.agent37.app', credit } };
    // the included credit's agent (§6.13): a Claude Code profile of its own, signed in by the credit; the cloud bots run on it
    const claude = this.db.providers.find((p) => p.id === 'claude-code');
    if (claude) this.db.providers = [{ ...claude, id: APPUBOT_AI_PROVIDER_ID, name: APPUBOT_AI_NAME, description: 'Claude on your plan’s launch bonus, for a limited time.', auth: { state: 'logged_in', account: 'Claude launch bonus', checkedAt: Date.now() }, canLogOut: false, latestVersion: undefined, updateAvailable: undefined, update: undefined, profile: { of: 'claude-code', name: APPUBOT_AI_NAME, home: '/home/node/.appubot/profiles/claude-code/appubot-ai', source: 'credit' } }, ...this.db.providers];
    this.db.settings = { ...this.db.settings, defaultProviderId: APPUBOT_AI_PROVIDER_ID, defaultModelId: credit.defaultModel };
    // each cloud computer its own two bots: the person's first Scout and Atlas, the others by their host name
    const sets: [string, string, string][][] = [
      [['Scout', '#3B82F6', 'Always on: watches the inbox and answers on Telegram'], ['Atlas', '#10B981', 'Runs the nightly reports']],
      [['Penny', '#F59E0B', 'Keeps the books and chases invoices'], ['Pixel', '#EC4899', 'Designs the launch graphics']],
      [['Forge', '#8B5CF6', 'Builds and deploys the site'], ['Echo', '#06B6D4', 'Answers support email']],
      [['Nova', '#EF4444', 'Researches leads every morning'], ['Sage', '#84CC16', 'Writes the weekly newsletter']],
    ];
    const q = new URLSearchParams(location.search);
    const at = !q.has('copies') || hostName === mockHostOf({}) || hostName === 'AppuBot computer' ? 0 : hostName === mockHostOf({ team: 'team' }) ? 1 : /^[a-z0-9-]+$/.test(hostName) ? 2 : 3;
    const set = sets[at]!;
    const names: Record<string, { name: string; color: string; job: string }> = {
      [IDS.appu]: { name: set[0]![0], color: set[0]![1], job: set[0]![2] },
      [IDS.ledger]: { name: set[1]![0], color: set[1]![1], job: set[1]![2] },
    };
    this.db.bots = this.db.bots.filter((b) => names[b.id]).map((b) => ({ ...b, ...names[b.id]!, createdAt: b.createdAt + at * 2_700_000, computerUse: true, pinned: false, workspace: `/home/node/AppuBot/${names[b.id]!.name.toLowerCase()}`, providerId: APPUBOT_AI_PROVIDER_ID, modelId: credit.defaultModel }));
    for (const t of this.db.threads) if (names[t.botId]) { t.providerId = APPUBOT_AI_PROVIDER_ID; t.modelId = credit.defaultModel; }
    this.db.devices = [];
    this.db.pendingPermissions = [];
    // the new cloud: the account's own bots, no group of the same name as this computer's
    if (mockWire()) this.db.groups = [];
  }

  /* ---------- GatewayLike ---------- */
  connect(): void {
    if (this.state === 'connected' || this.state === 'connecting') return;
    this.setState('connecting');
    // a sleeping cloud computer takes a moment to wake (`?cloud=waking`: a long one, to see it)
    const wait = !this.cloud ? 250 : mockCloudState() === 'waking' ? 120_000 : 1800;
    this.later(() => {
      this.snapshot = this.db;
      this.setState('connected');
      this.deliver('hello', this.db);
      this.later(() => this.afterHello(), 0);
      if (this.cloud && mockLive()) this.later(() => this.atWork(), 1500);
    }, wait);
  }

  close(): void {
    this.runs.clear();
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    this.setState('closed');
  }

  async call<M extends MethodName>(method: M, params?: MethodParams<M>): Promise<MethodResult<M>> {
    if (this.state !== 'connected') throw new GatewayError('not_connected', 'Not connected to AppuBot');
    await new Promise<void>((r) => setTimeout(r, 150 + Math.random() * 250));
    if (!Object.hasOwn(this.handlers, method)) throw new GatewayError('unknown_method', `Unknown method: ${String(method)}`);
    if (FAILING.has(method)) throw new GatewayError('internal', 'The computer couldn’t read it.');
    const handler = this.handlers[method];
    const result: MethodResult<M> = await handler((params ?? {}) as MethodParams<M>);
    // the cloud computer sees this Mac as a paired device: its thread lists come without slash commands, as a real one's
    if (this.cloud && method === 'threads.list' && Array.isArray(result)) return (result as Thread[]).map(leanThread) as MethodResult<M>;
    return result;
  }

  onAny(fn: AnyHandler): () => void {
    this.anyHandlers.add(fn);
    return () => { this.anyHandlers.delete(fn); };
  }

  onState(fn: StateHandler): () => void {
    this.stateHandlers.add(fn);
    return () => { this.stateHandlers.delete(fn); };
  }

  async upload(file: Blob, name: string): Promise<FileAttachment> {
    const id = newId('file');
    const att: FileAttachment = { id, name, mimeType: file.type || 'application/octet-stream', size: file.size, url: `/files/${id}` };
    this.files = [att, ...this.files];
    return att;
  }

  fileUrl(file: Pick<FileAttachment, 'url'> | string): string {
    const rel = typeof file === 'string' ? file : file.url;
    if (/^(data:|blob:|https?:)/.test(rel)) return rel;
    const sample = librarySample(rel);
    if (sample) return sample;
    const f = this.files.find((x) => x.url === rel || rel.startsWith(`${x.url}?`));
    return placeholderFileUrl(f?.name ?? rel.split('/').pop() ?? 'file', f?.mimeType ?? 'image/png');
  }

  /* ---------- event plumbing ---------- */
  /** Queue an event (delivered asynchronously, after any pending call result). */
  emit<E extends EventName>(event: E, payload: EventPayload<E>, delay = 0): void {
    const copy = structuredClone(payload);
    this.later(() => this.deliver(event, copy), delay);
  }

  /** setTimeout tracked for close(). */
  later(fn: () => void, ms: number): ReturnType<typeof setTimeout> {
    const t = setTimeout(() => { this.timers.delete(t); fn(); }, ms);
    this.timers.add(t);
    return t;
  }

  private deliver(event: EventName | 'hello', payload: unknown): void {
    const seq = ++this.seq;
    // as a real gateway sends a paired device (the cloud computer to this Mac): threads without their slash commands,
    // `threads.commands` when wanted
    if (this.cloud && event === 'hello') payload = { ...(payload as Snapshot), threads: (payload as Snapshot).threads.map(leanThread) };
    if (this.cloud && event === 'thread.updated') payload = leanThread(payload as Thread);
    for (const h of this.anyHandlers) {
      try { h(event as EventName, payload, seq); } catch (e) { console.warn('[mock-gateway] handler error', event, e); }
    }
  }

  private setState(s: ConnectionState, err?: string): void {
    if (this.state === s && !err) return;
    this.state = s;
    for (const h of this.stateHandlers) {
      try { h(s, err); } catch (e) { console.warn('[mock-gateway] state handler error', e); }
    }
  }

  private afterHello(): void {
    if (this.cloud) return;
    // the cloud computer's bots: a second mock gateway stands in for it (`?cloud=…&on=cloud` opens on it)
    if (!this.firstHello) return;
    this.firstHello = false;
    let cloud: MockGateway | undefined;
    const cloudOf = (hostName?: string): MockGateway => (cloud = new MockGateway({ cloud: true, hostName }));
    setCloudClientFactory((info) => cloudOf(info.hostName));
    mockBrainWire(() => cloud ?? cloudOf());
    if (mockStartOnCloud()) this.later(() => void switchComputer('cloud'), 300);
    // `&on=brain`: the account's cloud brain on screen, once the Mac follows it (`&brain=<state>`), on the chat
    // `&chat=<id>` (`bchat_week`), with `&panel=` open
    if (mockStartOnBrain()) {
      const chat = new URLSearchParams(location.search).get('chat');
      const panel = this.opts.panel;
      const go = (): void => {
        if (!brainOn()) { this.later(go, 200); return; }
        void switchComputer('cloud').then(async () => {
          if (chat) await openThread(chat);
          if (panel) setState({ rightOpen: true, rightTab: panel });
          const plan = mockPlanAsked();
          if (plan) openPlan(plan);
        });
      };
      this.later(go, 300);
    }
    // `&on=team`: the team Acme's shared computer on screen (a team state)
    if (new URLSearchParams(location.search).get('on') === 'team') this.later(() => void switchComputer('cloud', 'team_acme'), 300);
    // `&on=computer`: the first of the person's computers beyond their first on screen (`&computers=<n>`)
    // (once the launch's own switch to the first cloud computer is over: a switch asked for meanwhile is dropped)
    // `&servercheck=slow|fail|wait`: how a server answers the check before it comes on screen
    const check = new URLSearchParams(location.search).get('servercheck');
    setServerCheck(() => new Promise((done) => this.later(() => done(check === 'fail' ? { ok: false } : { ok: true, ms: check === 'slow' ? 2100 : 140 }), check === 'wait' ? 60_000 : check === 'slow' ? 2000 : 500)));
    // `&serverunread=<n>`: the first server's list holds n chats with a reply not seen
    const unread = Number(new URLSearchParams(location.search).get('serverunread') ?? 0);
    if (unread > 0) {
      this.later(() => {
        const base = this.db.threads.find((t) => t.source !== 'group');
        const bot = this.db.bots[0];
        if (!base || !bot) return;
        const threads = Array.from({ length: unread }, (_, i) => ({ ...base, id: `thr_srv_${i + 1}`, botId: 'bot_srv_1', title: `Deploy ${i + 1}`, updatedAt: Date.now() - i * 60_000 }));
        keepRoster('server:srv_mock_1', { bots: [{ ...bot, id: 'bot_srv_1', slug: 'deploys', name: 'Deploys', pinned: false, mainThreadId: undefined }], threads }, false);
        for (const t of threads) ui.markUnread(t.id);
      }, 600);
    }
    // `&on=server`: the first of the person's servers on screen (`&servers=<n>`)
    if (new URLSearchParams(location.search).get('on') === 'server') {
      const go = (): void => { if (useCloudLink.getState().switching) this.later(go, 200); else void switchComputer('cloud', 's:srv_mock_1'); };
      this.later(go, 1500);
    }
    if (new URLSearchParams(location.search).get('on') === 'computer') {
      const go = (): void => { if (useCloudLink.getState().switching) this.later(go, 200); else void switchComputer('cloud', 'c:ws_mock_1'); };
      this.later(go, 1500);
    }
    // `&needs=local`: one of this Mac's chats starts waiting once another computer is on screen
    if (mockNeeds() === 'local') this.later(() => { const t = this.db.threads.find((x) => x.status !== 'waiting'); if (t) this.patchThread(t.id, { status: 'waiting' }); }, mockNeedsAt());
    this.afterFirstHello();
  }

  private firstHello = true;

  /** `&live=1`: this cloud computer's first bot works through a job, its chat's last line changing as it goes, then again */
  /** `&live=1`'s turn: its reply streams as a real one does (a thought, two tools, then words), so the bot's picture shows each */
  private liveReply = '';
  private atWork(step = 0): void {
    const bot = this.db.bots[0];
    const chat = bot && this.db.threads.find((t) => t.botId === bot.id && t.source !== 'group' && t.source !== 'channel');
    if (!chat) return;
    const lines = ['Reading the Q4 brief', 'Pulling last month’s numbers', 'Comparing Q3 and Q4', 'Writing the summary'];
    if (step < lines.length) {
      this.patchThread(chat.id, { status: 'running', lastMessagePreview: lines[step]!, lastActiveAt: Date.now() });
      const now = Date.now();
      if (step === 0) {
        this.liveReply = `m_live_${now}`;
        this.emit('message.created', { id: this.liveReply, threadId: chat.id, role: 'agent', parts: [], status: 'streaming', via: 'desktop', createdAt: now, updatedAt: now });
        this.emit('message.delta', { threadId: chat.id, messageId: this.liveReply, partIndex: 0, partType: 'thought', delta: 'Start with the brief.', rev: 1 });
      } else if (step < 3) {
        this.emit('message.part', { threadId: chat.id, messageId: this.liveReply, partIndex: step, part: { type: 'tool_call', toolCallId: `tc_${step}`, title: lines[step]!, kind: 'read', status: 'in_progress', content: [], locations: [], startedAt: now }, rev: step + 1 } as never);
      } else {
        this.emit('message.delta', { threadId: chat.id, messageId: this.liveReply, partIndex: 3, partType: 'text', delta: 'Q4 came in 12% over Q3.', rev: 4 });
      }
      this.later(() => this.atWork(step + 1), 2500);
      return;
    }
    this.patchThread(chat.id, { status: 'idle', lastMessagePreview: 'Q4 came in 12% over Q3.', lastActiveAt: Date.now() });
    this.emit('message.completed', { threadId: chat.id, messageId: this.liveReply || `m_live_${Date.now()}`, status: 'complete' });
    this.later(() => this.atWork(0), 6000);
  }

  private afterFirstHello(): void {
    // computer timeline thumbnails for the main thread, then a live frame
    for (const a of mainActions()) {
      this.emit('computer.action', { threadId: IDS.main, action: a.action, ts: a.ts, ok: true, summary: a.summary });
      this.emit('computer.frame', this.makeFrame(a.variant, { id: a.frameId, threadId: IDS.main, action: a.action, ts: a.ts }));
    }
    this.emit('computer.frame', this.makeFrame(0, { id: IDS.liveFrame }));

    openBot(this.opts.bot && this.db.bots.some((b) => b.id === this.opts.bot) ? this.opts.bot : IDS.appu);
    if (this.opts.thread === 'media') void openThread(IDS.appuMedia);
    if (this.opts.thread === 'routines') void openThread(IDS.appuRoutines);
    if (this.opts.thread === 'work') void openThread(IDS.appuWork);
    if (this.opts.thread === 'report') void openThread(IDS.appuReport);
    if (this.opts.thread === 'failed') void openThread(IDS.appuFailed);
    if (this.opts.thread === 'backup') void openThread(IDS.appuBackup);
    if (this.opts.thread === 'docs') void openThread(IDS.appuDocs);
    if (this.opts.thread === 'note' || this.opts.thread === 'question' || this.opts.thread === 'waits') void openThread(IDS.appuMidJob);
    if (this.opts.thread === 'handoff') void openThread(IDS.appuHandoff);
    if (this.opts.control === 'ask' || this.opts.ask) void openThread(IDS.main);
    // the room first: showing it closes the side panel, which the switches below open
    if (this.opts.groups && !this.opts.bot) ui.selectGroup(GROUP_ID);
    const panel = this.opts.panel;
    if (panel) setState({ rightOpen: true, rightTab: panel });
    if (this.opts.page) openMarketApps({ view: this.opts.page === 'connected' ? 'connected' : 'browse' });
    if (this.opts.settings) ui.openSettings(this.opts.settings);
    if (this.opts.unread) ui.markUnread(IDS.ledgerChat, 'm_gst_2');
    if (this.opts.threadList) { ui.markUnread(IDS.appuScreens); ui.markUnread(IDS.appuGoa); }
    if (this.opts.editor) setState({ rightOpen: true, rightTab: 'bot' });
    if (this.opts.newBot) ui.openModal({ kind: 'new-bot' });
    if (this.opts.main === 'usage') ui.openSettings('usage');
    else if (this.opts.main) ui.openPage(this.opts.main, this.opts.search);
  }

  /* ---------- helpers used by handlers / simulations ---------- */
  makeFrame(variant: number, extra: { id?: string; threadId?: string; action?: ComputerAction; ts?: number } = {}): ComputerFrame {
    const img = frameImage(variant);
    return {
      id: extra.id ?? `frame_${Date.now().toString(36)}_${(this.frameCounter++).toString(36)}`,
      threadId: extra.threadId, mimeType: img.mimeType, data: img.data, width: FRAME_W, height: FRAME_H,
      ts: extra.ts ?? Date.now(), action: extra.action,
    };
  }

  thread(id: string): Thread {
    const t = this.db.threads.find((x) => x.id === id);
    if (!t) throw new GatewayError('not_found', `Thread ${id} not found`);
    return t;
  }

  patchThread(id: string, patch: Partial<Thread>): Thread {
    const next: Thread = { ...this.thread(id), ...patch, updatedAt: patch.updatedAt ?? Date.now() };
    this.db.threads = this.db.threads.map((t) => (t.id === id ? next : t));
    this.emit('thread.updated', next);
    return next;
  }

  threadMessages(threadId: string): Message[] {
    return this.messages[threadId] ?? (this.messages[threadId] = []);
  }

  findMessage(threadId: string, messageId: string): Message | undefined {
    return this.messages[threadId]?.find((m) => m.id === messageId);
  }

  addMessage(m: Message): void {
    this.threadMessages(m.threadId).push(m);
    this.emit('message.created', m);
  }

  delta(threadId: string, messageId: string, partIndex: number, partType: 'text' | 'thought', delta: string): void {
    const m = this.findMessage(threadId, messageId);
    if (m) applyDelta(m, partIndex, partType, delta);
    this.emit('message.delta', { threadId, messageId, partIndex, partType, delta });
  }

  setMessagePart(threadId: string, messageId: string, partIndex: number, part: Part): void {
    const m = this.findMessage(threadId, messageId);
    if (m) setPart(m, partIndex, structuredClone(part));
    this.emit('message.part', { threadId, messageId, partIndex, part });
  }

  completeMessage(threadId: string, messageId: string, status: 'complete' | 'cancelled' | 'error', stopReason?: string, followUps?: string[]): void {
    const m = this.findMessage(threadId, messageId);
    if (m) { m.status = status; m.stopReason = stopReason; m.updatedAt = Date.now(); if (followUps) m.followUps = followUps; }
    this.emit('message.completed', { threadId, messageId, status, stopReason, ...(followUps ? { followUps } : {}) });
  }
}

export function createMockGateway(): GatewayLike {
  return new MockGateway();
}
