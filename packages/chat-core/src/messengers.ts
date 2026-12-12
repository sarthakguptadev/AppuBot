/**
 * What Slack, Discord, WhatsApp and iMessage need from a bot's reply: Slack's own markup ("mrkdwn") and WhatsApp's, messages cut
 * to each service's length with code blocks closed and reopened across the cut, and the links that set a bot up there
 * (Slack's create-an-app page filled in from a manifest, Discord's add-to-a-server page).
 */

/** Slack shows long messages folded; this keeps each part readable. */
export const SLACK_CHUNK = 3500;
/** Discord's limit is 2,000 characters per message. */
export const DISCORD_CHUNK = 1900;
/** WhatsApp folds long messages behind "Read more"; this keeps each part readable. */
export const WHATSAPP_CHUNK = 4000;
/** iMessage has no markup and no hard limit; this keeps each bubble readable. */
export const IMESSAGE_CHUNK = 3000;

export const SLACK_BOT_TOKEN = /^xoxb-[A-Za-z0-9-]{20,}$/;
export const SLACK_APP_TOKEN = /^xapp-[A-Za-z0-9-]{20,}$/;
/** a Discord bot token: three dot-separated base64url parts */
export const DISCORD_BOT_TOKEN = /^[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{20,}$/;

const FENCE = /^\s{0,3}(```+|~~~+)\s*([\w#+.-]*)\s*$/;
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

const slackEscape = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const stripMarks = (s: string): string => s.replace(/\*\*|__|`/g, '');

/** Inline Markdown on one line → Slack mrkdwn. */
export function slackInline(src: string): string {
  const held: string[] = [];
  const hold = (s: string): string => `\u0000${held.push(s) - 1}\u0000`;
  let s = src
    .replace(/(`+)([^`\n]|[^`\n][\s\S]*?[^`\n])\1(?!`)/g, (_, _t, code: string) => hold(`\`${slackEscape(code.trim() || code)}\``))
    .replace(/!?\[([^\]\n]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g, (all, text: string, url: string) =>
      /^(https?:|mailto:)/i.test(url) ? hold(`<${url.replace(/[|>]/g, encodeURIComponent)}|${slackEscape(stripMarks(text || url))}>`) : hold(slackEscape(text || all)))
    .replace(/<((?:https?|mailto):[^>\s]+)>/g, (_, url: string) => hold(`<${url}>`));
  s = slackEscape(s)
    .replace(/\*\*\*(?=\S)([^*\n]*?\S)\*\*\*/g, '\u0001_$1_\u0001')
    .replace(/\*\*(?=\S)([^\n]*?\S)\*\*/g, '\u0001$1\u0001')
    .replace(/(^|[^\w])__(?=\S)([^\n]*?\S)__(?!\w)/g, '$1\u0001$2\u0001')
    .replace(/(^|[^*\w])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![*\w])/g, '$1_$2_')
    .replace(/~~(?=\S)([^\n]*?\S)~~/g, '~$1~')
    .replace(/\u0001/g, '*');
  for (let i = 0; i < 4 && s.includes('\u0000'); i++) s = s.replace(/\u0000(\d+)\u0000/g, (_, n: string) => held[Number(n)] ?? '');
  return s;
}

const cells = (line: string): string[] => {
  let t = line.trim();
  if (t.startsWith('|')) t = t.slice(1);
  if (t.endsWith('|') && !t.endsWith('\\|')) t = t.slice(0, -1);
  return t.split(/(?<!\\)\|/).map((c) => stripMarks(c.trim().replace(/\\\|/g, '|')));
};

/** A Markdown table as aligned monospace lines (neither service draws tables). */
function tableLines(rows: string[][]): string[] {
  const n = Math.max(...rows.map((r) => r.length));
  const width = Array.from({ length: n }, (_, i) => Math.min(40, Math.max(...rows.map((r) => [...(r[i] ?? '')].length))));
  const pad = (s: string, w: number) => s + ' '.repeat(Math.max(0, w - [...s].length));
  const line = (r: string[]) => width.map((w, i) => pad(r[i] ?? '', w)).join('  ').trimEnd();
  return [line(rows[0]!), width.map((w) => '─'.repeat(w)).join('  '), ...rows.slice(1).map(line)];
}

