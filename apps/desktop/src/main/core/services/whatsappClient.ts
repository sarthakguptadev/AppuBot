/**
 * One bot's WhatsApp number, linked the way WhatsApp on a computer is linked to a phone, over the client in
 * \`@appubot/whatsapp\` (loaded when it first connects). It signs in once, by a QR code scanned on the phone or a code
 * typed on it; the sign-in stays in an owner-only folder.
 *
 * A number is used one of two ways. Dedicated: a number of its own that people message; direct messages and group
 * messages that mention it come in. Personal: the owner's own number; only what the owner writes in their own
 * "Message yourself" chat comes in, and the replies go there too. WhatsApp has no buttons a linked device can count
 * on, so choices go out numbered and a reply with the number is the press.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { WhatsappMode } from '@appubot/protocol';
import { whatsappChunks } from '@appubot/chat-core';
import type { AnyMessageContent, ConnectionState, FileAuthState, WAMessage, WAMessageKey, WASocket } from '@appubot/whatsapp';
import type { Button, MessengerFace, MessengerTransport, OutFile, Place, RemoteFile, TransportDeps } from './messengers';
import { SignInError } from './messengers';
import { t } from '../i18n';

/**
 * What AppuBot's own messages' ids start with. The same account linked on another computer gets this one's replies as
 * the owner's own (WhatsApp copies a send to every linked device): in personal mode it took them for the owner writing
 * and answered, and the two computers answered each other without end. WhatsApp's own clients use hex ids, so "P"
 * never starts one of theirs.
 */
export const OWN_ID_PREFIX = 'APB0';
const ownMessageId = (): string => OWN_ID_PREFIX + randomBytes(9).toString('hex').toUpperCase();

type Lib = typeof import('@appubot/whatsapp');

export interface WhatsappOptions {
  /** the sign-in's folder */
  dir: string;
  mode: WhatsappMode;
  /** linking a phone now: by QR code, or with \`phone\` by a code typed on that phone */
  signIn?: { phone?: string };
}

/** whether the folder holds a finished sign-in (read without loading the client) */
export function whatsappSignedIn(dir: string): boolean {
  try {
    const creds = JSON.parse(readFileSync(join(dir, 'creds.json'), 'utf8')) as { me?: { id?: string }; account?: unknown };
    return !!creds.me?.id && !!creds.account;
  } catch {
    return false;
  }
}

const userOf = (jid: string) => jid.split('@')[0]!.split(':')[0]!;

/** someone's id here: their number's digits when WhatsApp says it, else WhatsApp's own id for them (a LID) */
function personId(lib: Lib, jid: string, alt?: string | null): string {
  const pn = [jid, alt].find((x): x is string => !!x && x.endsWith('@s.whatsapp.net'));
  return pn ? userOf(pn) : lib.jidNormalizedUser(jid);
}

export class WhatsappClient implements MessengerTransport {
  /** what we send at most; WhatsApp takes far larger documents */
  readonly uploadMax = 100 * 1024 * 1024;
  readonly numbered = true;
  private lib: Lib | null = null;
  private auth: FileAuthState | null = null;
  private sock: WASocket | null = null;
  private stopped = false;
  private pairing = false;
  /** messages we sent (in personal mode they come back to us) */
  private sent = new Set<string>();
  private keys = new Map<string, WAMessageKey>();
  /** the latest messages people sent, to quote in the reply */
  private recent = new Map<string, WAMessage>();
  /** per chat: the numbered choices waiting for a reply */
  private choices = new Map<string, { ref: string; buttons: Button[] }>();
  private typing = new Map<string, ReturnType<typeof setInterval>>();

  constructor(private opts: WhatsappOptions, private deps: TransportDeps, private load: () => Promise<Lib> = () => import('@appubot/whatsapp')) {}

  async start(): Promise<MessengerFace> {
    this.stopped = false;
    this.lib ??= await this.load();
    this.auth = await this.lib.useFileAuthState(this.opts.dir);
    if (!this.opts.signIn && !this.lib.isSignedIn(this.auth.state.creds)) throw new SignInError(t('messengers.whatsapp.signIn'));
    this.connect();
    return this.face();
  }

  face(): MessengerFace {
    const me = this.auth?.state.creds.me;
    if (!me?.id) return {};
    const number = userOf(me.id);
    return { handle: me.name || `+${number}`, ...(this.opts.mode === 'dedicated' ? { link: `https://wa.me/${number}` } : {}) };
  }

  async stop(): Promise<void> {
    this.stopped = true;
    for (const timer of this.typing.values()) clearInterval(timer);
    this.typing.clear();
    this.drop();
  }

  /* ------------------------------------------------------- the connection */

