/**
 * The web build against a stand-in account and a real computer, all on this machine: `pnpm dev:web:fake`.
 * One process runs the desktop's own core headless as the "cloud computer" (a fake agent that answers every message
 * with a scripted turn, an approval included) and a small account backend in front of it: a fake sign-in that sets a
 * session cookie, `/v1/overview`, `/v1/computer/pair` (a real pairing code from the core), `/v1/computer/start` and the
 * `/v1/presence` socket. The web app pairs and talks to the core over the real end-to-end channel at `/secure`.
 * Then `APPUBOT_WEB_BACKEND=http://127.0.0.1:8799 pnpm dev:web` and open http://localhost:5199/app.
 * `FAKE_BRAIN=1` makes the account's cloud its brain, answering the computer's protocol at `/v1/brain/gw` (the plain
 * socket with a ticket, its files and uploads), relayed to the same core, so the web app's cloud slot runs on the brain.
 * `FAKE_WEEK=over` with it: the person's free week has ended (`none`: they can't have one; `FAKE_REACH=plan`: and phones and the web come with a plan).
 * `FAKE_SANDBOXES=1` with it: the account has several computers on demand, one for each bot.
 * `FAKE_DEVICES=<n>` with it: the account's bots can work on n devices (Settings › Devices; 0: none yet, `FAKE_DEVICES_PLAN=free`:
 * none can be made; not given: the cloud doesn't name them), made, woken and deleted here. The rates are made up (`FAKE_DEVICE_RATES=cpu,memory,disk` for others).
 * `FAKE_BOT_COMPUTER=1` with it: it also keeps the computer each bot starts on.
 * `FAKE_SHARED=1`: the person is on Sam's plan, whose bots run in the cloud, and has none of their own (with
 * `FAKE_BRAIN=1`, theirs too, played by the same core). Only asks that name Sam's account reach Sam's;
 * `POST /v1/fake/unshare` takes the person off it, their connections to it ended.
 * The person's AI plans (`/v1/plans`) connect there too, each sign-in done a few seconds after its link shows (Claude's
 * once its code is sent); `FAKE_PLANS=locked`: as on Free.
 * Nothing here reaches a real service, and every file it writes is under a temporary folder.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import { randomBytes } from 'node:crypto';
import { CloudComputerSchema, CloudOverviewSchema, CloudPairedDevicesSchema, CloudPairResponseSchema, BOT_COMPUTER_FEATURE, PAIRED_DEVICES_MAX, WORK_DEVICES_FEATURE, type CloudComputer, type PlanId, type PlanOption, type PlanSignIn, type SandboxComputer, type WorkDevice, type WorkDevices } from '@appubot/protocol';
import { createCore } from '../src/main/core/app';
import type { CloudDeps } from '../src/main/core/context';
import { FakeRuntime } from '../src/main/core/testing/fakeRuntime';
import { silentLogger } from '../src/main/core/util';

const PORT = Number(process.env.FAKE_PORT ?? 8799);
const SHARED = process.env.FAKE_SHARED === '1';
const OWN_BRAIN = process.env.FAKE_BRAIN === '1';
const BRAIN = OWN_BRAIN || SHARED;
const WEEK_OVER = process.env.FAKE_WEEK === 'over';
const NO_WEEK = process.env.FAKE_WEEK === 'none';
const REACH = process.env.FAKE_REACH === 'plan' ? { reach: 'plan' as const, ...(NO_WEEK ? { week: 'none' as const } : {}) } : {};
const COOKIE = 'appubot_web_fake';
const root = mkdtempSync(join(tmpdir(), 'appubot-web-fake-'));
const cloud: CloudDeps = { publicUrl: '', controlToken: 'fake', backendUrl: 'http://127.0.0.1:1', backendToken: 'fake', maxLiveSessions: 3 };
const core = createCore({
  paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
  runtime: (hooks) => new FakeRuntime(hooks),
  openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: async () => ({ shown: false, error: 'headless' }),
  version: '2026.1208.2', hostName: 'AppuBot computer', log: silentLogger, validate: true, port: 0, quiet: true,
  computerBackends: () => [], helperTransport: () => null,
  cloud,
});
await core.start();
cloud.publicUrl = `http://127.0.0.1:${core.gateway.port}`;
const s = core.services;
for (const [name, color, description] of [['Scout', '#3B82F6', 'Watches the inbox'], ['Atlas', '#10B981', 'Runs the nightly reports']] as const) {
  try { s.bots.create({ name, color, job: description, providerId: 'claude-code' }); } catch (e) { console.warn('bot', name, e instanceof Error ? e.message : e); }
}
// a room, whose side panel is the computer's screen
if (BRAIN) s.groups.create({ name: 'Launch', botIds: s.bots.list().map((b) => b.id) });

const now = Date.now();
const account = { id: 'acct_fake', email: 'you@example.com', name: 'You', createdAt: now - 86_400_000, status: 'active' as const, plan: 'pro' as const, interval: 'monthly' as const, region: 'us' as const, subscription: { status: 'active' as const, plan: 'pro' as const, interval: 'monthly' as const, periodStart: now - 86_400_000, periodEnd: now + 29 * 86_400_000, cancelAtPeriodEnd: false }, signupsOpen: true, emailVerified: true, teams: [] };
const sam = { id: 'acct_sam', name: 'Sam', role: 'member' as const, members: 2, workspace: true };
if (SHARED && !OWN_BRAIN) for (const k of ['status', 'plan', 'interval', 'subscription'] as const) delete (account as Partial<typeof account>)[k];
if (WEEK_OVER || NO_WEEK) for (const k of ['status', 'plan', 'interval', 'subscription'] as const) delete (account as Partial<typeof account>)[k];
if (SHARED) (account.teams as unknown[]).push(sam);
/** the account an ask names, refused where that cloud isn't this person's to open */
let shared = SHARED;
const refused = (named: string | null | undefined): string | null => (named ? (shared && named === sam.id ? null : 'forbidden') : OWN_BRAIN ? null : 'brain_off');
const computer = (): CloudComputer => CloudComputerSchema.parse({
  state: 'running', noticeSeq: 0,
  plan: { id: 'pro', name: 'Pro', interval: 'monthly', region: 'us', shape: { cpu: 2, memory: 4, disk: 40 } },
  computer: { id: 'inst_fake', region: 'us', publicUrl: cloud.publicUrl, hostName: 'AppuBot computer', recentWakes: [] },
});

