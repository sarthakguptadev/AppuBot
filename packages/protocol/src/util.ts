import type { Bot, Message, Part, Thread } from './entities';
import { offeredModels } from './cloud';
import { stripCitations } from './citations';
import { withoutNoReply } from './noReply';

/**
 * How much of a bot's memory (MEMORY.md) a new agent session's first prompt carries, in characters: its top lines and
 * the newest ones when it is longer (chat-core `capMemory`). The bot's tools warn it past this; the editors show it.
 */
export const MEMORY_LOAD_MAX = 12_000;

type ActiveFields = Pick<Thread, 'createdAt' | 'lastActiveAt'>;
/** When a thread was started or last sent a message (threads from older versions: when they were made). */
export const threadActiveAt = (t: ActiveFields): number => t.lastActiveAt ?? t.createdAt;

/**
 * A bot's current thread: of its threads that aren't Telegram chats, the one started or sent to last
 * (`threadActiveAt`). Turns that name no thread go there (routines, teach mode, a send without `threadId`), and the
 * apps open a bot on it. Starting a thread (`threads.start`) or sending in an older one makes it current; a workflow
 * step's thread never is. Shared by the desktop core (`threads.chatFor`), the desktop UI and mobile.
 */
export function currentChat<T extends Pick<Thread, 'botId' | 'source' | 'createdAt' | 'id' | 'lastActiveAt'> & { workflow?: unknown }>(threads: readonly T[], botId: string): T | undefined {
  let best: T | undefined;
  for (const t of threads) {
    // a workflow step's thread belongs to its run: never the bot's current one
    if (t.botId !== botId || t.source === 'channel' || t.source === 'group' || t.workflow) continue;
    if (!best) { best = t; continue; }
    const a = threadActiveAt(t);
    const b = threadActiveAt(best);
    if (a > b || (a === b && (t.createdAt > best.createdAt || (t.createdAt === best.createdAt && t.id > best.id)))) best = t;
  }
  return best;
}

/**
 * A thread of the bot's own: not its thread in a group (that belongs to the room) or in a workflow (the workflow's chat
 * or a step of one of its runs: its questions, approvals and words show on the workflow's board). Only these are in the
 * bot's lists, unread marks and states.
 */
export const ownThread = (t: { source?: string; workflow?: unknown }): boolean => t.source !== 'group' && !t.workflow;

/**
 * A bot's threads for its thread list, its Telegram chats included: the latest activity first (`updatedAt`: its last
 * message, a reply finishing). Shared by the desktop's sidebar and thread switcher and the phone's threads sheet.
 */
export function botThreads<T extends Pick<Thread, 'botId' | 'source' | 'updatedAt' | 'createdAt' | 'id'> & { workflow?: unknown }>(threads: readonly T[], botId: string): T[] {
  return threads
    .filter((t) => t.botId === botId && ownThread(t))
    .sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
}

/**
 * Apps (Composio) a bot may use: every connected app is on for every bot unless the bot turned it off, so a new
 * connection starts on for all of them. Shared by the desktop core (it limits each bot's Composio session to these)
 * and the per-bot switches on desktop and mobile. `appsOff` may be missing on bots saved by older versions.
 */
export function appOn(bot: Pick<Bot, 'appsOff'>, slug: string): boolean {
  return !(bot.appsOff ?? []).includes(slug);
}

/** The connected app slugs (`connected`, any order, repeats allowed) this bot may use, sorted and unique. */
export function appsOn(bot: Pick<Bot, 'appsOff'>, connected: Iterable<string>): string[] {
  return [...new Set(connected)].filter((s) => appOn(bot, s)).sort();
}

/**
 * Apps that connect on their own server with the person's own account (no Composio sign-in): their slugs end in
 * `_direct`, so every client can tell one by its slug alone.
 */
export const DIRECT_APP_SUFFIX = '_direct';
export function isDirectApp(slug: string): boolean {
  return slug.endsWith(DIRECT_APP_SUFFIX) && slug.length > DIRECT_APP_SUFFIX.length;
}

