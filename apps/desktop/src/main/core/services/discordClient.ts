/**
 * One bot's Discord account, by its bot token: the REST API for what it says, and the gateway (a websocket Discord
 * keeps open to us, with heartbeats, resumed after a drop) for what people write. Direct messages and messages that
 * mention it come in; replies quote the message they answer; questions and approvals are buttons (their presses come
 * through the gateway too); an 👀 reaction and "typing…" show it is on it; attachments go both ways.
 */
import { readFile } from 'node:fs/promises';
import WebSocket from 'ws';
import { discordChunks, discordInviteUrl } from '@appubot/chat-core';
import type { Button, MessengerFace, MessengerTransport, OutFile, Place, TransportDeps } from './messengers';
import { SignInError } from './messengers';
import { t } from '../i18n';
import type { WorkflowRole } from '@appubot/protocol';

const API = 'https://discord.com/api/v10';
/** guilds, guild messages, direct messages, message content */
export const DISCORD_INTENTS = (1 << 0) | (1 << 9) | (1 << 12) | (1 << 15);
const RECONNECT_MS = [1000, 2000, 5000, 15_000, 30_000, 60_000];
/** close codes after which connecting again can't help */
const FATAL = new Set([4004, 4010, 4011, 4012, 4013, 4014]);
const EYES = encodeURIComponent('👀');

interface DUser { id: string; username: string; global_name?: string | null; bot?: boolean }
interface DMessage {
  id: string; channel_id: string; guild_id?: string; author: DUser; content: string;
  mentions?: { id: string }[]; member?: { roles?: string[] }; attachments?: { url: string; filename: string; content_type?: string; size?: number }[];
}

export class DiscordClient implements MessengerTransport {
  /** what a bot may send without a boosted server */
  readonly uploadMax = 10 * 1024 * 1024;
  private ws: WebSocket | null = null;
  private stopped = false;
  private me: DUser | null = null;
  private seq: number | null = null;
  private session: { id: string; url: string } | null = null;
  private beat: ReturnType<typeof setInterval> | null = null;
  private acked = true;
  private tries = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private typing = new Map<string, ReturnType<typeof setInterval>>();

  constructor(private token: string, private deps: TransportDeps) {}

  async start(): Promise<MessengerFace> {
    this.stopped = false;
    this.me = await this.rest('GET', '/users/@me') as DUser;
    const app = await this.rest('GET', '/oauth2/applications/@me').catch(() => null) as { id?: string } | null;
    const gw = await this.rest('GET', '/gateway/bot').catch(() => null) as { url?: string } | null;
    this.open(gw?.url ?? 'wss://gateway.discord.gg');
    return { handle: this.me.username, ...(app?.id ? { link: discordInviteUrl(app.id) } : {}) };
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    for (const t of this.typing.values()) clearInterval(t);
    this.typing.clear();
    this.drop();
  }

  /* ---------------------------------------------------------- the gateway */

  private drop(): void {
    if (this.beat) clearInterval(this.beat);
    this.beat = null;
    const ws = this.ws;
    this.ws = null;
    ws?.removeAllListeners();
    ws?.on('error', () => undefined);
    ws?.terminate();
  }

  private open(base: string): void {
    const ws = new WebSocket(`${base.replace(/\/+$/, '')}/?v=10&encoding=json`);
    this.ws = ws;
    ws.on('message', (data) => this.onFrame(ws, String(data)));
    ws.on('error', (e) => this.deps.events.log(`gateway error: ${e.message}`));
    ws.on('close', (code) => { if (this.ws === ws) this.closed(code); });
  }