const signedIn = (req: IncomingMessage) => (req.headers.cookie ?? '').split(/;\s*/).includes(`${COOKIE}=1`);
const json = (res: ServerResponse, status: number, body: unknown) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
const page = (res: ServerResponse, html: string) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(html); };

const server = createServer((req, res) => {
  void (async () => {
    const url = new URL(req.url ?? '/', 'http://x');
    const path = url.pathname.replace(/^\/app/, '');
    if (path === '/account/sign-in' && req.method === 'GET') {
      return page(res, '<!doctype html><meta name=viewport content="width=device-width"><title>Sign in</title><body style="font-family:system-ui;display:grid;place-items:center;height:100vh;margin:0"><form method=post><button style="font:inherit;padding:12px 24px;border-radius:999px;border:0;background:#111;color:#fff">Sign in (fake)</button></form>');
    }
    if (path === '/account/sign-in' && req.method === 'POST') {
      res.writeHead(303, { location: '/app', 'set-cookie': `${COOKIE}=1; Path=/app; HttpOnly; SameSite=Lax` });
      return res.end();
    }
    if (path === '/account/sign-out' && req.method === 'POST') {
      res.writeHead(200, { 'set-cookie': `${COOKIE}=; Path=/app; Max-Age=0`, 'content-type': 'application/json' });
      return res.end('{"ok":true}');
    }
    if (path.startsWith('/account')) return page(res, '<!doctype html><title>Account</title><body style="font-family:system-ui;padding:40px">The account pages live on appu.bot. <a href="/app">Back to AppuBot</a>');
    if (!path.startsWith('/v1/')) return json(res, 404, { error: { code: 'not_found', message: 'No such route.' } });
    if (path === '/v1/billing/catalog') return json(res, 404, { error: { code: 'not_found', message: 'No catalog here.' } });
    if (req.headers['x-appubot-web'] !== '1' || !signedIn(req)) return json(res, 401, { error: { code: 'unauthorized', message: 'Sign in again.' } });
    if (path === '/v1/overview') return json(res, 200, CloudOverviewSchema.parse({ account, computer: BRAIN ? { state: 'none', noticeSeq: 0 } : computer(), teams: shared ? [{ team: { ...sam, used: 2, minMembers: 1, maxMembers: 3, people: [], canManage: false }, computer: { state: 'stopped', noticeSeq: 0 }, brain: true }] : [], ...(OWN_BRAIN ? { brain: true } : {}) }));
    if (SHARED && path === '/v1/fake/unshare') {
      shared = false;
      (account.teams as unknown[]).length = 0;
      for (const ws of sharedSockets) { ws.send(JSON.stringify({ type: 'hello', ok: false, code: 'revoked', error: 'You’re no longer on this account.' })); ws.close(4003, 'removed from the account'); }
      return json(res, 200, { ok: true });
    }
    if (BRAIN && (path.startsWith('/v1/brain/gw/') || path.startsWith('/v1/brain/sandbox'))) {
      const no = refused(url.searchParams.get('account'));
      if (no) return json(res, 403, { error: { code: no, message: 'You can’t reach that account’s cloud.' } });
    }
    if (BRAIN && path === '/v1/brain/ticket' && req.method === 'POST') {
      const asked = JSON.parse(await new Promise<string>((ok) => { let b = ''; req.on('data', (c: Buffer) => { b += c; }); req.on('end', () => ok(b)); }) || '{}') as { account?: string };
      const no = refused(asked.account);
      if (no) return json(res, 403, { error: { code: no, message: 'You can’t reach that account’s cloud.' } });
      if (WEEK_OVER && !asked.account) return json(res, 403, { error: { code: 'free_ended', message: 'Choose a plan to keep your bots running in the cloud.' } });
      const ticket = randomBytes(18).toString('base64url');
      tickets.set(ticket, { until: Date.now() + 60_000, shared: !!asked.account });
      return json(res, 200, { ticket, expiresAt: Date.now() + 60_000 });
    }
    // the brain's plan and usage (Settings › Usage's cloud card): a free week four days from its end
    if (BRAIN && path === '/v1/brain' && req.method === 'GET') {
      const MB = 1024 * 1024;
      return json(res, 200, { enabled: true, plan: 'free', caps: { messagesPerDay: null, aiMessagesPerDay: null, historyDays: 7, brainStorageBytes: 20 * MB, storageBytes: 200 * MB, versions: 1, uploadMaxBytes: 10 * MB, computer: { cpu: 2, memory: 4096 }, computerMsLeft: 35 * 60_000, cloudEndsAt: NO_WEEK ? null : Date.now() + (WEEK_OVER ? -1 : 4.6) * 86_400_000, channels: true }, usage: { messagesToday: 0, aiMessagesToday: 0, storageBytes: 46 * MB, brainStorageBytes: 3 * MB, computerMsUsed: 25 * 60_000 }, home: null, ...REACH });
    }
    // Usage Credits (protocol credits.ts): Free's one, part used
    if (BRAIN && path === '/v1/credits' && req.method === 'GET') return json(res, 200, { left: 0.62, level: 'ok', month: null, bought: 0, restricted: [{ left: 0.62, total: 1, kinds: ['computer'] }] });
    if (BRAIN && path === '/v1/credits/history' && req.method === 'GET') return json(res, 200, { entries: [
      { id: 'c2', type: 'use', kind: 'computer', credits: -0.38, at: Date.now() - 7_200_000, until: Date.now() - 5_300_000, botName: 'Scout', computer: { cpu: 2, memory: 4 } },
      { id: 'c1', type: 'free', credits: 1, at: Date.now() - 86_400_000 },
    ] });
    if (BRAIN && path.startsWith('/v1/plans')) {
      const at = path.slice('/v1/plans'.length).split('/').filter(Boolean);
      const [a, b, c] = at;
      if (!a) return json(res, 200, { plans, signIn: planSignIn });
      if (a === 'sign-in' && b) {
        if (planSignIn?.id !== b) return json(res, 404, { error: { code: 'not_found', message: 'No such sign-in.' } });
        if (c === 'cancel') planSignIn = { ...planSignIn, state: 'cancelled' };
        if (c === 'code') { planSignIn = { ...planSignIn, codeBack: undefined }; planDone(planSignIn, 2_000); }
        return json(res, 200, planSignIn);
      }
      const plan = plans.find((p) => p.plan === a);
      if (!plan) return json(res, 404, { error: { code: 'not_found', message: 'No such plan.' } });
      if (b === 'disconnect') { plan.connection = null; return json(res, 200, { ok: true }); }
      if (plan.locked) return json(res, 403, { error: { code: 'plan_required', message: 'AI plans come with a paid plan.' } });
      const made: PlanSignIn = { id: `psi_${randomBytes(4).toString('hex')}`, plan: plan.plan, state: 'waiting', ...PLAN_LINKS[plan.plan], expiresAt: Date.now() + 15 * 60_000, message: null, startedAt: Date.now() };
      planSignIn = made;
      if (!made.codeBack) planDone(made, 8_000);
      return json(res, 200, { signIn: made, connection: null });
    }
    // the computer on demand (protocol sandbox.ts): made a while after a start, its screen `fakeScreen` below, its live socket nothing here
    if (BRAIN && path === '/v1/brain/sandbox' && req.method === 'GET') return json(res, 200, sandboxNow());
    if (SANDBOXES && path === '/v1/brain/sandbox/computers') return json(res, 200, { computers, max: 3 });
    if (SANDBOXES && path.startsWith('/v1/brain/sandbox/') && req.method === 'POST') {
      const body = JSON.parse(await new Promise<string>((ok) => { let b = ''; req.on('data', (c: Buffer) => { b += c; }); req.on('end', () => ok(b)); }) || '{}') as { id?: string; botId?: string; size?: SandboxComputer['size'] };
      const c = computers.find((x) => (body.id ? x.id === body.id : x.botId === body.botId));
      if (path.endsWith('/start')) {
        if (c && c.phase !== 'none') return json(res, 200, c);
        const made: SandboxComputer = { id: `sbx_${randomBytes(4).toString('hex')}`, size: body.size ?? '2x4', phase: 'starting', startedAt: Date.now(), ...(body.botId ? { botId: body.botId, botName: s.bots.list().find((b) => b.id === body.botId)?.name ?? 'Bot' } : {}), credits: 0, creditsPerHour: 1.18 };
        setComputers([...computers.filter((x) => x !== c), made]);
        const at = (phase: SandboxComputer['phase'], ms: number) => setTimeout(() => setComputers(computers.map((x) => (x.id === made.id ? { ...x, phase } : x))), ms);
        at('restoring', SANDBOX_MAKE_MS / 2);
        at('ready', SANDBOX_MAKE_MS);
        return json(res, 200, made);
      }
      if (path.endsWith('/stop')) { if (c) setComputers(computers.filter((x) => x !== c)); return json(res, 200, { phase: 'none' }); }
      if (c?.phase !== 'ready') return json(res, 409, { error: { code: 'not_ready', message: 'The computer isn’t ready yet.' } });
      return json(res, 200, { desktop: `ws://127.0.0.1:${PORT}/websockify?a37_token=fake`, live: 'ws://127.0.0.1:1/live', expiresAt: Date.now() + 60_000 });
    }
    if (BRAIN && path === '/v1/brain/sandbox/start' && req.method === 'POST') { if (sandbox.phase === 'none') { sandboxFails = false; setSandbox('starting'); } return json(res, 200, sandboxNow()); }
    if (BRAIN && path === '/v1/brain/sandbox/stop' && req.method === 'POST') { sandboxFails = url.searchParams.has('fail'); setSandbox('none'); return json(res, 200, sandboxNow()); }
    if (BRAIN && path === '/v1/brain/sandbox/screen' && req.method === 'POST') {
      if (devices.some((d) => d.state === 'on')) return json(res, 200, { desktop: `ws://127.0.0.1:${PORT}/websockify?a37_token=fake`, live: 'ws://127.0.0.1:1/live', expiresAt: Date.now() + 60_000 });
      if (sandbox.phase !== 'ready') return json(res, 409, { error: { code: 'not_ready', message: 'The computer isn’t ready yet.' } });
      return json(res, 200, { desktop: `ws://127.0.0.1:${PORT}/websockify?a37_token=fake`, live: 'ws://127.0.0.1:1/live', expiresAt: Date.now() + 60_000 });
    }
    if (path.startsWith('/v1/brain/gw/')) {
      if (!BRAIN) return json(res, 404, { error: { code: 'not_found', message: 'No such route.' } });
      return toCore(req, res, path.slice('/v1/brain/gw'.length) + url.search);
    }
    if (path === '/v1/account') return json(res, 200, account);
    if (path === '/v1/computer') return json(res, 200, computer());
    if (path === '/v1/computer/start') return json(res, 200, computer());
    if (path === '/v1/computer/pair' && req.method === 'POST') {
      const info = await s.devices.startPairing(300, { role: 'owner' });
      const host = new URL(cloud.publicUrl).host;
      return json(res, 200, CloudPairResponseSchema.parse({ code: info.code, key: info.connectKey ?? s.connect.key(), hosts: [host], port: Number(new URL(cloud.publicUrl).port), hostName: info.hostName, url: cloud.publicUrl, role: 'owner', expiresAt: info.expiresAt }));
    }
    const paired = () => CloudPairedDevicesSchema.parse({ devices: s.devices.list().map((d) => ({ id: d.id, name: d.name || 'Device', platform: d.platform, ...(d.pairedAt ? { pairedAt: d.pairedAt } : {}), ...(d.lastSeenAt ? { lastSeenAt: d.lastSeenAt } : {}) })), max: PAIRED_DEVICES_MAX });
    if (path === '/v1/computer/devices') return json(res, 200, paired());
    if (path === '/v1/computer/devices/remove' && req.method === 'POST') {
      const body = JSON.parse(await new Promise<string>((ok) => { let b = ''; req.on('data', (c: Buffer) => { b += c; }); req.on('end', () => ok(b)); })) as { id?: string };
      if (body.id) s.devices.revoke(body.id);
      return json(res, 200, paired());
    }
    return json(res, 404, { error: { code: 'not_found', message: `No fake for ${path}.` } });
  })().catch((e: unknown) => json(res, 500, { error: { code: 'internal', message: e instanceof Error ? e.message : String(e) } }));
});