/** The bot's `appsOff` after switching one app on or off (the patch for `bots.update`). */
export function withAppOn(bot: Pick<Bot, 'appsOff'>, slug: string, on: boolean): string[] {
  const off = (bot.appsOff ?? []).filter((s) => s !== slug);
  return on ? off : [...off, slug];
}

/** Apply a streaming delta to a message (shared by desktop + mobile stores). Mutates and returns the message. */
export function applyDelta(msg: Message, partIndex: number, partType: 'text' | 'thought', delta: string): Message {
  while (msg.parts.length <= partIndex) msg.parts.push({ type: partType, text: '' } as Part);
  const part = msg.parts[partIndex]!;
  if (part.type === 'text' || part.type === 'thought') part.text += delta;
  else msg.parts[partIndex] = { type: partType, text: delta } as Part;
  msg.updatedAt = Date.now();
  return msg;
}

export function setPart(msg: Message, partIndex: number, part: Part): Message {
  while (msg.parts.length < partIndex) msg.parts.push({ type: 'text', text: '' });
  msg.parts[partIndex] = part;
  msg.updatedAt = Date.now();
  return msg;
}

/** Markdown → plain text for previews and notifications (links keep their label, code keeps its content). */
/** A Markdown table row (`| a | b |`) as its cells' text, `a · b`; empty cells dropped. */
function tableRowText(line: string): string {
  return line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()).filter(Boolean).join(' · ');
}

export function stripMarkdown(md: string): string {
  return stripCitations(md)
    .replace(/```[\w-]*\n?([\s\S]*?)```/g, '$1')
    // tables: the separator row goes, every other row (one that starts with a pipe) keeps its cells' text
    .replace(/^(?=[^\n]*\|)(?=[^\n]*--)[ \t|:-]+$\n?/gm, '')
    .replace(/^[ \t]*\|.*\|.*$/gm, tableRowText)
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^ {0,3}#{1,6}\s+/gm, '')
    .replace(/^ {0,3}>\s?/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '$2')
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?!\w)/g, '$1$2')
    .replace(/(^|[^\w_])_(?=\S)([^_\n]*?\S)_(?!\w)/g, '$1$2')
    .replace(/~~(.+?)~~/g, '$1');
}

/**
 * A thread's saved preview as people read it: one a computer from before saved for a turn that only ran a tool
 * ("⚙ ToolSearch") reads as none, so a list shows the reply before it or the bot's job, never a tool's name. So does
 * one of an answer the app itself cut off, in any language ("Error: Session closed"), and a bot's "NO_REPLY".
 */
export const shownPreview = (preview: string | undefined): string =>
  (preview && !preview.startsWith('⚙ ') && !SESSION_CLOSED_LINE.test(preview) ? withoutNoReply(stripCitations(preview)) : '');

/** An answer that ended because the app closed its session (a quit, a restart, an update), not because it failed. */
export const sessionClosed = (error: string | undefined): boolean => /^session closed\b/i.test((error ?? '').trim());
const SESSION_CLOSED_LINE = /(?:^|[:：]\s*)session closed[.。]?$/i;

/**
 * A message's words for its line. A bot's reply is read by what it ended on (its text after the last tool call), not
 * what it wrote while working or sent along the way (`said`): a "done" notice says the answer, never "On it". One that
 * ended on a tool call is read by the last thing it wrote; one that only sent messages, by those.
 */
function previewWords(msg: Message): string {
  const read = msg.role === 'agent' ? withoutNoReply : (text: string): string => text.trim();
  const texts = (parts: Part[], said: boolean): string[] => parts.flatMap((p) => (p.type === 'text' && !!p.said === said && read(p.text) ? [read(p.text)] : []));
  let lastTool = -1;
  if (msg.role === 'agent') msg.parts.forEach((p, i) => { if (p.type === 'tool_call') lastTool = i; });
  const written = texts(msg.parts.slice(0, lastTool + 1), false);
  return texts(msg.parts.slice(lastTool + 1), false).join(' ') || written[written.length - 1] || texts(msg.parts, true).join(' ');
}