/** A line of a converted reply; \`fence\`: it opens or closes a code block (which a cut must close and reopen). */
interface Line { text: string; fence?: boolean }

const OPEN = '```';

function lines(md: string, convert: (line: string) => string, fence: (lang: string) => string, codeLine: (s: string) => string): Line[] {
  const src = md.replace(/\r\n?/g, '\n').split('\n');
  const out: Line[] = [];
  for (let i = 0; i < src.length; i++) {
    const line = src[i]!;
    const f = FENCE.exec(line);
    if (f) {
      const close = f[1]!.slice(0, 3);
      out.push({ text: fence(f[2] ?? ''), fence: true });
      for (i++; i < src.length && !src[i]!.trimStart().startsWith(close); i++) out.push({ text: codeLine(src[i]!) });
      out.push({ text: OPEN, fence: true });
      continue;
    }
    if (line.includes('|') && i + 1 < src.length && TABLE_SEP.test(src[i + 1]!) && src[i + 1]!.includes('-')) {
      const rows = [cells(line)];
      for (i += 2; i < src.length && src[i]!.includes('|') && src[i]!.trim(); i++) rows.push(cells(src[i]!));
      i--;
      out.push({ text: OPEN, fence: true });
      for (const l of tableLines(rows)) out.push({ text: codeLine(l) });
      out.push({ text: OPEN, fence: true });
      continue;
    }
    out.push({ text: convert(line) });
  }
  // no runs of blank lines outside code
  let code = false;
  return out.filter((l, k) => {
    if (l.fence) code = !code;
    return code || l.fence || l.text.trim() !== '' || (k > 0 && out[k - 1]!.text.trim() !== '');
  });
}

/** Lines into messages of at most \`max\` characters; a code block cut in two is closed and opened again. */
function pack(ls: Line[], max: number): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  let size = 0;
  let code = false;
  const room = max - 8;
  const push = () => {
    if (code) cur.push(OPEN);
    const text = cur.join('\n').trim();
    if (text && text !== `${OPEN}\n${OPEN}`) out.push(text);
    cur = code ? [OPEN] : [];
    size = cur.length ? 4 : 0;
  };
  for (const l of ls) {
    let text = l.text;
    // a line longer than a message: cut at a space where there is one
    while (text.length > room) {
      const space = text.lastIndexOf(' ', room - size);
      const at = space > room / 2 - size ? space : room - size;
      if (at <= 0) { push(); continue; }
      cur.push(text.slice(0, at));
      size += at + 1;
      push();
      text = text.slice(at).trimStart();
    }
    if (size && size + text.length + 1 > room) push();
    cur.push(text);
    size += text.length + 1;
    if (l.fence) code = !code;
  }
  code = false;
  push();
  return out;
}

function slackLine(line: string): string {
  const h = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
  if (h) return `*${slackInline(h[1]!).replace(/^\*(.*)\*$/, '$1')}*`;
  if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) return '──────────';
  const q = /^\s{0,3}>\s?(.*)$/.exec(line);
  if (q) return `> ${slackInline(q[1]!)}`;
  const li = /^(\s*)[-*+]\s+(?:\[([ xX])\]\s+)?(.*)$/.exec(line);
  if (li) {
    const indent = '    '.repeat(Math.floor(li[1]!.replace(/\t/g, '  ').length / 2));
    const mark = li[2] === undefined ? '•' : li[2] === ' ' ? '☐' : '☑';
    return `${indent}${mark} ${slackInline(li[3]!)}`;
  }
  return slackInline(line.replace(/\s+$/, ''));
}

/** The reply as Slack messages in mrkdwn, each at most \`max\` characters. */
export function slackChunks(md: string, max = SLACK_CHUNK): string[] {
  return pack(lines(md, slackLine, () => OPEN, slackEscape), max);
}

/** The whole reply as Slack mrkdwn (button cards, a question's text). */
export function slackMrkdwn(md: string): string {
  return slackChunks(md, Number.MAX_SAFE_INTEGER).join('\n');
}