  private connect(): void {
    const lib = this.lib!;
    const auth = this.auth!;
    const logger = lib.quietLogger((line) => this.deps.events.log(line));
    const sock = lib.makeWASocket({
      auth: { creds: auth.state.creds, keys: lib.makeCacheableSignalKeyStore(auth.state.keys, logger) },
      logger,
      browser: lib.Browsers.appropriate('Desktop'),
      markOnlineOnConnect: false,
      syncFullHistory: false,
    });
    this.sock = sock;
    sock.ev.on('creds.update', () => void auth.saveCreds().catch((e) => this.deps.events.log(`saving the sign-in failed: ${String(e)}`)));
    sock.ev.on('connection.update', (u) => this.onConnection(sock, u));
    sock.ev.on('messages.upsert', ({ messages, type }) => {
      if (this.sock !== sock || type !== 'notify') return;
      for (const m of messages) this.onMessage(m);
    });
  }

  private drop(): void {
    const sock = this.sock;
    this.sock = null;
    if (!sock) return;
    sock.ev.removeAllListeners('connection.update');
    sock.ev.removeAllListeners('messages.upsert');
    void sock.end(undefined).catch(() => undefined);
  }

  onConnection(sock: WASocket, u: Partial<ConnectionState>): void {
    if (this.sock !== sock) return;
    const lib = this.lib!;
    if (u.qr) {
      const phone = this.opts.signIn?.phone?.replace(/\D/g, '');
      if (!phone) this.deps.events.signIn?.({ qr: u.qr });
      else if (!this.pairing) {
        this.pairing = true;
        void sock.requestPairingCode(phone)
          .then((code) => this.deps.events.signIn?.({ pairingCode: code }))
          .catch((e) => this.deps.events.failed(new SignInError(t('messengers.whatsapp.phoneRefused', { error: String((e as Error)?.message ?? e) }))));
      }
    }
    if (u.connection === 'open') this.deps.events.status('connected');
    if (u.connection !== 'close') return;
    const code = (u.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
    this.drop();
    if (this.stopped) return;
    // after the phone links it, WhatsApp asks for a fresh connection
    if (code === lib.DisconnectReason.restartRequired) { this.connect(); return; }
    if (code === lib.DisconnectReason.loggedOut) {
      void this.auth?.clear();
      this.deps.events.failed(new SignInError(t('messengers.whatsapp.loggedOut')));
      return;
    }
    if (!lib.isSignedIn(this.auth?.state.creds)) { this.deps.events.failed(new SignInError(t('messengers.whatsapp.expired'))); return; }
    this.deps.events.failed(new Error(u.lastDisconnect?.error?.message || `WhatsApp closed the connection (${code ?? 'no code'})`));
  }

  /* ---------------------------------------------------------- messages in */

  private isMe(jid: string | null | undefined): boolean {
    const me = this.sock?.user ?? this.auth?.state.creds.me;
    if (!jid || !me) return false;
    return [me.id, me.lid].some((mine) => !!mine && userOf(mine) === userOf(jid) && mine.endsWith(jid.endsWith('@lid') ? '@lid' : '@s.whatsapp.net'));
  }

  onMessage(m: WAMessage): void {
    const lib = this.lib!;
    const jid = m.key.remoteJid;
    const id = m.key.id;
    if (!jid || !id || this.sent.has(id) || !m.message) return;
    // a reply of AppuBot's, from this account on another computer
    if (m.key.fromMe && id.startsWith(OWN_ID_PREFIX)) return;
    if (!jid.endsWith('@s.whatsapp.net') && !jid.endsWith('@lid') && !lib.isJidGroup(jid)) return;
    const content = lib.normalizeMessageContent(m.message);
    if (!content) return;
    const group = !!lib.isJidGroup(jid);
    const media = content.imageMessage ?? content.videoMessage ?? content.documentMessage ?? content.audioMessage ?? content.stickerMessage;
    let text = content.conversation ?? content.extendedTextMessage?.text ?? content.imageMessage?.caption ?? content.videoMessage?.caption ?? content.documentMessage?.caption ?? '';
    const me = this.sock?.user ?? this.auth?.state.creds.me;
    let owner = false;
    let user: { id: string; name?: string };
    if (this.opts.mode === 'personal') {
      // only the owner, in their own chat
      if (!m.key.fromMe || group || !this.isMe(jid)) return;
      owner = true;
      user = { id: personId(lib, me?.id ?? jid), ...(me?.name ? { name: me.name } : {}) };
    } else {
      if (m.key.fromMe) return;
      if (group) {
        const mentioned = content.extendedTextMessage?.contextInfo?.mentionedJid ?? media?.contextInfo?.mentionedJid ?? [];
        if (!mentioned.some((x) => this.isMe(x))) return;
        text = text.replace(/@\d+/g, (at) => (this.isMe(`${at.slice(1)}@s.whatsapp.net`) || this.isMe(`${at.slice(1)}@lid`) ? '' : at)).trim();
      }
      user = { id: personId(lib, group ? m.key.participant ?? jid : jid, group ? m.key.participantAlt : m.key.remoteJidAlt), ...(m.pushName ? { name: m.pushName } : {}) };
    }
    const place: Place = { conv: jid, replyTo: id };
    const pick = this.choices.get(jid);
    const n = /^\s*(\d{1,2})\s*\.?\s*$/.exec(text)?.[1];
    if (pick && n && !media) {
      const button = pick.buttons[Number(n) - 1];
      if (button) { this.deps.events.button({ place: { conv: jid }, user, data: button.data, ref: pick.ref }); return; }
    }
    this.recent.set(id, m);
    if (this.recent.size > 200) this.recent.delete(this.recent.keys().next().value!);
    if (this.opts.mode === 'dedicated' && !group) void this.sock?.readMessages([m.key]).catch(() => undefined);
    const files: RemoteFile[] = media ? [this.remoteFile(m, content)] : [];
    this.deps.events.message({ place, user, text, files, ...(owner ? { owner } : {}) });
  }

  private remoteFile(m: WAMessage, content: NonNullable<WAMessage['message']>): RemoteFile {
    const kind = content.imageMessage ? 'image' : content.videoMessage ? 'video' : content.audioMessage ? 'audio' : content.stickerMessage ? 'sticker' : 'document';
    const media = content.imageMessage ?? content.videoMessage ?? content.audioMessage ?? content.stickerMessage ?? content.documentMessage!;
    const mime = media.mimetype ?? undefined;
    const ext = mime?.split('/')[1]?.split(';')[0] ?? 'bin';
    const name = content.documentMessage?.fileName || `${kind}.${ext}`;
    return {
      name, mime, size: Number(media.fileLength ?? 0) || undefined,
      fetch: async () => {
        const lib = this.lib!;
        const sock = this.sock;
        const buf = await lib.downloadMediaMessage(m, 'buffer', {}, { logger: lib.quietLogger(), reuploadRequest: (msg) => (sock ? sock.updateMediaMessage(msg) : Promise.resolve(msg)) });
        return new Uint8Array(buf);
      },
    };
  }

  /* --------------------------------------------------------- messages out */

  private async send(conv: string, content: AnyMessageContent, quoted?: WAMessage): Promise<WAMessageKey | undefined> {
    const sock = this.sock;
    if (!sock) throw new Error(t('messengers.whatsapp.offline'));
    const r = await sock.sendMessage(conv, content, { ...(quoted ? { quoted } : {}), messageId: ownMessageId() });
    const key = r?.key;
    if (key?.id) {
      this.sent.add(key.id);
      if (this.sent.size > 500) this.sent.delete(this.sent.values().next().value!);
    }
    return key;
  }

  async sendText(p: Place, md: string): Promise<void> {
    let first = true;
    for (const text of whatsappChunks(md)) {
      await this.send(p.conv, { text }, first && p.replyTo ? this.recent.get(p.replyTo) : undefined);
      first = false;
    }
  }

  async sendButtons(p: Place, md: string, buttons: Button[]): Promise<string | undefined> {
    const list = buttons.map((b, i) => `${i + 1}. ${b.label}`).join('\n');
    const key = await this.send(p.conv, { text: `${whatsappChunks(md)[0] ?? ''}\n\n${list}` });
    const ref = key?.id ?? `n${Date.now()}`;
    if (key) this.keys.set(ref, key);
    this.choices.set(p.conv, { ref, buttons });
    return ref;
  }

  async finishButtons(p: Place, ref: string, md: string): Promise<void> {
    if (this.choices.get(p.conv)?.ref === ref) this.choices.delete(p.conv);
    const key = this.keys.get(ref);
    this.keys.delete(ref);
    if (key) await this.send(p.conv, { text: whatsappChunks(md)[0] ?? '', edit: key });
  }

  working(p: Place, on: boolean): void {
    const prev = this.typing.get(p.conv);
    if (prev) { clearInterval(prev); this.typing.delete(p.conv); }
    const sock = this.sock;
    if (!sock) return;
    if (!on) { void sock.sendPresenceUpdate('paused', p.conv).catch(() => undefined); return; }
    // "typing…" fades after a while: kept up until the reply goes out (at most 15 minutes)
    const started = Date.now();
    const tick = () => {
      if (Date.now() - started > 15 * 60_000) { clearInterval(timer); this.typing.delete(p.conv); return; }
      void this.sock?.sendPresenceUpdate('composing', p.conv).catch(() => undefined);
    };
    const timer = setInterval(tick, 20_000);
    timer.unref?.();
    this.typing.set(p.conv, timer);
    tick();
  }

  async sendFile(p: Place, f: OutFile): Promise<void> {
    const url = { url: f.path };
    const caption = f.caption ? whatsappChunks(f.caption)[0] : undefined;
    const content: AnyMessageContent = /^image\/(jpeg|png|webp)$/.test(f.mime) ? { image: url, mimetype: f.mime, ...(caption ? { caption } : {}) }
      : f.mime === 'video/mp4' ? { video: url, mimetype: f.mime, ...(caption ? { caption } : {}) }
        : /^audio\//.test(f.mime) ? { audio: url, mimetype: f.mime }
          : { document: url, mimetype: f.mime || 'application/octet-stream', fileName: f.name, ...(caption ? { caption } : {}) };
    await this.send(p.conv, content, p.replyTo ? this.recent.get(p.replyTo) : undefined);
  }

  async openDm(userId: string): Promise<string> {
    return /^\d+$/.test(userId) ? `${userId}@s.whatsapp.net` : userId;
  }
}