/** A message's line in lists: its words, else a file, page or voice note it carries; a tool call alone has none. */
export function messagePreview(msg: Message, max = 120): string {
  const t = stripMarkdown(previewWords(msg)).replace(/\s+/g, ' ').trim();
  if (t) return t.length > max ? t.slice(0, max - 1) + '…' : t;
  const file = msg.parts.find((p) => p.type === 'file') as Extract<Part, { type: 'file' }> | undefined;
  if (file) return `📎 ${file.file.name}`;
  const page = msg.parts.find((p) => p.type === 'page') as Extract<Part, { type: 'page' }> | undefined;
  if (page) return `▦ ${page.title}`;
  if (msg.parts.some((p) => p.type === 'voice')) return '🎙 Voice message';
  return '';
}

/** A chat's line in lists: its last message that has one. A routine's prompt never is it (its reply is). */
export function chatPreview(messages: readonly Message[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    const line = m.role === 'user' && m.via === 'routine' ? '' : messagePreview(m);
    if (line) return line;
  }
  return '';
}

export function slugify(s: string): string {
  return s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'bot';
}

let counter = 0;
export function newId(prefix = ''): string {
  const t = Date.now().toString(36);
  const r = Math.random().toString(36).slice(2, 8);
  counter = (counter + 1) % 1296;
  return `${prefix}${prefix ? '_' : ''}${t}${r}${counter.toString(36).padStart(2, '0')}`;
}

/**
 * Agents that can have profiles (other accounts of the same agent, `Provider.profile`), with the env var that points
 * the CLI at a profile's own config folder: Claude Code, Codex, and Google Antigravity once added from the ACP registry.
 */
export const PROFILE_HOME_ENV: Readonly<Record<string, string>> = { 'claude-code': 'CLAUDE_CONFIG_DIR', codex: 'CODEX_HOME', 'antigravity-acp': 'GEMINI_HOME' };

/** A profile's provider id: `<of>@<slug>`. */
export function profileId(of: string, slug: string): string {
  return `${of}@${slug}`;
}

/**
 * The agent a provider id runs: the built-in for a profile (`claude-code@work` -> `claude-code`), else the id itself.
 * Whatever is keyed by agent (its logo, modes, login check) looks it up through this.
 */
export function providerBase(id: string): string {
  const at = id.indexOf('@');
  return at > 0 ? id.slice(0, at) : id;
}

/**
 * The models, reasoning efforts and permission modes an agent offers, as its latest session reported them (agents only list them in a
 * session): what the bot editors and Settings pick from. No session yet: no models (the agent's own default) and no
 * efforts (the pickers know the levels of the agents whose levels are known, `effortLevels.ts`).
 */
export function agentChoices(threads: readonly Pick<Thread, 'providerId' | 'models' | 'efforts' | 'modes' | 'updatedAt'>[], providerId: string): { models: Thread['models']; efforts: Thread['efforts']; modes: Thread['modes'] } {
  let best: (typeof threads)[number] | undefined;
  for (const t of threads) if (t.providerId === providerId && t.models.length && (!best || t.updatedAt > best.updatedAt)) best = t;
  return { models: offeredModels(providerId, best?.models ?? []), efforts: best?.efforts ?? [], modes: best?.modes ?? [] };
}

/**
 * The ACP registry (Settings › Agents › More agents): any agent in it can be added and run like a built-in. Off, only
 * the built-in agents are offered, and agents added from it stay saved but aren't run.
 */
export const ACP_REGISTRY = true;

/**
 * Databuddy: the apps' cookieless usage analytics and error tracking (chat-core `analytics`). Its public Client ID isn't
 * in the source: the Release workflow builds it in (`MAIN_VITE_DATABUDDY_CLIENT_ID`), so builds made from a clone send
 * nothing.
 */
export const DATABUDDY = { basket: 'https://basket.databuddy.cc' } as const;

