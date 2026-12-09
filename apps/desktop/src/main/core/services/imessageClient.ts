/**
 * One bot's iMessage line, through Photon (`photon.ts`): a shared line from Photon's pool, assigned to the user's own
 * number or Apple ID, in the user's own Photon project. What they text it comes in over Photon's event stream
 * (`photonSocket.ts`, outbound only, so any computer can take it); the bot answers in the same conversation as that
 * line. iMessage has no buttons a bot can send, so choices go out numbered and a reply with the number is the press.
 * The bot reads what it was sent (read receipts) and shows it's typing while it works.
 */
import { readFile } from 'node:fs/promises';
import { imessageChunks } from '@appubot/chat-core';
import type { Button, MessengerFace, MessengerTransport, OutFile, Place, RemoteFile, TransportDeps } from './messengers';
import { SignInError } from './messengers';
import { PhotonApi, PhotonError, signedOut, type PhotonAuth, type PhotonSend } from './photon';
import { PhotonSocket, type PhotonEvent } from './photonSocket';
import { t } from '../i18n';

export interface ImessageOptions {
  auth: PhotonAuth;
  api: PhotonApi;
  /** the API's origin, for the event stream */
  origin: string;
  projectId: string;
  /** the user's own number or Apple ID (the line answers only handles assigned to it) */
  owner: string;
  /** the bot's number, as Photon assigned it */
  line: string;
  cursor(): number;
  saveCursor(seq: number): void;
}

/** a handle as Photon compares them: an email lower-case, a number as + and digits */
export function normalHandle(h: string): string {
  const s = h.trim();
  if (s.includes('@')) return s.toLowerCase();
  const digits = s.replace(/[^\d]/g, '');
  return digits ? `+${digits}` : s;
}

/** a number to read: +1 415 555 0123 (US and Canada grouped; others in threes after the code) */
export function readableNumber(n: string): string {
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(n);
  if (m) return `+1 ${m[1]} ${m[2]} ${m[3]}`;
  return n;
}

interface Inbound {
  id: string; platform?: string; content?: Content; sentBy?: { id?: string; handle?: string; kind?: string };
  receivedBy?: { id?: string }; space?: { id?: string; kind?: string };
}
type Content = { type: string; text?: string; attachmentId?: string; parts?: Content[] };

const TYPING_EVERY_MS = 25_000;
const TYPING_MAX_MS = 15 * 60_000;

export class ImessageClient implements MessengerTransport {
  /** Photon's attachment limit is larger; this is what we send */
  readonly uploadMax = 100 * 1024 * 1024;
  readonly numbered = true;
  private socket: PhotonSocket | null = null;
  /** per conversation (a Photon space): the line's own user there, which the bot sends as */
  private senders = new Map<string, string>();
  /** a person's handle → their conversation with the line */
  private spaces = new Map<string, string>();
  private choices = new Map<string, { ref: string; buttons: Button[] }>();
  private typing = new Map<string, ReturnType<typeof setInterval>>();

  constructor(private o: ImessageOptions, private deps: TransportDeps) {}

  async start(): Promise<MessengerFace> {
    const events = this.deps.events;
    this.socket = new PhotonSocket({
      origin: this.o.origin,
      projectId: this.o.projectId,
      token: (force) => this.o.auth.access(force),
      cursor: this.o.cursor,
      saveCursor: this.o.saveCursor,
      deliver: (e) => this.deliver(e),
      onUp: () => events.status('connected'),
      onFail: (e) => events.failed(this.signInError(e) ?? e),
      log: events.log,
    });
    try { await this.o.auth.access(); } catch (e) { throw this.signInError(e) ?? e; }
    this.socket.start();
    return this.face();
  }

  face(): MessengerFace {
    return { handle: readableNumber(this.o.line), link: `sms:${this.o.line}` };
  }

  /** a refused sign-in is the user's to redo; anything else passes */
  private signInError(e: unknown): SignInError | null {
    if (signedOut(e) || (e instanceof PhotonError && e.code === 'unauthorized')) return new SignInError(t('messengers.imessage.signedOut'));
    return null;
  }

  async stop(): Promise<void> {
    for (const timer of this.typing.values()) clearInterval(timer);
    this.typing.clear();
    this.socket?.stop();
    this.socket = null;
  }

  /* ---------------------------------------------------------- messages in */

