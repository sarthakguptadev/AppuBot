/**
 * One bot's Slack app: its Web API (the bot token, xoxb-) and Socket Mode (the app-level token, xapp-), a websocket
 * Slack opens toward us, so no public address is needed. Direct messages and mentions come in (each acknowledged at
 * once, as Socket Mode asks, and taken once even when Slack sends it again); replies go back in the message's
 * thread; questions and approvals are buttons; a reaction shows the bot is on it; files go both ways.
 */
import { readFile } from 'node:fs/promises';
import WebSocket from 'ws';
import { slackChunks, slackMrkdwn } from '@appubot/chat-core';
import type { Button, MessengerFace, MessengerTransport, OutFile, Place, TransportDeps } from './messengers';
import { SignInError } from './messengers';
import { t } from '../i18n';

const API = 'https://slack.com/api/';
/** Slack names its emoji */
const SLACK_EMOJI: Record<string, string> = { '👍': 'thumbsup', '👀': 'eyes', '🎉': 'tada', '❤️': 'heart', '🔥': 'fire' };
/** Slack sends a ping about every 30 s: this long without anything means the socket is dead */
const SILENT_MS = 120_000;
const RECONNECT_MS = [1000, 2000, 5000, 15_000, 30_000, 60_000];
/** events already taken (Slack retries what it thinks wasn't), by id */
const SEEN_MAX = 500;
/** what Slack's own errors mean for the user: the tokens are wrong, not the network */
const SIGN_IN_ERRORS = new Set(['invalid_auth', 'not_authed', 'account_inactive', 'token_revoked', 'token_expired', 'not_allowed_token_type', 'missing_scope']);

interface SlackFile { name?: string; title?: string; mimetype?: string; size?: number; url_private_download?: string; url_private?: string }
interface SlackEvent { type: string; subtype?: string; channel_type?: string; user?: string; bot_id?: string; text?: string; ts: string; thread_ts?: string; channel: string; files?: SlackFile[] }

export class SlackClient implements MessengerTransport {
  readonly uploadMax = 1024 * 1024 * 1024;
  private ws: WebSocket | null = null;
  private stopped = false;
  private me: { userId: string; teamId: string } | null = null;
  private seen = new Set<string>();
  private names = new Map<string, string>();
  private tries = 0;
  private watchdog: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heard = Date.now();

  constructor(private tokens: { bot: string; app: string }, private deps: TransportDeps) {}