  private closed(code: number): void {
    this.drop();
    if (this.stopped) return;
    if (code === 4004) { this.deps.events.failed(new SignInError(t('messengers.discord.tokenRefused'))); return; }
    if (code === 4014) { this.deps.events.failed(new Error(t('messengers.discord.intent'))); return; }
    if (FATAL.has(code)) { this.deps.events.failed(new Error(`Discord closed the connection (${code})`)); return; }
    // these codes end the session: start a new one rather than resume
    if (code === 4007 || code === 4009) this.session = null;
    this.deps.events.status('connecting');
    const ms = RECONNECT_MS[Math.min(this.tries, RECONNECT_MS.length - 1)]!;
    this.tries += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.stopped) this.open(this.session?.url ?? 'wss://gateway.discord.gg');
    }, ms);
    this.reconnectTimer.unref?.();
  }

  private send(ws: WebSocket, op: number, d: unknown): void {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ op, d }));
  }

  private onFrame(ws: WebSocket, raw: string): void {
    let f: { op: number; d: any; s?: number | null; t?: string | null };
    try { f = JSON.parse(raw); } catch { return; }
    if (typeof f.s === 'number') this.seq = f.s;
    switch (f.op) {
      case 10: {
        const every = Number(f.d?.heartbeat_interval) || 41_250;
        this.acked = true;
        if (this.beat) clearInterval(this.beat);
        const beat = () => {
          // no answer to the last beat: the connection is a zombie, so close it and resume
          if (!this.acked) { ws.close(4000); return; }
          this.acked = false;
          this.send(ws, 1, this.seq);
        };
        setTimeout(beat, Math.floor(every * Math.random())).unref?.();
        this.beat = setInterval(beat, every);
        this.beat.unref?.();
        if (this.session) this.send(ws, 6, { token: this.token, session_id: this.session.id, seq: this.seq });
        else this.send(ws, 2, { token: this.token, intents: DISCORD_INTENTS, properties: { os: process.platform, browser: 'AppuBot', device: 'AppuBot' } });
        return;
      }
      case 11: this.acked = true; return;
      case 1: this.send(ws, 1, this.seq); return;
      case 7: ws.close(4000); return;
      case 9: {
        if (!f.d) { this.session = null; this.seq = null; }
        setTimeout(() => { if (this.ws === ws) ws.close(4000); }, 1000 + Math.random() * 4000).unref?.();
        return;
      }
      case 0: this.dispatch(f.t ?? '', f.d); return;
    }
  }

  private dispatch(type: string, d: any): void {
    if (type === 'READY') {
      this.session = { id: d.session_id, url: d.resume_gateway_url };
      if (d.user) this.me = d.user;
      this.tries = 0;
      this.deps.events.status('connected');
    } else if (type === 'RESUMED') {
      this.tries = 0;
      this.deps.events.status('connected');
    } else if (type === 'MESSAGE_CREATE') this.onMessage(d as DMessage);
    else if (type === 'INTERACTION_CREATE') void this.onInteraction(d).catch(() => undefined);
  }

  private onMessage(m: DMessage): void {
    const me = this.me;
    if (!me || m.author.bot || m.author.id === me.id) return;
    // in a server only what mentions the bot; every direct message
    if (m.guild_id && !m.mentions?.some((x) => x.id === me.id)) return;
    const text = m.content.replace(new RegExp(`<@!?${me.id}>`, 'g'), '').trim();
    const files = (m.attachments ?? []).map((a) => ({
      name: a.filename, mime: a.content_type, size: a.size,
      fetch: async () => {
        const r = await this.deps.fetch(a.url, { signal: AbortSignal.timeout(120_000) });
        if (!r.ok) throw new Error(`download failed (${r.status})`);
        return new Uint8Array(await r.arrayBuffer());
      },
    }));
    this.deps.events.message({ place: { conv: m.channel_id, replyTo: m.id }, user: { id: m.author.id, name: m.author.global_name || m.author.username }, text, files, ...(m.member?.roles ? { roles: m.member.roles } : {}) });
  }

  private async onInteraction(d: any): Promise<void> {
    if (d?.type !== 3 || !d.data?.custom_id || !d.message?.id) return;
    // acknowledged at once (Discord gives 3 s); the message is changed afterwards
    await this.rest('POST', `/interactions/${d.id}/${d.token}/callback`, { type: 6 }).catch(() => undefined);
    const user: DUser | undefined = d.user ?? d.member?.user;
    if (!user) return;
    this.deps.events.button({ place: { conv: d.channel_id }, user: { id: user.id, name: user.global_name || user.username }, data: d.data.custom_id, ref: d.message.id });
  }

  /* ------------------------------------------------------------ the API */

  private async rest(method: string, path: string, body?: unknown, again = true): Promise<unknown> {
    const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
    const res = await this.deps.fetch(API + path, {
      method,
      headers: { Authorization: `Bot ${this.token}`, ...(body !== undefined && !isForm ? { 'Content-Type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: isForm ? body : JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(isForm ? 300_000 : 30_000),
    });
    if (res.status === 429 && again) {
      const j = await res.json().catch(() => ({})) as { retry_after?: number };
      await new Promise((r) => setTimeout(r, Math.min(60, j.retry_after ?? 1) * 1000));
      return this.rest(method, path, body, false);
    }
    if (res.status === 401) throw new SignInError(t('messengers.discord.tokenRefused'));
    if (res.status === 204) return null;
    const j = await res.json().catch(() => null) as { message?: string } | null;
    if (!res.ok) throw new Error(`Discord: ${j?.message ?? res.status}`);
    return j;
  }

  /** the roles of the servers the bot is in (the first 20), highest first, without @everyone and the bots' own */
  async roles(): Promise<WorkflowRole[]> {
    const guilds = (await this.rest('GET', '/users/@me/guilds?limit=200') as { id: string; name: string }[] | null) ?? [];
    const out: WorkflowRole[] = [];
    for (const g of guilds.slice(0, 20)) {
      const list = (await this.rest('GET', `/guilds/${g.id}/roles`) as { id: string; name: string; position: number; managed?: boolean }[] | null) ?? [];
      for (const r of list.filter((x) => x.id !== g.id && !x.managed).sort((a, b) => b.position - a.position)) out.push({ id: r.id, name: r.name, ...(guilds.length > 1 ? { server: g.name } : {}) });
    }
    return out;
  }

  async sendText(p: Place, md: string): Promise<void> {
    let first = true;
    for (const content of discordChunks(md)) {
      await this.rest('POST', `/channels/${p.conv}/messages`, { content, allowed_mentions: { parse: [] }, ...(first && p.replyTo ? { message_reference: { message_id: p.replyTo, fail_if_not_exists: false } } : {}) });
      first = false;
    }
  }

  async sendButtons(p: Place, md: string, buttons: Button[]): Promise<string | undefined> {
    const rows: unknown[] = [];
    for (let i = 0; i < Math.min(buttons.length, 25); i += 5) {
      rows.push({ type: 1, components: buttons.slice(i, i + 5).map((b) => ({ type: 2, custom_id: b.data, label: b.label.slice(0, 80), style: b.style === 'danger' ? 4 : b.style === 'primary' ? 1 : 2 })) });
    }
    const r = await this.rest('POST', `/channels/${p.conv}/messages`, { content: discordChunks(md)[0] ?? '', components: rows, allowed_mentions: { parse: [] } }) as { id?: string };
    return r?.id;
  }

  async finishButtons(p: Place, ref: string, md: string): Promise<void> {
    await this.rest('PATCH', `/channels/${p.conv}/messages/${ref}`, { content: discordChunks(md)[0] ?? '', components: [] });
  }

  async react(p: Place, emoji: string): Promise<void> {
    await this.rest('PUT', `/channels/${p.conv}/messages/${p.replyTo}/reactions/${encodeURIComponent(emoji)}/@me`);
  }

  working(p: Place, on: boolean): void {
    const prev = this.typing.get(p.conv);
    if (prev) { clearInterval(prev); this.typing.delete(p.conv); }
    if (p.replyTo) void this.rest(on ? 'PUT' : 'DELETE', `/channels/${p.conv}/messages/${p.replyTo}/reactions/${EYES}/@me`).catch(() => undefined);
    if (!on) return;
    // "typing…" lasts 10 s: kept up until the reply goes out (at most 15 minutes)
    const started = Date.now();
    const tick = () => {
      if (Date.now() - started > 15 * 60_000) { clearInterval(timer); this.typing.delete(p.conv); return; }
      void this.rest('POST', `/channels/${p.conv}/typing`).catch(() => undefined);
    };
    const timer = setInterval(tick, 8000);
    timer.unref?.();
    this.typing.set(p.conv, timer);
    tick();
  }

  async sendFile(p: Place, f: OutFile): Promise<void> {
    const form = new FormData();
    form.set('payload_json', JSON.stringify({
      ...(f.caption ? { content: f.caption.slice(0, 2000) } : {}), allowed_mentions: { parse: [] }, attachments: [{ id: 0, filename: f.name }],
      ...(p.replyTo ? { message_reference: { message_id: p.replyTo, fail_if_not_exists: false } } : {}),
    }));
    form.set('files[0]', new Blob([await readFile(f.path)], { type: f.mime }), f.name);
    await this.rest('POST', `/channels/${p.conv}/messages`, form);
  }

  async openDm(userId: string): Promise<string> {
    const r = await this.rest('POST', '/users/@me/channels', { recipient_id: userId }) as { id?: string };
    if (!r?.id) throw new Error('Discord gave no conversation');
    return r.id;
  }
}