  async deliver(event: PhotonEvent): Promise<void> {
    if (event.type !== 'message.received') return;
    const m = event.data?.object as Inbound | undefined;
    if (!m?.id || m.platform !== 'imessage' || m.sentBy?.kind !== 'human' || !m.space?.id || !m.content) return;
    const conv = m.space.id;
    const handle = m.sentBy.handle ?? m.sentBy.id ?? '';
    const parts = m.content.type === 'group' ? m.content.parts ?? [] : [m.content];
    const text = parts.filter((p) => p.type === 'text').map((p) => p.text ?? '').join('\n').trim();
    const media = parts.filter((p) => (p.type === 'attachment' || p.type === 'voice') && p.attachmentId);
    // typing, read marks and reactions are messages too: nothing for the bot
    if (!text && !media.length) return;
    if (m.receivedBy?.id) this.senders.set(conv, m.receivedBy.id);
    if (handle) this.spaces.set(normalHandle(handle), conv);
    const user = { id: normalHandle(handle) };
    const owner = normalHandle(handle) === normalHandle(this.o.owner);
    void this.o.api.markRead(this.o.projectId, conv, m.receivedBy?.id).catch((e) => this.deps.events.log(`read receipt failed: ${String((e as Error)?.message ?? e)}`));
    const pick = this.choices.get(conv);
    const n = /^\s*(\d{1,2})\s*\.?\s*$/.exec(text)?.[1];
    if (pick && n && !media.length) {
      const button = pick.buttons[Number(n) - 1];
      if (button) { this.deps.events.button({ place: { conv }, user, data: button.data, ref: pick.ref }); return; }
    }
    const files = await Promise.all(media.map((p) => this.remoteFile(p)));
    this.deps.events.message({ place: { conv, replyTo: m.id }, user, text, files, ...(owner ? { owner } : {}) });
  }

  private async remoteFile(p: Content): Promise<RemoteFile> {
    const id = p.attachmentId!;
    const info = await this.o.api.attachment(this.o.projectId, id).catch(() => undefined);
    const mime = info?.contentType;
    const ext = mime?.split('/')[1]?.split(';')[0]?.replace(/^x-/, '') ?? 'bin';
    const name = info?.filename || `${p.type === 'voice' ? 'voice' : 'file'}.${ext}`;
    return { name, mime, size: info?.sizeBytes, fetch: () => this.o.api.download(this.o.projectId, id) };
  }

  /* --------------------------------------------------------- messages out */

  private async send(conv: string, content: PhotonSend): Promise<string> {
    const senderId = this.senders.get(conv);
    if (!senderId) throw new Error(t('messengers.imessage.noConversation'));
    const r = await this.o.api.send(this.o.projectId, { spaceId: conv, senderId, content });
    return r.id;
  }

  async sendText(p: Place, md: string): Promise<void> {
    for (const text of imessageChunks(md)) await this.send(p.conv, { type: 'text', format: 'plain', text });
  }

  async sendButtons(p: Place, md: string, buttons: Button[]): Promise<string | undefined> {
    const list = buttons.map((b, i) => `${i + 1}. ${b.label}`).join('\n');
    const id = await this.send(p.conv, { type: 'text', format: 'plain', text: `${imessageChunks(md)[0] ?? ''}\n\n${list}` });
    this.choices.set(p.conv, { ref: id, buttons });
    return id;
  }

  /** iMessage can't change a sent message here: the choices just stop counting */
  async finishButtons(p: Place, ref: string): Promise<void> {
    if (this.choices.get(p.conv)?.ref === ref) this.choices.delete(p.conv);
  }

  working(p: Place, on: boolean): void {
    const prev = this.typing.get(p.conv);
    if (prev) { clearInterval(prev); this.typing.delete(p.conv); }
    if (!this.senders.has(p.conv)) return;
    const typing = (active: boolean) => void this.send(p.conv, { type: 'typing', active }).catch(() => undefined);
    if (!on) { typing(false); return; }
    // the bubble fades after a while: kept up until the reply goes out (at most 15 minutes)
    const started = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - started > TYPING_MAX_MS) { clearInterval(timer); this.typing.delete(p.conv); return; }
      typing(true);
    }, TYPING_EVERY_MS);
    timer.unref?.();
    this.typing.set(p.conv, timer);
    typing(true);
  }

  async sendFile(p: Place, f: OutFile): Promise<void> {
    const data = new Uint8Array(await readFile(f.path));
    const type = f.mime || 'application/octet-stream';
    const att = await this.o.api.upload(this.o.projectId, { data, type, name: f.name });
    // audio goes as a voice note, which iMessage plays in the bubble
    await this.send(p.conv, /^audio\//.test(type) ? { type: 'voice', attachmentId: att.id } : { type: 'attachment', attachmentId: att.id });
    if (f.caption) await this.sendText(p, f.caption);
  }

  async openDm(userId: string): Promise<string> {
    const conv = this.spaces.get(normalHandle(userId));
    if (!conv) throw new Error(t('messengers.imessage.noConversation'));
    return conv;
  }
}