/** Inline Markdown on one line → WhatsApp's markup: *bold*, _italic_, ~strike~ and code; links as text and address. */
export function whatsappInline(src: string): string {
  const held: string[] = [];
  const hold = (s: string): string => `\u0000${held.push(s) - 1}\u0000`;
  let s = src
    .replace(/(`+)([^`\n]|[^`\n][\s\S]*?[^`\n])\1(?!`)/g, (_, _t, code: string) => hold(`\`${code.trim() || code}\``))
    .replace(/!?\[([^\]\n]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g, (all, text: string, url: string) => {
      const label = stripMarks(text);
      if (!/^(https?:|mailto:)/i.test(url)) return hold(label || all);
      return hold(!label || label === url ? url : `${label} (${url})`);
    })
    .replace(/<((?:https?|mailto):[^>\s]+)>/g, (_, url: string) => hold(url));
  s = s
    .replace(/\*\*\*(?=\S)([^*\n]*?\S)\*\*\*/g, '\u0001_$1_\u0001')
    .replace(/\*\*(?=\S)([^\n]*?\S)\*\*/g, '\u0001$1\u0001')
    .replace(/(^|[^\w])__(?=\S)([^\n]*?\S)__(?!\w)/g, '$1\u0001$2\u0001')
    .replace(/(^|[^*\w])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![*\w])/g, '$1_$2_')
    .replace(/~~(?=\S)([^\n]*?\S)~~/g, '~$1~')
    .replace(/\u0001/g, '*');
  for (let i = 0; i < 4 && s.includes('\u0000'); i++) s = s.replace(/\u0000(\d+)\u0000/g, (_, n: string) => held[Number(n)] ?? '');
  return s;
}

function whatsappLine(line: string): string {
  const h = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
  if (h) return `*${whatsappInline(h[1]!).replace(/^\*(.*)\*$/, '$1')}*`;
  if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) return '──────────';
  const q = /^\s{0,3}>\s?(.*)$/.exec(line);
  if (q) return `> ${whatsappInline(q[1]!)}`;
  const li = /^(\s*)[-*+]\s+(?:\[([ xX])\]\s+)?(.*)$/.exec(line);
  if (li) {
    const indent = '    '.repeat(Math.floor(li[1]!.replace(/\t/g, '  ').length / 2));
    const mark = li[2] === undefined ? '•' : li[2] === ' ' ? '☐' : '☑';
    return `${indent}${mark} ${whatsappInline(li[3]!)}`;
  }
  return whatsappInline(line.replace(/\s+$/, ''));
}

/** The reply as WhatsApp messages in its markup, each at most max characters. */
export function whatsappChunks(md: string, max = WHATSAPP_CHUNK): string[] {
  return pack(lines(md, whatsappLine, () => OPEN, (s) => s), max);
}

