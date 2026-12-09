/**
 * A stand-in for Photon in tests: its OAuth server (dynamic registration, PKCE code exchange, rotating refresh tokens,
 * revocation), the slice of its API a bot's iMessage uses, and its Socket.IO event stream (a real socket.io server,
 * so the client is held to the protocol Photon speaks). Everything a test may check is recorded.
 */
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Server as SocketServer, type Socket } from 'socket.io';

export const FAKE_PROJECT = 'pho_prj_fake1';
export const FAKE_ORG = 'pho_org_fake1';

export interface FakeAssignment { id: string; handle: string; assignedPhoneNumber: string; releasedAt?: string }

export class PhotonFake {
  origin = '';
  private http: Server;
  private io: SocketServer;
  private seq = 0;
  /** what the tests read */
  clients: { id: string; redirect: string }[] = [];
  codes = new Map<string, { clientId: string; redirect: string; challenge: string }>();
  /** the refresh tokens still good (each is good once) */
  refreshes = new Set<string>();
  access = new Set<string>();
  issued: string[] = [];
  revoked: string[] = [];
  projects: { projectId: string; name: string; organizationId: string }[] = [];
  assignments: FakeAssignment[] = [];
  sent: { projectId: string; body: { spaceId: string; senderId: string; content: Record<string, unknown> } }[] = [];
  reads: { spaceId: string; actorId?: string }[] = [];
  uploads: { id: string; contentType: string; filename?: string; sizeBytes: number; data: Buffer }[] = [];
  files = new Map<string, { contentType: string; filename?: string; data: Buffer }>();
  subscribes: { startSeq: number; apiVersion: string }[] = [];
  sockets: Socket[] = [];
  /** answers the next assignment with "billing still being set up" this many times */
  billingPending = 0;
  /** how long access tokens last (seconds) */
  expiresIn = 300;
  private n = 0;

  constructor() {
    this.http = createServer((req, res) => { void this.route(req, res).catch((e) => this.json(res, 500, { code: 'INTERNAL', detail: String(e) })); });
    this.io = new SocketServer(this.http, { path: `/v1/projects/${FAKE_PROJECT}/events/ws`, transports: ['websocket'], addTrailingSlash: false });
    this.io.use((socket, next) => {
      const auth = String(socket.handshake.headers.authorization ?? '');
      if (!this.access.has(auth.replace(/^Bearer /, ''))) return next(new Error('unauthorized'));
      next();
    });
    this.io.on('connection', (socket) => {
      this.sockets.push(socket);
      socket.on('subscribe', (p: { startSeq: number; apiVersion: string }, ack: (r: unknown) => void) => {
        this.subscribes.push(p);
        ack({ ok: true, projectId: FAKE_PROJECT, apiVersion: p.apiVersion, connectionId: socket.id, startSeq: p.startSeq || this.seq, limits: { maxFrameBytes: 1572864, maxReplyBodyBytes: 1048576 } });
      });
    });
  }

  async listen(): Promise<void> {
    await new Promise<void>((r) => this.http.listen(0, '127.0.0.1', () => r()));
    this.origin = `http://127.0.0.1:${(this.http.address() as AddressInfo).port}`;
  }

  async close(): Promise<void> {
    await this.io.close();
    await new Promise<void>((r) => this.http.close(() => r()));
  }

  /** a message from `handle` reaches the line: an event on every open stream */
  deliver(object: Record<string, unknown>): number {
    const seq = ++this.seq;
    const event = { id: `pho_evt_${seq}`, type: 'message.received', data: { organizationId: FAKE_ORG, projectId: FAKE_PROJECT, object } };
    for (const s of this.sockets) if (s.connected) s.emit('delivery', event, { seq, replyExpected: false });
    return seq;
  }

  /** a text from `handle` in conversation `space` */
  text(handle: string, text: string, space = 'pho_spc_1'): number {
    return this.deliver(this.message(handle, space, { type: 'text', format: 'plain', text }));
  }