  async start(): Promise<MessengerFace> {
    this.stopped = false;
    const auth = await this.call('auth.test', {}) as { user_id: string; user: string; team: string; team_id: string; bot_id?: string };
    this.me = { userId: auth.user_id, teamId: auth.team_id };
    let link: string | undefined;
    if (auth.bot_id) {
      const info = await this.call('bots.info', { bot: auth.bot_id }).catch(() => null) as { bot?: { app_id?: string } } | null;
      if (info?.bot?.app_id) link = `https://slack.com/app_redirect?app=${info.bot.app_id}&team=${auth.team_id}`;
    }
    await this.connect();
    return { handle: auth.user, place: auth.team, ...(link ? { link } : {}) };
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.watchdog) clearInterval(this.watchdog);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.watchdog = null;
    this.reconnectTimer = null;
    const ws = this.ws;
    this.ws = null;
    ws?.removeAllListeners();
    ws?.on('error', () => undefined);
    ws?.terminate();
  }

  /* ---------------------------------------------------------- the socket */

  private async connect(): Promise<void> {
    const res = await this.deps.fetch(`${API}apps.connections.open`, { method: 'POST', headers: { Authorization: `Bearer ${this.tokens.app}`, 'Content-Type': 'application/x-www-form-urlencoded' } });
    const j = await res.json() as { ok: boolean; url?: string; error?: string };
    if (!j.ok || !j.url) {
      if (SIGN_IN_ERRORS.has(j.error ?? '')) throw new SignInError(t('messengers.slack.appTokenRefused', { error: j.error ?? '' }));
      throw new Error(`Slack: ${j.error ?? res.status}`);
    }
    if (this.stopped) return;
    const ws = new WebSocket(j.url);
    this.ws = ws;
    this.heard = Date.now();
    ws.on('message', (data) => { this.heard = Date.now(); this.onFrame(String(data)); });
    ws.on('ping', () => { this.heard = Date.now(); });
    ws.on('error', (e) => this.deps.events.log(`socket error: ${e.message}`));
    ws.on('close', () => { if (this.ws === ws) this.reconnect(); });
    if (!this.watchdog) {
      this.watchdog = setInterval(() => { if (this.ws && Date.now() - this.heard > SILENT_MS) { this.deps.events.log('socket silent, reconnecting'); this.ws.terminate(); } }, 30_000);
      this.watchdog.unref?.();
    }
  }

  private reconnect(): void {
    this.ws = null;
    if (this.stopped || this.reconnectTimer) return;
    this.deps.events.status('connecting');
    const ms = RECONNECT_MS[Math.min(this.tries, RECONNECT_MS.length - 1)]!;
    this.tries += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.stopped) return;
      this.connect().catch((e) => (e instanceof SignInError ? this.deps.events.failed(e) : this.reconnect()));
    }, ms);
    this.reconnectTimer.unref?.();
  }

  private onFrame(raw: string): void {
    let m: { type?: string; envelope_id?: string; payload?: Record<string, unknown>; reason?: string };
    try { m = JSON.parse(raw); } catch { return; }
    // every envelope is acknowledged at once, or Slack sends it again
    if (m.envelope_id) this.ws?.send(JSON.stringify({ envelope_id: m.envelope_id }));
    if (m.type === 'hello') { this.tries = 0; this.deps.events.status('connected'); return; }
    if (m.type === 'disconnect') { this.deps.events.log(`Slack asked to reconnect (${m.reason ?? ''})`); this.ws?.close(); return; }
    const p = m.payload;
    if (!p) return;
    if (m.type === 'events_api') {
      const id = String(p.event_id ?? '');
      if (id) {
        if (this.seen.has(id)) return;
        this.seen.add(id);
        if (this.seen.size > SEEN_MAX) this.seen.delete(this.seen.values().next().value!);
      }
      void this.onEvent(p.event as SlackEvent).catch((e) => this.deps.events.log(`event failed: ${e instanceof Error ? e.message : e}`));
    }
    if (m.type === 'interactive' && p.type === 'block_actions') void this.onAction(p).catch(() => undefined);
  }

  private async onEvent(e: SlackEvent): Promise<void> {
    if (!e || !this.me || e.bot_id || !e.user || e.user === this.me.userId) return;
    const dm = e.type === 'message' && e.channel_type === 'im' && (!e.subtype || e.subtype === 'file_share');
    const mention = e.type === 'app_mention';
    if (!dm && !mention) return;
    const text = fromSlack((e.text ?? '').replaceAll(`<@${this.me.userId}>`, '')).trim();
    const files = (e.files ?? []).filter((f) => f.url_private_download || f.url_private).map((f) => ({
      name: f.name || f.title || 'file', mime: f.mimetype, size: f.size,
      fetch: async () => {
        const r = await this.deps.fetch((f.url_private_download || f.url_private)!, { headers: { Authorization: `Bearer ${this.tokens.bot}` }, signal: AbortSignal.timeout(120_000) });
        if (!r.ok) throw new Error(`download failed (${r.status})`);
        return new Uint8Array(await r.arrayBuffer());
      },
    }));
    // in a channel the answer goes in the thread; in a direct message, in a thread only when asked in one
    const thread = e.thread_ts ?? (mention ? e.ts : undefined);
    this.deps.events.message({ place: { conv: e.channel, replyTo: e.ts, ...(thread ? { thread } : {}) }, user: { id: e.user, name: await this.nameOf(e.user) }, text, files });
  }

  private async onAction(p: Record<string, unknown>): Promise<void> {
    const user = p.user as { id: string; name?: string } | undefined;
    const action = (p.actions as { action_id?: string }[] | undefined)?.[0];
    const channel = (p.channel as { id?: string } | undefined)?.id ?? (p.container as { channel_id?: string } | undefined)?.channel_id;
    const msg = p.message as { ts?: string; thread_ts?: string } | undefined;
    if (!user || !action?.action_id || !channel || !msg?.ts) return;
    this.deps.events.button({ place: { conv: channel, ...(msg.thread_ts ? { thread: msg.thread_ts } : {}) }, user: { id: user.id, name: await this.nameOf(user.id) }, data: action.action_id, ref: msg.ts });
  }

  private async nameOf(id: string): Promise<string | undefined> {
    const known = this.names.get(id);
    if (known) return known;
    const r = await this.call('users.info', { user: id }).catch(() => null) as { user?: { real_name?: string; name?: string; profile?: { display_name?: string; real_name?: string } } } | null;
    const name = r?.user?.profile?.display_name || r?.user?.profile?.real_name || r?.user?.real_name || r?.user?.name;
    if (name) this.names.set(id, name);
    return name;
  }

  /* ------------------------------------------------------------- the API */

  /** One Web API call with the bot token (form-encoded; objects as JSON). Slack's rate limit is waited out once. */
  private async call(method: string, args: Record<string, unknown>, again = true): Promise<Record<string, unknown>> {
    const body = new URLSearchParams();
    for (const [k, v] of Object.entries(args)) if (v !== undefined) body.set(k, typeof v === 'string' ? v : JSON.stringify(v));
    const res = await this.deps.fetch(API + method, { method: 'POST', headers: { Authorization: `Bearer ${this.tokens.bot}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(30_000) });
    if (res.status === 429 && again) {
      await new Promise((r) => setTimeout(r, Math.min(60, Number(res.headers.get('retry-after')) || 1) * 1000));
      return this.call(method, args, false);
    }
    const j = await res.json() as Record<string, unknown> & { ok?: boolean; error?: string };
    if (!j.ok) {
      if (SIGN_IN_ERRORS.has(j.error ?? '') && method === 'auth.test') throw new SignInError(t('messengers.slack.botTokenRefused', { error: j.error ?? '' }));
      throw new Error(`Slack ${method}: ${j.error ?? res.status}`);
    }
    return j;
  }

  private where(p: Place): Record<string, string> { return { channel: p.conv, ...(p.thread ? { thread_ts: p.thread } : {}) }; }

  async sendText(p: Place, md: string): Promise<void> {
    for (const text of slackChunks(md)) await this.call('chat.postMessage', { ...this.where(p), text, unfurl_links: false, unfurl_media: false });
  }

  async sendButtons(p: Place, md: string, buttons: Button[]): Promise<string | undefined> {
    const text = slackMrkdwn(md);
    const r = await this.call('chat.postMessage', {
      ...this.where(p), text,
      blocks: [
        { type: 'section', text: { type: 'mrkdwn', text: text.slice(0, 2900) } },
        { type: 'actions', elements: buttons.slice(0, 25).map((b) => ({ type: 'button', action_id: b.data, value: b.data, text: { type: 'plain_text', text: b.label.slice(0, 75), emoji: true }, ...(b.style ? { style: b.style } : {}) })) },
      ],
    }) as { ts?: string };
    return r.ts;
  }

  async finishButtons(p: Place, ref: string, md: string): Promise<void> {
    const text = slackMrkdwn(md);
    await this.call('chat.update', { channel: p.conv, ts: ref, text, blocks: [{ type: 'section', text: { type: 'mrkdwn', text: text.slice(0, 2900) } }] });
  }

  working(p: Place, on: boolean): void {
    if (!p.replyTo) return;
    void this.call(on ? 'reactions.add' : 'reactions.remove', { channel: p.conv, timestamp: p.replyTo, name: 'eyes' }).catch(() => undefined);
  }

  async react(p: Place, emoji: string): Promise<void> {
    await this.call('reactions.add', { channel: p.conv, timestamp: p.replyTo, name: SLACK_EMOJI[emoji] ?? 'thumbsup' });
  }

  async sendFile(p: Place, f: OutFile): Promise<void> {
    const bytes = await readFile(f.path);
    const up = await this.call('files.getUploadURLExternal', { filename: f.name, length: String(bytes.length) }) as { upload_url: string; file_id: string };
    const res = await this.deps.fetch(up.upload_url, { method: 'POST', body: bytes, signal: AbortSignal.timeout(300_000) });
    if (!res.ok) throw new Error(`Slack upload failed (${res.status})`);
    await this.call('files.completeUploadExternal', {
      files: [{ id: up.file_id, title: f.name }], channel_id: p.conv, ...(p.thread ? { thread_ts: p.thread } : {}), ...(f.caption ? { initial_comment: f.caption } : {}),
    });
  }

  async openDm(userId: string): Promise<string> {
    const r = await this.call('conversations.open', { users: userId }) as { channel?: { id?: string } };
    if (!r.channel?.id) throw new Error('Slack gave no conversation');
    return r.channel.id;
  }
}

/** Slack's escaped text back to plain words: \`&lt;\` and links as "label (url)" */
export function fromSlack(s: string): string {
  return s
    .replace(/<((?:https?|mailto):[^|>]+)\|([^>]+)>/g, '$2 ($1)')
    .replace(/<((?:https?|mailto):[^>]+)>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
