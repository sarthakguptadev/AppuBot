/**
 * AppuBot as an MCP server for MCP clients on this computer (Claude Desktop, Cursor, Codex…): the bots, reached through
 * the app's own HTTP API (protocol `outside.ts`, desktop `core/outsideRoutes.ts`) with the MCP mode's key. It lists
 * bots, sends them work, waits for replies, reads chats, stops a turn and switches a bot's model. It never answers an
 * approval or a bot's question, and never deletes anything: those stay with the person, in the app.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { API_PATH } from '@appubot/protocol';

/** where the app's API is and the key for it (the app writes them while its MCP switch is on) */
export interface OutsideAccess { url: string; key: string }

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };
const text = (t: string): ToolResult => ({ content: [{ type: 'text', text: t }] });
const err = (e: unknown): ToolResult => ({ content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }], isError: true });

/** how long a tool waits for a reply by default: under the minute most MCP clients give a tool */
export const TOOL_WAIT_DEFAULT_S = 45;
const TOOL_WAIT_MAX_S = 600;

interface Reply { bot?: { id: string; name: string }; chat: string; message: string; status: 'complete' | 'cancelled' | 'error' | 'running' | 'waiting'; reply?: string; error?: string }
interface BotRow { id: string; name: string; job?: string; model?: string; busy?: boolean }
interface ChatRow { id: string; title: string; status: string; updatedAt: number; current?: boolean; kind?: string }
interface MessageRow { id: string; role: 'user' | 'bot'; text: string; status: string; at: number; from?: string; files?: string[]; error?: string }

/** A reply in words: what the bot said, or where it stands and how to go on. */
export function replyText(r: Reply): string {
  const who = r.bot?.name ?? 'The bot';
  const ids = `chat ${r.chat}, message ${r.message}`;
  switch (r.status) {
    case 'complete': return r.reply ? r.reply : `${who} finished without a reply (${ids}).`;
    case 'cancelled': return `${who}'s turn was stopped (${ids}).${r.reply ? `\n\nSo far:\n${r.reply}` : ''}`;
    case 'error': return `${who} couldn't finish: ${r.error ?? 'an error'} (${ids}).`;
    case 'waiting': return `${who} is waiting for the person to answer in the AppuBot app (${ids}). Call wait_for_reply later.`;
    default: return `${who} is still working (${ids}). Call wait_for_reply with this chat and message.${r.reply ? `\n\nSo far:\n${r.reply}` : ''}`;
  }
}

const when = (ms: number): string => new Date(ms).toISOString().replace('T', ' ').slice(0, 16);