/** the person's own AI plans (protocol planSignIn.ts) */
const PLAN_LINKS: Record<PlanId, { url: string; code: string | null; codeBack?: true }> = {
  chatgpt: { url: 'https://auth.openai.com/codex/device', code: 'WDJB-MJHT' }, copilot: { url: 'https://github.com/login/device', code: 'WDJB-MJHT' }, grok: { url: 'https://accounts.x.ai/device', code: 'WDJB-MJHT' },
  claude: { url: 'https://claude.ai/oauth/authorize?code=true', code: null, codeBack: true }, cursor: { url: 'https://cursor.com/loginDeepControl?mode=login', code: null },
};
const plans: PlanOption[] = (Object.keys(PLAN_LINKS) as PlanId[]).map((plan) => ({ plan, signIn: 'device', available: true, ...(process.env.FAKE_PLANS === 'locked' ? { locked: true as const } : {}), connection: null }));
let planSignIn: PlanSignIn | null = null;
const planDone = (s: PlanSignIn, ms: number): void => {
  setTimeout(() => {
    if (planSignIn?.id !== s.id || planSignIn.state !== 'waiting') return;
    planSignIn = { ...planSignIn, state: 'done' };
    plans.find((p) => p.plan === s.plan)!.connection = { plan: s.plan, state: 'connected', account: 'y***@example.com', tier: null, connectedAt: Date.now(), lastUsedAt: null };
  }, ms);
};