  message(handle: string, space: string, content: Record<string, unknown>): Record<string, unknown> {
    return {
      id: `pho_msg_${++this.n}`, platform: 'imessage', projectId: FAKE_PROJECT, status: 'received', content,
      sentBy: { id: 'pho_usr_human', handle, kind: 'human', platform: 'imessage' },
      receivedBy: { id: 'pho_usr_agent', handle: '+14155550188', kind: 'agent', platform: 'imessage' },
      space: { id: space, kind: 'direct', platform: 'imessage' },
    };
  }

  /** a file the person sent, stored for download */
  file(contentType: string, filename: string, data: Buffer): string {
    const id = `pho_att_in${++this.n}`;
    this.files.set(id, { contentType, filename, data });
    return id;
  }

  dropSockets(): void { for (const s of this.sockets) s.disconnect(true); this.sockets = []; }

  private json(res: ServerResponse, status: number, body: unknown): void {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  }

  private async body(req: IncomingMessage): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    return Buffer.concat(chunks);
  }

  private tokens(clientId: string): Record<string, unknown> {
    const access = `at_${++this.n}`;
    const refresh = `rt_${clientId}_${this.n}`;
    this.access.add(access);
    this.refreshes.add(refresh);
    this.issued.push(refresh);
    return { access_token: access, token_type: 'bearer', expires_in: this.expiresIn, refresh_token: refresh, scope: 'offline_access project:read' };
  }

  private async route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', this.origin);
    const path = url.pathname;
    const raw = await this.body(req);
    const form = () => new URLSearchParams(raw.toString());
    if (req.method === 'POST' && path === '/oauth2/register') {
      const b = JSON.parse(raw.toString()) as { redirect_uris: string[]; client_name: string };
      const id = `cli_${this.clients.length + 1}`;
      this.clients.push({ id, redirect: b.redirect_uris[0]! });
      return this.json(res, 201, { client_id: id, redirect_uris: b.redirect_uris, token_endpoint_auth_method: 'none' });
    }
    if (req.method === 'POST' && path === '/oauth2/token') {
      const f = form();
      if (f.get('grant_type') === 'authorization_code') {
        const c = this.codes.get(f.get('code') ?? '');
        const verifier = f.get('code_verifier') ?? '';
        const ok = c && c.clientId === f.get('client_id') && c.redirect === f.get('redirect_uri') && createHash('sha256').update(verifier).digest('base64url') === c.challenge;
        if (!ok) return this.json(res, 400, { error: 'invalid_grant' });
        this.codes.delete(f.get('code')!);
        return this.json(res, 200, this.tokens(c.clientId));
      }
      if (f.get('grant_type') === 'refresh_token') {
        const rt = f.get('refresh_token') ?? '';
        if (!this.refreshes.delete(rt)) return this.json(res, 400, { error: 'invalid_grant' });
        return this.json(res, 200, this.tokens(f.get('client_id') ?? ''));
      }
      return this.json(res, 400, { error: 'unsupported_grant_type' });
    }
    if (req.method === 'POST' && path === '/oauth2/revoke') {
      const tk = form().get('token') ?? '';
      this.revoked.push(tk);
      this.refreshes.delete(tk);
      return this.json(res, 200, {});
    }
    // the API: a good access token, the API version and (for changes) an idempotency key
    const auth = String(req.headers.authorization ?? '').replace(/^Bearer /, '');
    if (!this.access.has(auth)) return this.json(res, 401, { code: 'NOT_AUTHENTICATED', status: 401 });
    if (req.headers['photon-version'] !== '2026-07-01') return this.json(res, 400, { code: 'INVALID_API_VERSION' });
    if (req.method === 'GET' && path === '/v1/organizations/current') return this.json(res, 200, { organizationId: FAKE_ORG, name: 'Asha’s org' });
    const projects = /^\/v1\/organizations\/([^/]+)\/projects$/.exec(path);
    if (projects) {
      if (req.method === 'GET') return this.json(res, 200, { projects: this.projects.filter((p) => !url.searchParams.get('query') || p.name.includes(url.searchParams.get('query')!)) });
      const b = JSON.parse(raw.toString()) as { name: string };
      const p = { projectId: FAKE_PROJECT, name: b.name, organizationId: projects[1]! };
      this.projects.push(p);
      return this.json(res, 201, p);
    }
    const lines = /^\/v1\/projects\/([^/]+)\/platforms\/imessage\/assignments(?:\/([^/]+))?$/.exec(path);
    if (lines) {
      if (req.method === 'GET') return this.json(res, 200, { assignments: this.assignments });
      if (req.method === 'DELETE') {
        const a = this.assignments.find((x) => x.id === lines[2]);
        if (a) a.releasedAt = new Date().toISOString();
        return this.json(res, 200, a ?? {});
      }
      if (this.billingPending > 0) { this.billingPending--; return this.json(res, 503, { code: 'BILLING_ENTITLEMENTS_PENDING', status: 503, title: 'Billing Entitlements Pending' }); }
      const b = JSON.parse(raw.toString()) as { handle: string };
      if (this.assignments.filter((a) => !a.releasedAt).length >= 25) return this.json(res, 409, { code: 'SHARED_LINE_CAP_EXCEEDED', status: 409 });
      const a: FakeAssignment = { id: `pho_asg_${++this.n}`, handle: b.handle, assignedPhoneNumber: '+14155550188' };
      this.assignments.push(a);
      return this.json(res, 201, { ...a, optIn: { state: 'pending' }, platform: 'imessage', projectId: lines[1] });
    }
    const msgs = /^\/v1\/projects\/([^/]+)\/messages$/.exec(path);
    if (msgs && req.method === 'POST') {
      if (!req.headers['idempotency-key']) return this.json(res, 400, { code: 'IDEMPOTENCY_KEY_REQUIRED' });
      const body = JSON.parse(raw.toString()) as PhotonFake['sent'][number]['body'];
      this.sent.push({ projectId: msgs[1]!, body });
      return this.json(res, 202, { id: `pho_msg_out${++this.n}`, status: 'dispatched' });
    }
    const read = /^\/v1\/projects\/[^/]+\/spaces\/([^/]+)\/read$/.exec(path);
    if (read && req.method === 'POST') { this.reads.push({ spaceId: read[1]!, actorId: url.searchParams.get('actorId') ?? undefined }); return this.json(res, 200, {}); }
    if (req.method === 'POST' && /^\/v1\/projects\/[^/]+\/attachments$/.test(path)) {
      const type = String(req.headers['content-type'] ?? '');
      const boundary = /boundary=([^;]+)/.exec(type)?.[1];
      if (!type.startsWith('multipart/related') || !boundary) return this.json(res, 400, { code: 'INVALID_REQUEST' });
      const text = raw.toString('latin1');
      const [, jsonPart, filePart] = text.split(`--${boundary}`);
      const meta = JSON.parse(jsonPart!.split('\r\n\r\n')[1]!.trim()) as { contentType: string; filename?: string; sizeBytes: number };
      const data = Buffer.from(filePart!.slice(filePart!.indexOf('\r\n\r\n') + 4, -2), 'latin1');
      if (data.length !== meta.sizeBytes) return this.json(res, 422, { code: 'VALIDATION_FAILED' });
      const id = `pho_att_${++this.n}`;
      this.uploads.push({ id, ...meta, data });
      return this.json(res, 201, { id, ...meta, projectId: FAKE_PROJECT, createdAt: '', updatedAt: '' });
    }
    const att = /^\/v1\/projects\/[^/]+\/attachments\/([^/]+)(\/content)?$/.exec(path);
    if (att && req.method === 'GET') {
      const f = this.files.get(att[1]!);
      if (!f) return this.json(res, 404, { code: 'ATTACHMENT_NOT_FOUND' });
      if (att[2]) { res.writeHead(200, { 'content-type': f.contentType }); res.end(f.data); return; }
      return this.json(res, 200, { id: att[1], contentType: f.contentType, filename: f.filename, sizeBytes: f.data.length });
    }
    return this.json(res, 404, { code: 'RESOURCE_NOT_FOUND', detail: `${req.method} ${path}` });
  }

  /** the browser's part: Photon's consent approved, the code made for the authorize link's client and challenge */
  approve(authorizeUrl: string): { code: string; state: string } {
    const u = new URL(authorizeUrl);
    const code = `code_${++this.n}`;
    this.codes.set(code, { clientId: u.searchParams.get('client_id')!, redirect: u.searchParams.get('redirect_uri')!, challenge: u.searchParams.get('code_challenge')! });
    return { code, state: u.searchParams.get('state')! };
  }
}