/**
 * Chatwoot (its cloud, app.chatwoot.com): the support chat ("Chat with Sarthak") everywhere: the website's widget, the
 * desktop's chat panel (electron/supportChat.ts) and the phone's support page. The website token is public (it is in
 * every page's widget). Web pages run its `script`; the apps open its chat page (`chatwootChatUrl`) and talk to it
 * with its `chatwoot-widget:` messages, the way Chatwoot's own React Native widget does.
 */
export const CHATWOOT = {
  baseUrl: 'https://app.chatwoot.com',
  websiteToken: 'nd36TyFxqtNLGLkxSsz5kuhs',
  /** the widget's loader, for web pages */
  script: 'https://app.chatwoot.com/packs/js/sdk.js',
} as const;

/** Who is writing, when the app knows: filled in on Chatwoot's side, so they aren't asked again. */
export interface SupportUser {
  /** the AppuBot account's id, when signed in: Chatwoot's identifier for the person */
  id?: string;
  /** the backend's signature of `id` (`GET /v1/support/identity`): Chatwoot marks the contact verified */
  identifierHash?: string;
  email?: string;
  name?: string;
}

/** What the team sees beside a conversation: which app, its version, the platform, the plan. Never a path or a name. */
export type SupportAttributes = Record<string, string | number | boolean>;

/** A message to or from Chatwoot's chat page is a string with this in front of its JSON. */
export const CHATWOOT_PREFIX = 'chatwoot-widget:';

/**
 * Chatwoot's chat page for AppuBot (its widget on a page of its own). `conversation` is the token the page gave on an
 * earlier visit (its `loaded` and `setAuthCookie` messages, `chatwootToken`), so the same conversation comes back.
 */
export function chatwootChatUrl(opts: { conversation?: string } = {}): string {
  const q = new URLSearchParams({ website_token: CHATWOOT.websiteToken, locale: 'en' });
  const token = opts.conversation?.trim();
  if (token && /^[\w.-]+$/.test(token)) q.set('cw_conversation', token);
  return `${CHATWOOT.baseUrl}/widget?${q.toString()}`;
}

/**
 * The user agent an app's chat view sends to Chatwoot: its own, without the app's `AppuBot/<version>` token (Electron
 * adds the app's name). Chatwoot takes a user agent with "bot" in it for a crawler and answers its chat page with an
 * empty 204, which leaves the view blank.
 */
export function chatwootUserAgent(ua: string): string {
  return ua.replace(/\s*\bAppuBot(?:\/\S*)?(?=\s|$)/gi, '').trim();
}

/** Pages the support chat may show in its own view: Chatwoot's chat page and the rest of app.chatwoot.com. */
export function isChatwootPage(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.hostname === new URL(CHATWOOT.baseUrl).hostname;
  } catch {
    return false;
  }
}

/** One message for Chatwoot's chat page (it reads them with `window.postMessage`). */
export function chatwootMessage(event: string, data: Record<string, unknown> = {}): string {
  return `${CHATWOOT_PREFIX}${JSON.stringify({ ...data, event })}`;
}

/**
 * The messages that tell Chatwoot's chat page who is writing and from where: `set-user` (Chatwoot's identifier is the
 * account's id, else the email; with the email, the name and the backend's `identifier_hash` for the id) when anything
 * is known, then `set-custom-attributes`.
 */
export function chatwootSetup(user: SupportUser = {}, attributes: SupportAttributes = {}): string[] {
  const out: string[] = [];
  const email = user.email?.trim();
  const validEmail = email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : undefined;
  const name = user.name?.trim().slice(0, 80) || undefined;
  const id = user.id?.trim();
  const identifier = id || validEmail;
  const hash = id && user.identifierHash && /^[0-9a-f]{64}$/.test(user.identifierHash) ? user.identifierHash : undefined;
  if (identifier) {
    out.push(chatwootMessage('set-user', {
      identifier,
      user: { ...(validEmail ? { email: validEmail } : {}), ...(name ? { name } : {}), ...(hash ? { identifier_hash: hash } : {}) },
    }));
  }
  if (Object.keys(attributes).length) out.push(chatwootMessage('set-custom-attributes', { customAttributes: attributes }));
  return out;
}

