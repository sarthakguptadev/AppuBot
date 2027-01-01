/**
 * Dev-only: the account's cloud brain for the mock gateway. `&brain=<state>` turns the account's switch on
 * (`CloudAccountView.brain`) with that plan: `free` (the free week, day 3), `ending` (its last two days), `ended` (over:
 * cloud chat stopped), `ahead` (not begun: the cloud hearing its person is here starts it), `limit` (its storage used up) or `pro`. `&on=brain` opens on the cloud's bots once the
 * Mac follows the brain. A message gets a streamed answer; the first chat has a task running on a cloud computer.
 * The cloud plans: ChatGPT connected, Copilot needing a new sign-in, Claude, Grok and Cursor to sign in (a Grok sign-in
 * shows its link and code and waits); every one is locked but on `pro`. `&plan=<id>` opens Settings › Agents › Add at one.
 * `&locked=1`: the agents and AppuBot AI's Claude models are locked as Free has them (`mockLocked`).
 */
import { PLAN_REQUIRED, type Bot, type BrainChat, type BrainEntry, type BrainFile, type BrainStatus, type BrainTask, type BrainView, type PlanId, type PlanOption, type PlanSignIn } from '@appubot/protocol';
import { GatewayError } from '../lib/gateway';
import type { Handlers } from './mockHandlers';
import type { MockGateway } from './MockGateway';

type BrainHandlers = Pick<Handlers, 'brain.view' | 'brain.entries' | 'brain.send' | 'brain.cancel' | 'brain.task' | 'brain.rename' | 'brain.delete' | 'brain.files' | 'brain.download'
  | 'brain.plans' | 'brain.planSignIn' | 'brain.planSignInGet' | 'brain.planSignInCode' | 'brain.planSignInCancel' | 'brain.planDisconnect'>;

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const MB = 1024 * 1024;
const GB = 1024 * MB;

const q = (): URLSearchParams => new URLSearchParams(typeof location !== 'undefined' ? location.search : '');
/** `&brain=…`: the state, or null (the switch is off) */
export const mockBrainState = (): string | null => q().get('brain');
export const mockStartOnBrain = (): boolean => q().get('on') === 'brain';
/** `&locked=1`: the agents on the person's own AI plans, the ones that run on the computer, and Claude on AppuBot AI are locked */
export const mockLocked = (): boolean => q().get('locked') === '1';
/** `&plan=<id>`: Settings › Agents › Add opens at that cloud plan */
export const mockPlanAsked = (): PlanId | null => { const p = q().get('plan'); return p === 'chatgpt' || p === 'claude' || p === 'copilot' || p === 'grok' || p === 'cursor' ? p : null; };

/** `&brain=ahead`: the free week begins once the cloud hears its person is here */
let begun = false;
export const mockWeekBegins = (): void => { begun = true; };

function status(state: string, now: number): BrainStatus {
  const free = state !== 'pro';
  const ahead = state === 'ahead' && !begun;
  return {
    enabled: true,
    plan: free ? 'free' : 'pro',
    caps: free
      ? { messagesPerDay: null, aiMessagesPerDay: null, historyDays: 7, brainStorageBytes: 20 * MB, storageBytes: 200 * MB, versions: 1, uploadMaxBytes: 10 * MB, computer: { cpu: 2, memory: 4096 }, computerMsLeft: 35 * MIN, cloudEndsAt: ahead ? null : now + (state === 'ending' ? 1.4 * DAY : state === 'ended' ? -HOUR : 4.6 * DAY), channels: true }
      : { messagesPerDay: null, aiMessagesPerDay: null, historyDays: null, brainStorageBytes: 2 * GB, storageBytes: 20 * GB, versions: 7, uploadMaxBytes: 500 * MB, computer: { cpu: 4, memory: 8192 }, computerMsLeft: null, cloudEndsAt: null, channels: true },
    usage: { messagesToday: 0, aiMessagesToday: 0, storageBytes: state === 'limit' ? 200 * MB : free ? 46 * MB : 1.7 * GB, brainStorageBytes: 3 * MB, computerMsUsed: 25 * MIN },
    ...(state === 'ended' ? { keptUntil: now + 23 * HOUR } : {}),
    home: { version: 3, savedAt: now - 2 * HOUR, bytes: free ? 46 * MB : 1.7 * GB },
  };
}