export function createOutsideServer(access: () => OutsideAccess, fetchImpl: typeof fetch = fetch, version = '0.1.0'): McpServer {
  const api = async <T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> => {
    const a = access();
    let res: Response;
    try {
      res = await fetchImpl(`${a.url.replace(/\/+$/, '')}${API_PATH}${path}`, {
        method: init.method ?? 'GET',
        headers: { authorization: `Bearer ${a.key}`, ...(init.body ? { 'content-type': 'application/json' } : {}) },
        ...(init.body ? { body: JSON.stringify(init.body) } : {}),
      });
    } catch { throw new Error('AppuBot isn\'t running. Open it, then try again.'); }
    const out = await res.json().catch(() => ({})) as T & { error?: string };
    if (res.status === 401) throw new Error('AppuBot refused the key. Turn MCP on in AppuBot › Settings › API.');
    if (!res.ok) throw new Error(out.error ?? `AppuBot answered ${res.status}.`);
    return out;
  };
  const q = (o: Record<string, string | number | undefined>): string => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== '') p.set(k, String(v));
    const s = p.toString();
    return s ? `?${s}` : '';
  };
  /** the chat a tool means: the one named, else the bot's current one */
  const chatOf = async (chat: string | undefined, bot: string | undefined): Promise<string> => {
    if (chat) return chat;
    if (!bot) throw new Error('Name a bot or a chat.');
    const { chats } = await api<{ chats: ChatRow[] }>(`/chats${q({ bot })}`);
    const current = chats.find((c) => c.current) ?? chats[0];
    if (!current) throw new Error(`${bot} has no chat yet.`);
    return current.id;
  };

  const server = new McpServer({ name: 'appubot', version });
  const BOT = z.string().min(1).describe('The bot: its name or id (list_bots).');
  const WAIT = z.number().int().min(0).max(TOOL_WAIT_MAX_S).optional();

  server.registerTool('list_bots', {
    description: 'List the AppuBot bots on this computer: id, name, job, model, and whether each is working now.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const { bots } = await api<{ bots: BotRow[] }>('/bots');
      if (!bots.length) return text('No bots yet.');
      return text(bots.map((b) => `- ${b.name} (id ${b.id})${b.job ? `: ${b.job}` : ''}${b.model ? ` [model ${b.model}]` : ''}${b.busy ? ' [working]' : ''}`).join('\n'));
    } catch (e) { return err(e); }
  });

  server.registerTool('send_message', {
    description: `Send a bot a message: a question or a job for it to do on this computer. It goes to the bot's current chat unless you name a chat or ask for a new one. Waits for the reply up to wait_seconds (default ${TOOL_WAIT_DEFAULT_S}); a longer job comes back as still working, with the chat and message ids for wait_for_reply.`,
    inputSchema: {
      bot: BOT,
      text: z.string().min(1).describe('The message.'),
      chat: z.string().optional().describe('A chat id of the bot\'s to continue (list_chats).'),
      new_chat: z.boolean().optional().describe('Start a new chat for this message.'),
      wait_seconds: WAIT.describe(`How long to wait for the reply (0: don't wait). Default ${TOOL_WAIT_DEFAULT_S}.`),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }, async (a) => {
    try {
      const wait = a.wait_seconds ?? TOOL_WAIT_DEFAULT_S;
      const r = await api<Reply>('/messages', { method: 'POST', body: { bot: a.bot, text: a.text, chat: a.chat, new: a.new_chat, ...(wait ? { timeout: wait } : { wait: false }) } });
      return text(replyText(r));
    } catch (e) { return err(e); }
  });

  server.registerTool('wait_for_reply', {
    description: `Wait for a bot's reply: the message send_message returned, else whatever the chat's bot is writing now, else its latest reply. Waits up to wait_seconds (default ${TOOL_WAIT_DEFAULT_S}).`,
    inputSchema: {
      chat: z.string().optional().describe('The chat id.'),
      bot: z.string().optional().describe('Or the bot, for its current chat.'),
      message: z.string().optional().describe('The message id send_message returned.'),
      wait_seconds: WAIT.describe(`How long to wait. Default ${TOOL_WAIT_DEFAULT_S}.`),
    },
    annotations: { readOnlyHint: true },
  }, async (a) => {
    try {
      const chat = await chatOf(a.chat, a.bot);
      const r = await api<Reply>(`/chats/${encodeURIComponent(chat)}/reply${q({ message: a.message, timeout: Math.max(1, a.wait_seconds ?? TOOL_WAIT_DEFAULT_S) })}`);
      return text(replyText(r));
    } catch (e) { return err(e); }
  });

  server.registerTool('list_chats', {
    description: 'List a bot\'s chats, newest first, marking its current one.',
    inputSchema: { bot: BOT },
    annotations: { readOnlyHint: true },
  }, async (a) => {
    try {
      const { chats } = await api<{ chats: ChatRow[] }>(`/chats${q({ bot: a.bot })}`);
      if (!chats.length) return text('No chats yet.');
      return text(chats.map((c) => `- ${c.title} (id ${c.id}, ${when(c.updatedAt)}${c.status !== 'idle' ? `, ${c.status}` : ''}${c.current ? ', current' : ''}${c.kind ? `, ${c.kind}` : ''})`).join('\n'));
    } catch (e) { return err(e); }
  });

  server.registerTool('read_chat', {
    description: 'Read the latest messages of a chat (a bot\'s current chat when only the bot is named), as text.',
    inputSchema: {
      chat: z.string().optional().describe('The chat id.'),
      bot: z.string().optional().describe('Or the bot, for its current chat.'),
      limit: z.number().int().min(1).max(200).optional().describe('How many messages, newest last. Default 20.'),
    },
    annotations: { readOnlyHint: true },
  }, async (a) => {
    try {
      const chat = await chatOf(a.chat, a.bot);
      const { messages } = await api<{ messages: MessageRow[] }>(`/chats/${encodeURIComponent(chat)}/messages${q({ limit: a.limit })}`);
      if (!messages.length) return text('No messages yet.');
      return text(messages.map((m) => {
        const who = m.role === 'user' ? (m.from ?? 'Person') : (m.from ?? 'Bot');
        const extra = [m.files?.length ? `[files: ${m.files.join(', ')}]` : '', m.status === 'streaming' ? '[still writing]' : '', m.error ? `[error: ${m.error}]` : ''].filter(Boolean).join(' ');
        return `${who} (${when(m.at)}):\n${m.text || '(no text)'}${extra ? `\n${extra}` : ''}`;
      }).join('\n\n'));
    } catch (e) { return err(e); }
  });

  server.registerTool('interrupt', {
    description: 'Stop what a bot is doing in a chat (its current chat when only the bot is named), and the messages waiting behind it. Nothing is deleted.',
    inputSchema: {
      chat: z.string().optional().describe('The chat id.'),
      bot: z.string().optional().describe('Or the bot, for its current chat.'),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  }, async (a) => {
    try {
      const chat = await chatOf(a.chat, a.bot);
      await api(`/chats/${encodeURIComponent(chat)}/stop`, { method: 'POST' });
      return text(`Stopped chat ${chat}.`);
    } catch (e) { return err(e); }
  });

  server.registerTool('list_models', {
    description: 'List the models a bot can switch to, and the one it uses.',
    inputSchema: { bot: BOT },
    annotations: { readOnlyHint: true },
  }, async (a) => {
    try {
      const r = await api<{ current: string | null; models: { id: string; name: string }[] }>(`/models${q({ bot: a.bot })}`);
      if (!r.models.length) return text('This bot\'s agent lists no models.');
      return text(r.models.map((m) => `- ${m.name} (id ${m.id})${m.id === r.current ? ', current' : ''}`).join('\n'));
    } catch (e) { return err(e); }
  });

  server.registerTool('switch_model', {
    description: 'Switch the model a bot uses, for its current chat and its next ones (list_models).',
    inputSchema: { bot: BOT, model: z.string().min(1).describe('The model id or name.') },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  }, async (a) => {
    try {
      const r = await api<{ model: string | null }>('/model', { method: 'POST', body: { bot: a.bot, model: a.model } });
      return text(`${a.bot} now uses ${r.model ?? 'its default model'}.`);
    } catch (e) { return err(e); }
  });

  return server;
}