/**
 * The person with the backend's answer for their account (`GET /v1/support/identity`): the identifier it signed and its
 * signature, the email and name as they were. Unchanged without an account or an answer.
 */
export function signedSupportUser(user: SupportUser, identity: { identifier: string; identifier_hash?: string } | null | undefined): SupportUser {
  if (!user.id || !identity?.identifier) return user;
  const rest: SupportUser = { ...user };
  delete rest.identifierHash;
  return { ...rest, id: identity.identifier, ...(identity.identifier_hash ? { identifierHash: identity.identifier_hash } : {}) };
}

/** A message from Chatwoot's chat page, read; null for anything else. */
export function readChatwootMessage(data: unknown): ({ event?: unknown } & Record<string, unknown>) | null {
  if (typeof data !== 'string' || !data.startsWith(CHATWOOT_PREFIX)) return null;
  try {
    const m: unknown = JSON.parse(data.slice(CHATWOOT_PREFIX.length));
    return m && typeof m === 'object' && !Array.isArray(m) ? (m as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** The conversation token in a message from the chat page (`loaded`, or `setAuthCookie` once it changes). */
export function chatwootToken(m: Record<string, unknown> | null): string | undefined {
  const pick = (o: unknown, k: string): unknown => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined);
  const t = m?.event === 'loaded' ? pick(m.config, 'authToken') : m?.event === 'setAuthCookie' ? pick(m.data, 'widgetAuthToken') : undefined;
  return typeof t === 'string' && t ? t : undefined;
}

/** True for the chat page's own close button (its ✕, shown when an app opens it): the app closes the chat. */
export function isChatwootClose(m: Record<string, unknown> | null): boolean {
  return m?.type === 'close-widget';
}

/** True for a message from the chat page saying the team wrote (a reply, not the person's own message). */
export function isChatwootReply(m: Record<string, unknown> | null): boolean {
  if (m?.event !== 'onEvent' || m.eventIdentifier !== 'chatwoot:on-message') return false;
  const d = m.data as Record<string, unknown> | undefined;
  return d?.message_type === 1 || d?.message_type === 'outgoing';
}

/**
 * Agents whose session modes are permission levels (Claude Code: Auto / Bypass permissions; Codex: read-only / auto /
 * full access): AppuBot offers their own Auto and Bypass. Other agents' modes are ways of working (Cursor's Agent /
 * Plan / Ask) or their own levels (Gemini's yolo): they get AppuBot's two choices instead, which AppuBot applies itself
 * (agent-runtime `APPROVAL_MODES`). Every agent has a "Permissions" picker either way.
 */
export const PERMISSION_MODE_AGENTS: ReadonlySet<string> = new Set(['claude-code', 'codex']);
export const hasPermissionModes = (providerId: string): boolean => PERMISSION_MODE_AGENTS.has(providerBase(providerId));

/**
 * The computer AppuBot runs on, as people call it (`platform` is Node's `process.platform`): "Mac", "PC" on Windows,
 * else "computer". Words shown to the user and to the bots ("this Mac") go through it.
 */
export function machineName(platform: string): string {
  return platform === 'darwin' ? 'Mac' : platform === 'win32' ? 'PC' : 'computer';
}

/** The app that shows files in their folder: Finder, File Explorer, else the file manager. */
export function fileManagerName(platform: string): string {
  return platform === 'darwin' ? 'Finder' : platform === 'win32' ? 'File Explorer' : 'the file manager';
}

/**
 * Computer use (bots seeing and driving the user's apps) runs on macOS, Windows and Linux: Cua Driver reads each
 * system's accessibility tree (macOS AX, Windows UI Automation, Linux AT-SPI) and sends input to app windows. macOS
 * adds the native helper (quicker window focus, launches and frames). Anywhere else bots run without it.
 */
export function computerUseSupported(platform: string): boolean {
  return platform === 'darwin' || platform === 'win32' || platform === 'linux';
}