/** the brain's gateway, played by the core: its routes with the owner's token, as the brain answers with the session */
const tickets = new Map<string, { until: number; shared: boolean }>();
const sharedSockets = new Set<WebSocket>();
/** the shared plan's Usage Credits, asked over its connection; their history is its owner's */
const sharedCredits = { left: 412.5, level: 'ok', month: { left: 412.5, total: 500, endsAt: now + 23 * 86_400_000, next: 500 }, bought: 0, restricted: [] };
const SANDBOXES = BRAIN && process.env.FAKE_SANDBOXES === '1';
let computers: SandboxComputer[] = SANDBOXES ? [
  { id: 'sbx_1', size: '2x4', phase: 'ready', startedAt: now - 72 * 60_000, botId: s.bots.list().find((b) => b.name === 'Scout')!.id, botName: 'Scout', busy: true, credits: 1.42, creditsPerHour: 1.18 },
  { id: 'sbx_2', size: '4x16', phase: 'ready', startedAt: now - 9 * 60_000, credits: 0.62, creditsPerHour: 4.12 },
  { id: 'sbx_3', size: '4x8', phase: 'ready', startedAt: now - 4 * 60_000, botId: s.bots.list().find((b) => b.name === 'Scout')!.id, botName: 'Scout', number: 2, credits: 0.11, creditsPerHour: 1.66 },
] : [];
/** a change of the list, told as the brain tells it (`sandbox.computers`) */
function setComputers(next: SandboxComputer[]): void {
  computers = next;
  for (const ws of wire.clients) if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'event', event: 'sandbox.computers', payload: { computers, max: 3 }, seq: 0 }));
}
const SANDBOX_MAKE_MS = Number(process.env.FAKE_SANDBOX_MS ?? 20_000);
let sandbox: { phase: 'none' | 'starting' | 'restoring' | 'ready' | 'saving'; since: number } = { phase: 'none', since: Date.now() };
/** the last one ended with an error (`POST /v1/brain/sandbox/stop?fail=1`), as when a home didn't load */
let sandboxFails = false;
const sandboxNow = () => ({ phase: sandbox.phase, since: sandbox.since, ...(sandbox.phase === 'none' && sandboxFails ? { error: { code: 'failed' as const, message: 'Your files didn’t load. They’re still saved. Try again.' } } : {}) });
/** a phase change, told on every brain socket as the brain tells it (`sandbox.status`) */
function setSandbox(phase: typeof sandbox.phase): void {
  sandbox = { phase, since: Date.now() };
  if (phase === 'none') for (const ws of screens.clients) ws.close();
  for (const ws of wire.clients) if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'event', event: 'sandbox.status', payload: sandboxNow(), seq: 0 }));
  if (phase === 'starting') setTimeout(() => { if (sandbox.phase === 'starting') setSandbox('restoring'); }, SANDBOX_MAKE_MS / 2);
  if (phase === 'restoring') setTimeout(() => { if (sandbox.phase === 'restoring') setSandbox('ready'); }, SANDBOX_MAKE_MS / 2);
}
async function toCore(req: IncomingMessage, res: ServerResponse, rest: string): Promise<void> {
  const body = req.method === 'POST' ? await new Promise<Buffer>((ok) => { const b: Buffer[] = []; req.on('data', (c: Buffer) => b.push(c)); req.on('end', () => ok(Buffer.concat(b))); }) : undefined;
  const headers: Record<string, string> = { authorization: `Bearer ${core.ownerToken}` };
  for (const h of ['content-type', 'range']) { const v = req.headers[h]; if (typeof v === 'string') headers[h] = v; }
  const r = await fetch(`http://127.0.0.1:${core.gateway.port}${rest}`, { method: req.method, headers, ...(body ? { body: body as unknown as BodyInit } : {}) });
  const out: Record<string, string> = {};
  for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) { const v = r.headers.get(h); if (v) out[h] = v; }
  res.writeHead(r.status, out);
  res.end(Buffer.from(await r.arrayBuffer()));
}
interface BrainFrame { type?: string; token?: string; id?: string; method?: string; params?: Record<string, unknown> }

