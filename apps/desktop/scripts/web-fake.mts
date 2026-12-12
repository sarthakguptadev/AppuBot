/**
 * The web build against a stand-in account and a real computer, all on this machine: `pnpm dev:web:fake`.
 * One process runs the desktop's own core headless as the "cloud computer" (a fake agent that answers every message
 * with a scripted turn, an approval included) and a small account backend in front of it: a fake sign-in that sets a
 * session cookie, `/v1/overview`, `/v1/computer/pair` (a real pairing code from the core), `/v1/computer/start` and the
 * `/v1/presence` socket. The web app pairs and talks to the core over the real end-to-end channel at `/secure`.
 * Then `APPUBOT_WEB_BACKEND=http://127.0.0.1:8799 pnpm dev:web` and open http://localhost:5199/app.
 * Nothing here reaches a real service, and every file it writes is under a temporary folder.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocketServer } from 'ws';
import { CloudComputerSchema, CloudOverviewSchema, CloudPairedDevicesSchema, CloudPairResponseSchema, PAIRED_DEVICES_MAX, type CloudComputer } from '@appubot/protocol';
import { createCore } from '../src/main/core/app';
import type { CloudDeps } from '../src/main/core/context';
import { FakeRuntime } from '../src/main/core/testing/fakeRuntime';
import { silentLogger } from '../src/main/core/util';

const PORT = Number(process.env.FAKE_PORT ?? 8799);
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

const now = Date.now();
const account = { id: 'acct_fake', email: 'you@example.com', name: 'You', createdAt: now - 86_400_000, status: 'active' as const, plan: 'pro' as const, interval: 'monthly' as const, region: 'us' as const, subscription: { status: 'active' as const, plan: 'pro' as const, interval: 'monthly' as const, periodStart: now - 86_400_000, periodEnd: now + 29 * 86_400_000, cancelAtPeriodEnd: false }, signupsOpen: true, emailVerified: true, teams: [] };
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
    if (path === '/v1/overview') return json(res, 200, CloudOverviewSchema.parse({ account, computer: computer(), teams: [] }));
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

const push = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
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