/** Inline Markdown on one line → plain text (iMessage draws no markup): marks dropped, links as text and address. */
export function plainInline(src: string): string {
  const held: string[] = [];
  const hold = (s: string): string => `\u0000${held.push(s) - 1}\u0000`;
  let s = src
    .replace(/(`+)([^`\n]|[^`\n][\s\S]*?[^`\n])\1(?!`)/g, (_, _t, code: string) => hold(code.trim() || code))
    .replace(/!?\[([^\]\n]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g, (all, text: string, url: string) => {
      const label = stripMarks(text);
      if (!/^(https?:|mailto:)/i.test(url)) return hold(label || all);
      return hold(!label || label === url ? url : `${label} (${url})`);
    })
    .replace(/<((?:https?|mailto):[^>\s]+)>/g, (_, url: string) => hold(url));
  s = s
    .replace(/\*\*\*(?=\S)([^*\n]*?\S)\*\*\*/g, '$1')
    .replace(/\*\*(?=\S)([^\n]*?\S)\*\*/g, '$1')
    .replace(/(^|[^\w])__(?=\S)([^\n]*?\S)__(?!\w)/g, '$1$2')
    .replace(/(^|[^*\w])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![*\w])/g, '$1$2')
    .replace(/(^|[^\w])_(?=[^\s_])([^_\n]*?[^\s_])_(?!\w)/g, '$1$2')
    .replace(/~~(?=\S)([^\n]*?\S)~~/g, '$1');
  for (let i = 0; i < 4 && s.includes('\u0000'); i++) s = s.replace(/\u0000(\d+)\u0000/g, (_, n: string) => held[Number(n)] ?? '');
  return s;
}

function plainLine(line: string): string {
  const h = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
  if (h) return plainInline(h[1]!);
  if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) return '──────────';
  const q = /^\s{0,3}>\s?(.*)$/.exec(line);
  if (q) return `“${plainInline(q[1]!)}”`;
  const li = /^(\s*)[-*+]\s+(?:\[([ xX])\]\s+)?(.*)$/.exec(line);
  if (li) {
    const indent = '    '.repeat(Math.floor(li[1]!.replace(/\t/g, '  ').length / 2));
    const mark = li[2] === undefined ? '•' : li[2] === ' ' ? '☐' : '☑';
    return `${indent}${mark} ${plainInline(li[3]!)}`;
  }
  return plainInline(line.replace(/\s+$/, ''));
}

/** The reply as iMessage bubbles in plain text (code shown as it is, without fences), each at most max characters. */
export function imessageChunks(md: string, max = IMESSAGE_CHUNK): string[] {
  return pack(lines(md, plainLine, () => OPEN, (s) => s), max)
    .map((c) => c.split('\n').filter((l) => l.trim() !== OPEN).join('\n').trim())
    .filter(Boolean);
}

/** The reply as Discord messages (Discord reads Markdown itself; tables become code blocks), each at most \`max\`. */
export function discordChunks(md: string, max = DISCORD_CHUNK): string[] {
  return pack(lines(md, (l) => l.replace(/\s+$/, ''), (lang) => `${OPEN}${lang}`, (s) => s), max);
}

/** What a bot's Slack app is made from. */
export interface SlackAppFace { name: string; job?: string; color?: string }

/**
 * A Slack app manifest for one bot: a bot user that is always online, a Messages tab people can write in, Socket
 * Mode (so a computer without a public address takes its events), and the scopes for direct messages and mentions,
 * replies, reactions, files both ways and people's names.
 */
export function slackManifest(face: SlackAppFace): Record<string, unknown> {
  const name = face.name.trim().slice(0, 35) || 'AppuBot';
  const description = (face.job ?? '').replace(/\s+/g, ' ').trim().slice(0, 139);
  const color = /^#[0-9a-f]{6}$/i.test(face.color ?? '') ? face.color! : '#1f1f1f';
  const handle = name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'appubot';
  return {
    display_information: { name, ...(description ? { description } : {}), background_color: color },
    features: {
      app_home: { home_tab_enabled: false, messages_tab_enabled: true, messages_tab_read_only_enabled: false },
      bot_user: { display_name: handle, always_online: true },
    },
    oauth_config: {
      scopes: { bot: ['app_mentions:read', 'chat:write', 'im:history', 'im:read', 'im:write', 'files:read', 'files:write', 'reactions:write', 'users:read'] },
    },
    settings: {
      event_subscriptions: { bot_events: ['app_mention', 'message.im'] },
      interactivity: { is_enabled: true },
      org_deploy_enabled: false,
      socket_mode_enabled: true,
      token_rotation_enabled: false,
    },
  };
}

/** Slack's create-an-app page with the manifest filled in. */
export function slackCreateAppUrl(face: SlackAppFace): string {
  return `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(slackManifest(face)))}`;
}

/** What a Discord bot asks for in a server: add reactions, see channels, send, attach, read history, send in threads. */
export const DISCORD_PERMISSIONS = String((1n << 6n) | (1n << 10n) | (1n << 11n) | (1n << 15n) | (1n << 16n) | (1n << 38n));

/** Discord's page that adds the bot (by its application id) to one of the user's servers. */
export function discordInviteUrl(applicationId: string): string {
  return `https://discord.com/oauth2/authorize?client_id=${encodeURIComponent(applicationId)}&scope=bot&permissions=${DISCORD_PERMISSIONS}`;
}

/** Discord's developer page, where a bot is made. */
export const DISCORD_DEVELOPER_URL = 'https://discord.com/developers/applications';