/** the devices the account's bots can work on (protocol workDevices.ts) */
const DEVICES = BRAIN && process.env.FAKE_DEVICES !== undefined;
const DAY = 86_400_000;
const device = (d: Partial<WorkDevice> & Pick<WorkDevice, 'id' | 'name'>): WorkDevice => ({ kind: 'stays', state: 'on', since: now, asks: 'full', using: [], createdAt: now - DAY, ...d });
let devices: WorkDevice[] = [
  device({ id: 'dev_1', name: 'Research box', shape: { cpu: 2, memory: 4, disk: 12 }, createdAt: now - 9 * DAY }),
  device({ id: 'dev_2', name: 'Build machine', state: 'asleep', shape: { cpu: 4, memory: 16, disk: 40 }, createdAt: now - 5 * DAY }),
  device({ id: 'dev_3', name: 'MacBook Pro', kind: 'laptop', state: 'offline', asks: 'ask', linkId: 'dev_3' }),
  device({ id: 'dev_4', name: 'Old projects', state: 'asleep', shape: { cpu: 2, memory: 4, disk: 12 }, held: { why: 'credits', deletesAt: now + 5 * DAY } }),
].slice(0, Number(process.env.FAKE_DEVICES ?? 0));
const [cpu = 0.2, memoryGb = 0.05, diskGb = 0.011] = (process.env.FAKE_DEVICE_RATES ?? '').split(',').filter(Boolean).map(Number);
const setDevices = (next: WorkDevice[]): void => {
  devices = next;
  for (const ws of wire.clients) if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'event', event: 'workDevices.updated', payload: { devices }, seq: 0 }));
};
const ofDevices = (c: BrainFrame): boolean => !!c.method?.startsWith('workDevices.') || (c.method === 'macFiles.link' && c.params?.everyBot === true);
function deviceCall(method: string, p: Record<string, unknown>): unknown {
  if (method === 'workDevices.list') {
    return {
      devices, rates: { cpu, memoryGb, diskGb }, max: 5, ...(process.env.FAKE_DEVICES_PLAN === 'free' ? { refused: 'plan', laptops: 'plan' } : {}),
      offers: [[2, 4, 12], [4, 8, 20], [4, 16, 40], [4, 32, 80]].map(([c, m, max]) => ({ cpu: c!, memory: m!, disk: { min: 12, max: max! } })),
    } satisfies WorkDevices;
  }
  const change = (id: string, patch: Partial<WorkDevice>): WorkDevice | undefined => { setDevices(devices.map((d) => (d.id === id ? { ...d, ...patch, since: Date.now() } : d))); return devices.find((d) => d.id === id); };
  const wake = (id: string): WorkDevice | undefined => { setTimeout(() => change(id, { state: 'on' }), 4_000); return change(id, { state: 'starting' }); };
  if (method === 'workDevices.make') {
    const id = `dev_${String(p.requestId)}`;
    if (!devices.some((d) => d.id === id)) setDevices([...devices, device({ id, name: String(p.name), state: 'starting', shape: p.shape as WorkDevice['shape'], createdAt: Date.now() })]);
    return wake(id);
  }
  // a laptop's app lends it to every bot
  if (method === 'macFiles.link') {
    const linkId = String(p.linkId);
    setDevices([...devices, device({ id: linkId, linkId, name: String(p.name), kind: 'laptop', asks: 'ask', createdAt: Date.now() })]);
    return { linked: { linkId, name: String(p.name), since: Date.now() } };
  }
  const id = String(p.id);
  if (method === 'workDevices.delete') { setDevices(devices.filter((d) => d.id !== id)); return { ok: true }; }
  if (method === 'workDevices.wake') return wake(id);
  if (method === 'workDevices.sleep') return change(id, { state: 'asleep' });
  return change(id, { ...(p.name ? { name: String(p.name) } : {}), ...(p.asks ? { asks: p.asks as WorkDevice['asks'] } : {}) });
}
/** the hello of a cloud that keeps devices names them */
function withDevices(text: string): string {
  if (!text.startsWith('{"type":"hello"')) return text;
  const f = JSON.parse(text) as { ok?: boolean; features?: string[] };
  return f.ok ? JSON.stringify({ ...f, features: [...(f.features ?? []), WORK_DEVICES_FEATURE, ...(process.env.FAKE_BOT_COMPUTER === '1' ? [BOT_COMPUTER_FEATURE] : [])] }) : text;
}
const wire = new WebSocketServer({ noServer: true });
function brainSocket(req: IncomingMessage, socket: import('node:stream').Duplex, head: Buffer): void {
  const ticket = new URL(req.url ?? '/', 'http://x').searchParams.get('ticket') ?? '';
  const given = tickets.get(ticket);
  tickets.delete(ticket);
  if (!given || given.until < Date.now()) { socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n'); return; }
  wire.handleUpgrade(req, socket, head, (ws) => {
    if (given.shared) { sharedSockets.add(ws); ws.on('close', () => sharedSockets.delete(ws)); }
    const upstream = new WebSocket(`ws://127.0.0.1:${core.gateway.port}/ws`);
    const early: string[] = [];
    upstream.on('open', () => { for (const m of early.splice(0)) upstream.send(m); });
    upstream.on('message', (m) => ws.send(DEVICES ? withDevices(String(m)) : String(m)));
    upstream.on('close', (code, reason) => ws.close(code === 1005 ? 1000 : code, String(reason)));
    ws.on('message', (m) => {
      let text = String(m);
      // the ticket stood in for the session: the core's hello takes its own token
      try {
        const f = JSON.parse(text) as BrainFrame & { items?: BrainFrame[] };
        if (f.type === 'connect') text = JSON.stringify({ ...f, token: core.ownerToken });
        else if (DEVICES && (f.type === 'batch' ? f.items ?? [] : [f]).some(ofDevices)) {
          const calls = f.type === 'batch' ? f.items ?? [] : [f];
          const rest = calls.filter((c) => !ofDevices(c));
          for (const c of calls) if (!rest.includes(c)) ws.send(JSON.stringify({ type: 'res', id: c.id, ok: true, result: deviceCall(c.method!, c.params ?? {}) }));
          if (!rest.length) return;
          text = JSON.stringify({ ...f, items: rest });
        } else if (given.shared) {
          const calls = f.type === 'batch' ? f.items ?? [] : [f];
          const rest = calls.filter((c) => !c.method?.startsWith('credits.'));
          for (const c of calls) if (!rest.includes(c)) ws.send(JSON.stringify({ type: 'res', id: c.id, ...(c.method === 'credits.get' ? { ok: true, result: sharedCredits } : { ok: false, error: { code: 'forbidden', message: 'This connection can’t do that.' } }) }));
          if (!rest.length) return;
          text = JSON.stringify(f.type === 'batch' ? { ...f, items: rest } : f);
        }
      } catch { /* not JSON: passed on */ }
      if (upstream.readyState === WebSocket.OPEN) upstream.send(text); else early.push(text);
    });
    ws.on('close', () => upstream.close());
  });
}

/** a computer's screen: the smallest VNC server (RFB 3.8, no password) with one still picture, 1280×800 */
const screens = new WebSocketServer({ noServer: true });
function fakeScreen(ws: WebSocket): void {
  const W = 1280, H = 800;
  const picture = Buffer.alloc(12 + W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const i = 12 + (y * W + x) * 4;
    const bar = y < 28, win = x > 200 && x < 1080 && y > 120 && y < 660, title = win && y < 156;
    const [r, g, b] = bar ? [24, 24, 27] : title ? [228, 228, 231] : win ? [250, 250, 250] : [70 + (x >> 4), 90 + (y >> 4), 170];
    picture[i] = r!; picture[i + 1] = g!; picture[i + 2] = b!; picture[i + 3] = 255;
  }
  let step: 'version' | 'security' | 'init' | 'on' = 'version';
  ws.send(Buffer.from('RFB 003.008\n'));
  ws.on('message', (data, binary) => {
    if (!binary) return; // the viewers' control channel
    const m = data as Buffer;
    if (step === 'version') { step = 'security'; ws.send(Buffer.from([1, 1])); return; }
    if (step === 'security') { step = 'init'; ws.send(Buffer.from([0, 0, 0, 0])); return; }
    if (step === 'init') {
      step = 'on';
      const name = Buffer.from('AppuBot computer');
      const init = Buffer.alloc(24);
      init.writeUInt16BE(W, 0); init.writeUInt16BE(H, 2);
      // 32 bits, depth 24, little endian, true colour, red first
      init.set([32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 0, 8, 16], 4);
      init.writeUInt32BE(name.length, 20);
      ws.send(Buffer.concat([init, name]));
      return;
    }
    // each message asks for what it asks for; only a whole picture is answered (nothing here ever changes)
    for (let i = 0; i < m.length;) {
      const t = m[i]!;
      if (t === 3 && m[i + 1] === 0) {
        picture.writeUInt16BE(W, 4); picture.writeUInt16BE(H, 6);
        ws.send(Buffer.concat([Buffer.from([0, 0, 0, 1]), picture]));
      }
      i += t === 0 ? 20 : t === 2 ? 4 + 4 * m.readUInt16BE(i + 2) : t === 3 ? 10 : t === 4 ? 8 : t === 5 ? 6 : m.length;
    }
  });
}

const push = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
  if (/^\/websockify/.test(req.url ?? '')) { screens.handleUpgrade(req, socket, head, fakeScreen); return; }
  if (BRAIN && /^\/app\/v1\/brain\/gw\/ws/.test(req.url ?? '')) { brainSocket(req, socket, head); return; }
  if (!/^\/app\/v1\/presence/.test(req.url ?? '') || !signedIn(req)) { socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n'); return; }
  push.handleUpgrade(req, socket, head, (ws) => ws.on('message', (m) => { if (String(m) === 'ping') ws.send('pong'); }));
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`fake account on http://127.0.0.1:${PORT}/app, its computer at ${cloud.publicUrl}`);
  console.log(`now: APPUBOT_WEB_BACKEND=http://127.0.0.1:${PORT} pnpm dev:web, and open http://localhost:5199/app`);
});
const stop = async () => { server.close(); await core.stop().catch(() => undefined); rmSync(root, { recursive: true, force: true }); process.exit(0); };
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