const HOME: Record<string, BrainFile[]> = {
  '/': [
    { name: 'projects', kind: 'dir', size: 0, mtime: 0 },
    { name: 'Downloads', kind: 'dir', size: 0, mtime: 0 },
    { name: 'flights-lisbon.md', kind: 'file', size: 8_400, mtime: 0 },
    { name: 'invoice-november.pdf', kind: 'file', size: 214_000, mtime: 0 },
    { name: 'notes.txt', kind: 'file', size: 1_900, mtime: 0 },
  ],
  '/projects': [
    { name: 'site', kind: 'dir', size: 0, mtime: 0 },
    { name: 'price-tracker.py', kind: 'file', size: 5_200, mtime: 0 },
  ],
  '/Downloads': [{ name: 'boarding-pass.pdf', kind: 'file', size: 96_000, mtime: 0 }],
  '/projects/site': [{ name: 'index.html', kind: 'file', size: 12_300, mtime: 0 }],
};

export function createBrainHandlers(g: MockGateway): BrainHandlers {
  const state = mockBrainState() ?? 'free';
  const now = Date.now();
  let seq = 0;
  const base = g.db.bots;
  const bots: Bot[] = [
    { ...base[0]!, id: 'bot_cloud_ada', slug: 'ada', name: 'Ada', pinned: false, mainThreadId: undefined },
    { ...(base[1] ?? base[0]!), id: 'bot_cloud_scout', slug: 'scout', name: 'Scout', pinned: false, mainThreadId: undefined },
  ];
  const chats: BrainChat[] = [
    { id: 'bchat_trip', title: 'Lisbon trip', createdAt: now - 40 * MIN, updatedAt: now - 2 * MIN, lastSeq: 0, botId: 'bot_cloud_ada' },
    { id: 'bchat_week', title: 'Week plan', createdAt: now - DAY, updatedAt: now - 3 * HOUR, lastSeq: 0, botId: 'bot_cloud_ada' },
    { id: 'bchat_prices', title: 'Price tracker', createdAt: now - 2 * DAY, updatedAt: now - 5 * HOUR, lastSeq: 0, botId: 'bot_cloud_scout' },
  ];
  const tasks: BrainTask[] = [
    { id: 'task_flights', chatId: 'bchat_trip', title: 'Compare flights to Lisbon', state: 'running', agent: 'codex', createdAt: now - 6 * MIN, startedAt: now - 5 * MIN, endedAt: null, steps: 7, error: null, callId: 'call_task', waitingFor: null },
    { id: 'task_tracker', chatId: 'bchat_prices', title: 'Build the price tracker', state: 'done', agent: 'claude', createdAt: now - 2 * DAY, startedAt: now - 2 * DAY, endedAt: now - 2 * DAY + 14 * MIN, steps: 23, error: null, callId: 'call_tracker', waitingFor: null },
  ];
  const entries: BrainEntry[] = [];
  const add = (e: Omit<BrainEntry, 'seq' | 'id'>): BrainEntry => {
    seq += 1;
    const entry = { ...e, seq, id: `e${seq}` } as BrainEntry;
    entries.push(entry);
    const c = chats.find((x) => x.id === entry.chatId);
    if (c) { c.lastSeq = seq; c.updatedAt = Math.max(c.updatedAt, entry.at); }
    return entry;
  };
  // the week plan: a plain chat
  add({ chatId: 'bchat_week', turnId: 'u_w1', at: now - 3 * HOUR - 4 * MIN, kind: 'user', text: 'Plan my week around the two client calls on Tuesday and Thursday.' });
  add({ chatId: 'bchat_week', turnId: 'u_w1', at: now - 3 * HOUR - 3 * MIN, kind: 'assistant', text: 'Here’s a week that keeps your mornings clear for deep work:\n\n- **Mon**: write the proposal draft\n- **Tue**: prep at 10, client call at 2\n- **Wed**: review and send the proposal\n- **Thu**: client call at 11, follow-ups after\n- **Fri**: admin and invoices\n\nWant me to put these on your calendar?' });
  // the trip: a task on a cloud computer, still going
  add({ chatId: 'bchat_trip', turnId: 'u_t1', at: now - 7 * MIN, kind: 'user', text: 'Find me the cheapest flights to Lisbon for the first week of February, from Delhi or Mumbai.' });
  add({ chatId: 'bchat_trip', turnId: 'u_t1', at: now - 6 * MIN - 40_000, kind: 'assistant', text: 'I’ll check the airlines’ own sites on a cloud computer and compare them for you.' });
  add({ chatId: 'bchat_trip', turnId: 'u_t1', at: now - 6 * MIN - 30_000, kind: 'tool', tool: { callId: 'call_task', name: 'start_task', title: 'Start a task', status: 'done', taskId: 'task_flights' } });
  add({ chatId: 'bchat_trip', turnId: 'u_t1', at: now - 6 * MIN, kind: 'task', task: { taskId: 'task_flights', state: 'running', title: 'Compare flights to Lisbon' } });
  for (const [i, title] of ['Open Air India', 'Search DEL to LIS, 1 to 7 Feb', 'Read the fares', 'Open Emirates', 'Search BOM to LIS, 1 to 7 Feb', 'Read the fares'].entries()) {
    add({ chatId: 'bchat_trip', turnId: 'u_t1', at: now - 5 * MIN + i * 40_000, kind: 'tool', tool: { callId: `call_s${i}`, name: 'browser', title, status: 'done', taskId: 'task_flights' } });
  }
  add({ chatId: 'bchat_trip', turnId: 'u_t1', at: now - MIN, kind: 'tool', tool: { callId: 'call_s6', name: 'browser', title: 'Open Lufthansa', status: 'running', taskId: 'task_flights' } });
  // the price tracker: a finished task
  add({ chatId: 'bchat_prices', turnId: 'u_p1', at: now - 2 * DAY, kind: 'user', text: 'Build me a script that checks the price of the Sony WH-1000XM6 every morning.' });
  add({ chatId: 'bchat_prices', turnId: 'u_p1', at: now - 2 * DAY + 20_000, kind: 'task', task: { taskId: 'task_tracker', state: 'done', title: 'Build the price tracker' } });
  add({ chatId: 'bchat_prices', turnId: 'u_p1', at: now - 2 * DAY + 15 * MIN, kind: 'assistant', text: 'Done. **price-tracker.py** is in your projects folder and runs every morning at 8. It writes to notes.txt when the price drops.' });

  const turns: BrainView['turns'] = {};
  const view = (): BrainView => ({
    on: true, link: 'open', ...(state === 'ended' ? { error: 'free_ended' } : {}),
    status: status(state, now), statusAt: Date.now(), bots, chats: [...chats], tasks: [...tasks], turns: { ...turns },
  });
  const changed = (): void => g.emit('brain.updated', view());
  // the running task takes a step now and then
  let step = 7;
  const tick = (): void => {
    const t = tasks.find((x) => x.id === 'task_flights');
    if (!t || t.state !== 'running' || step > 30) return;
    step += 1;
    t.steps = step;
    g.emit('brain.entry', add({ chatId: 'bchat_trip', turnId: 'u_t1', at: Date.now(), kind: 'tool', tool: { callId: `call_s${step}`, name: 'browser', title: step % 2 ? 'Read the fares' : 'Open the next airline', status: 'done', taskId: 'task_flights' } }));
    changed();
    setTimeout(tick, 9000);
  };
  setTimeout(tick, 9000);

  const plans = ([
    { plan: 'chatgpt', signIn: 'device', available: true, connection: { plan: 'chatgpt', state: 'connected', account: 's***@example.com', tier: 'ChatGPT Plus', connectedAt: now - 3 * DAY, lastUsedAt: now - 2 * HOUR } },
    { plan: 'claude', signIn: 'device', available: true, connection: null },
    { plan: 'copilot', signIn: 'device', available: true, connection: { plan: 'copilot', state: 'reconnect', account: '@octocat', tier: 'Copilot Pro', connectedAt: now - 9 * DAY, lastUsedAt: now - DAY } },
    { plan: 'grok', signIn: 'device', available: true, connection: null },
    { plan: 'cursor', signIn: 'device', available: true, connection: null },
  ] satisfies PlanOption[] as PlanOption[]).map((p): PlanOption => (state === 'pro' ? p : { ...p, locked: true }));
  let signIn: PlanSignIn | null = null;
  const LINK: Record<PlanId, string> = { chatgpt: 'https://auth.openai.com/codex/device', claude: 'https://claude.ai/oauth/authorize?code=true', copilot: 'https://github.com/login/device', grok: 'https://accounts.x.ai/device', cursor: 'https://cursor.com/loginDeepControl?mode=login' };

  return {
    'brain.plans': () => ({ plans: plans.map((p) => ({ ...p })), signIn }),
    'brain.planSignIn': (p) => {
      if (plans.find((x) => x.plan === p.plan)?.locked) throw new GatewayError(PLAN_REQUIRED, 'AI plans come with a paid plan.');
      signIn = { id: `si_${Date.now().toString(36)}`, plan: p.plan, state: 'starting', url: null, code: null, expiresAt: null, message: null, startedAt: Date.now() };
      return { signIn: { ...signIn }, connection: null };
    },
    'brain.planSignInGet': (p) => {
      if (!signIn || signIn.id !== p.id) throw new GatewayError('not_found', 'No such sign-in.');
      if (signIn.state === 'starting') signIn = { ...signIn, state: 'waiting', url: LINK[signIn.plan], ...(signIn.plan === 'claude' ? { codeBack: true as const } : signIn.plan === 'cursor' ? {} : { code: 'WDJB-MJHT' }), expiresAt: Date.now() + 15 * MIN };
      else if (signIn.plan === 'claude' && signIn.state === 'waiting' && !signIn.codeBack) {
        signIn = { ...signIn, state: 'done' };
        plans.find((x) => x.plan === 'claude')!.connection = { plan: 'claude', state: 'connected', account: null, tier: 'Claude plan', connectedAt: Date.now(), lastUsedAt: null };
      }
      return { ...signIn };
    },
    'brain.planSignInCode': (p) => {
      if (!signIn || signIn.id !== p.id) throw new GatewayError('not_found', 'No such sign-in.');
      if (!p.code.includes('#')) throw new GatewayError('invalid_request', 'Copy the whole code, including the # in the middle.');
      signIn = { ...signIn, codeBack: undefined, message: null };
      return { ...signIn };
    },
    'brain.planSignInCancel': (p) => {
      if (!signIn || signIn.id !== p.id) throw new GatewayError('not_found', 'No such sign-in.');
      signIn = { ...signIn, state: 'cancelled' };
      return { ...signIn };
    },
    'brain.planDisconnect': (p) => { plans.find((x) => x.plan === p.plan)!.connection = null; return { ok: true as const }; },
    'brain.view': () => view(),
    'brain.entries': (p) => ({ entries: entries.filter((e) => e.chatId === p.chatId) }),
    'brain.send': (p) => {
      if (state === 'ended') throw new GatewayError('free_ended', 'The free week is over.');
      const chat = p.chatId ? chats.find((c) => c.id === p.chatId) : undefined;
      const chatId = chat?.id ?? `bchat_${Date.now().toString(36)}`;
      if (!chat) { chats.push({ id: chatId, title: p.text.slice(0, 40), createdAt: Date.now(), updatedAt: Date.now(), lastSeq: 0, botId: p.botId! }); }
      const turnId = `u_${Date.now().toString(36)}`;
      g.emit('brain.entry', add({ chatId, turnId, at: Date.now(), kind: 'user', text: p.text, clientId: p.clientId }));
      turns[chatId] = { turnId, state: 'running' };
      changed();
      const answer = 'Sure. I’ll look into that and get back to you here in a moment.';
      const words = answer.split(' ');
      words.forEach((_, i) => g.later(() => { if (turns[chatId]?.turnId === turnId) g.emit('brain.live', { chatId, turnId, text: words.slice(0, i + 1).join(' ') }); }, 500 + i * 120));
      g.later(() => {
        if (turns[chatId]?.turnId !== turnId) return;
        g.emit('brain.entry', add({ chatId, turnId, at: Date.now(), kind: 'assistant', text: answer }));
        delete turns[chatId];
        changed();
      }, 700 + words.length * 120);
      return { chatId, turnId };
    },
    'brain.cancel': (p) => {
      for (const [chatId, t] of Object.entries(turns)) if (t.turnId === p.turnId) delete turns[chatId];
      changed();
      return { ok: true as const };
    },
    'brain.task': (p) => {
      const t = tasks.find((x) => x.id === p.taskId);
      if (t && p.action === 'cancel') {
        t.state = 'cancelled'; t.endedAt = Date.now();
        g.emit('brain.entry', add({ chatId: t.chatId, at: Date.now(), kind: 'task', task: { taskId: t.id, state: 'cancelled', title: t.title } }));
        changed();
      }
      return { ok: true as const };
    },
    'brain.rename': (p) => { const c = chats.find((x) => x.id === p.chatId)!; c.title = p.title; changed(); return c; },
    'brain.delete': (p) => { const i = chats.findIndex((x) => x.id === p.chatId); if (i >= 0) chats.splice(i, 1); changed(); return { ok: true as const }; },
    'brain.files': (p) => {
      const path = (p.path ?? '/').replace(/\/+$/, '') || '/';
      const files = HOME[path];
      if (!files) throw new GatewayError('not_found', 'No such folder.');
      return { path, version: 3, savedAt: now - 2 * HOUR, files: files.map((f, i) => ({ ...f, mtime: now - (i + 1) * 7 * HOUR })) };
    },
    'brain.download': (p) => ({ path: `/Users/sarthak/Downloads/${p.path.split('/').pop()}` }),
  };
}
