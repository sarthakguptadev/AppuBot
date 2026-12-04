/**
 * The HTTP API the bots are reached by from outside the app (protocol `outside.ts`; keys: services/outsideApi.ts),
 * mounted on the gateway under `API_PATH`. A key goes in `Authorization: Bearer` only (never in an address, where a
 * browser's history or a log would keep it), and the gateway answers no web page (`corsOrigin`), so a site the person
 * visits can't call it with one. A bot's key reaches that bot alone; the MCP mode's reaches every bot.
 *
 *   GET  /bots                       the bots the key reaches
 *   POST /messages                   send a bot a message; the reply as one answer, or streamed (`stream`, or
 *                                    `Accept: text/event-stream`): `start`, `text` as it is written, `done`
 *   GET  /chats?bot=                 a bot's chats
 *   GET  /chats/:id/messages         a chat's latest messages, as text
 *   GET  /chats/:id/reply?message=   waits for a reply (the one `message` names, else the turn running there)
 *   POST /chats/:id/stop             stops the turn running there, and what waits behind it
 *   GET  /models?bot=                the models the bot can switch to
 *   POST /model                      switches the bot's model
 *
 * Nothing here answers an approval or a question, or deletes anything: those stay with the person, in the app.
 */
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import { API_TEXT_MAX, API_WAIT_DEFAULT_S, API_WAIT_MAX_S, currentChat, type Bot, type Message, type NetRoute, type Thread } from '@appubot/protocol';
import { replyTextOf } from '@appubot/chat-core';
import type { CoreCtx } from './context';
import type { ApiCaller } from './services/outsideApi';
import { errMsg, RpcError } from './util';

type Env = { Variables: { route: NetRoute; caller: ApiCaller } };
type Status = 'complete' | 'cancelled' | 'error' | 'running' | 'waiting';
/** a reply as the API gives it */
interface Outcome { status: Status; reply: string; error?: string }

const BODY_MAX = 1024 * 1024;
const MESSAGES_DEFAULT = 20;
const MESSAGES_MAX = 200;

const SendSchema = z.object({
  bot: z.string().min(1).max(200).optional(),
  text: z.string().min(1).max(API_TEXT_MAX),
  /** a chat of the bot's to continue; absent: its current chat */
  chat: z.string().min(1).max(200).optional(),
  /** a new chat for this message */
  new: z.boolean().optional(),
  /** false: answer as soon as the message is in, without the reply */
  wait: z.boolean().optional(),
  /** how long to wait for the reply, in seconds */
  timeout: z.number().int().min(1).max(API_WAIT_MAX_S).optional(),
  stream: z.boolean().optional(),
});
const ModelSchema = z.object({ bot: z.string().min(1).max(200).optional(), model: z.string().min(1).max(200) });

class ApiError extends Error {
  constructor(public status: 400 | 401 | 403 | 404 | 409 | 503, message: string) { super(message); }
}

/** a message's words: its text parts (a bot's reply as `replyTextOf` reads it) */
function textOf(m: Message): string {
  return m.role === 'agent' ? replyTextOf(m) : m.parts.flatMap((p) => (p.type === 'text' ? [p.text.trim()] : [])).filter(Boolean).join('\n\n');
}

export function outsideRoutes(ctx: CoreCtx): Hono<Env> {
  const s = ctx.s;
  const api = new Hono<Env>();

  api.use('*', bodyLimit({ maxSize: BODY_MAX, onError: (c) => c.json({ error: 'Request too large' }, 413) }));
  api.use('*', async (c, next) => {
    if (ctx.deps.cloud) return c.json({ error: 'Not found' }, 404);
    const h = c.req.header('authorization');
    const caller = s.api.verify(h?.toLowerCase().startsWith('bearer ') ? h.slice(7).trim() : undefined, c.get('route'));
    if (!caller) return c.json({ error: 'Unauthorized' }, 401);
    c.set('caller', caller);
    await next();
  });

  /** the bot a request names (an id, a name or a slug, in any case); a bot's key needs none */
  const botOf = (caller: ApiCaller, ref: string | undefined): Bot => {
    if (caller.botId) {
      const own = s.bots.require(caller.botId);
      if (ref && !named(own, ref)) throw new ApiError(403, `This key is for ${own.name}.`);
      return own;
    }
    if (!ref) throw new ApiError(400, 'Name the bot (`bot`).');
    const bots = s.bots.list();
    const bot = bots.find((b) => b.id === ref) ?? bots.find((b) => named(b, ref));
    if (!bot) throw new ApiError(404, `No bot called ${ref}.`);
    return bot;
  };
  const named = (b: Bot, ref: string): boolean => {
    const r = ref.trim().toLowerCase();
    return b.id === ref || b.slug.toLowerCase() === r || b.name.trim().toLowerCase() === r;
  };
  /** a chat the key may reach */
  const chatOf = (caller: ApiCaller, id: string): Thread => {
    const t = s.threads.get(id);
    if (!t || (caller.botId && t.botId !== caller.botId) || !s.bots.get(t.botId)) throw new ApiError(404, `No chat ${id}.`);
    return t;
  };
  const botView = (b: Bot) => ({ id: b.id, name: b.name, ...(b.job ? { job: b.job } : {}), ...(b.modelId ? { model: b.modelId } : {}) });
  const chatView = (t: Thread, current?: string) => ({
    id: t.id, bot: t.botId, title: t.title, status: t.status, updatedAt: t.lastActiveAt ?? t.updatedAt,
    ...(t.id === current ? { current: true } : {}), ...(t.source === 'channel' || t.source === 'group' ? { kind: t.source } : {}),
  });
  const messageView = (m: Message) => {
    const files = m.parts.flatMap((p) => (p.type === 'file' || p.type === 'page' ? [p.file.name] : []));
    return {
      id: m.id, role: m.role === 'agent' ? 'bot' : 'user', text: textOf(m), status: m.status, at: m.createdAt,
      ...(m.from ? { from: m.from.name } : {}), ...(files.length ? { files } : {}), ...(m.error ? { error: m.error } : {}),
    };
  };

  /** a reply that has finished, or null while it is still to come */
  const settled = (threadId: string, messageId: string): Outcome | null => {
    if (s.chat.currentAgentMessage(threadId)?.id === messageId) return null;
    const m = s.threads.findMessage(threadId, messageId);
    if (!m || m.status === 'streaming') return null;
    return { status: m.status, reply: replyTextOf(m), ...(m.error ? { error: m.error } : {}) };
  };
  /** where a reply stands now that the wait is over: still running, or waiting for the person in the app */
  const unsettled = (threadId: string, messageId: string): Outcome => {
    const m = s.chat.currentAgentMessage(threadId)?.id === messageId ? s.chat.currentAgentMessage(threadId) : undefined;
    return { status: s.threads.get(threadId)?.status === 'waiting' ? 'waiting' : 'running', reply: m ? replyTextOf(m) : '' };
  };

  /** Waits for a reply until `ms` pass or `signal` aborts. */
  const waitReply = (threadId: string, messageId: string, ms: number, signal?: AbortSignal): Promise<Outcome> => {
    const now = settled(threadId, messageId);
    if (now) return Promise.resolve(now);
    return new Promise((resolve) => {
      const end = (o: Outcome) => { off(); clearTimeout(timer); signal?.removeEventListener('abort', onAbort); resolve(o); };
      const off = s.chat.onTurnCompleted((e) => {
        if (e.message.id !== messageId) return;
        end({ status: e.status, reply: replyTextOf(e.message), ...(e.message.error ? { error: e.message.error } : {}) });
      });
      const timer = setTimeout(() => end(unsettled(threadId, messageId)), ms);
      const onAbort = () => end(unsettled(threadId, messageId));
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  };

  const fail = (c: Context<Env>, e: unknown) => {
    if (e instanceof ApiError) return c.json({ error: e.message }, e.status);
    if (e instanceof z.ZodError) return c.json({ error: e.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ') }, 400);
    if (e instanceof RpcError) {
      const status = e.code === 'not_found' ? 404 : e.code === 'invalid_params' ? 400 : e.code === 'forbidden' ? 403 : e.code === 'update_required' || e.code === 'unavailable' ? 503 : 409;
      return c.json({ error: e.message, code: e.code }, status);
    }
    ctx.log.warn('api: a request failed', errMsg(e));
    return c.json({ error: 'Internal error' }, 500);
  };
  const body = async (c: Context<Env>): Promise<unknown> => {
    try { return await c.req.json(); } catch { throw new ApiError(400, 'Send a JSON body.'); }
  };
  const seconds = (v: string | undefined, dflt: number): number => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.min(n, API_WAIT_MAX_S) : dflt;
  };

  api.get('/bots', (c) => {
    const caller = c.get('caller');
    const bots = caller.botId ? [s.bots.require(caller.botId)] : s.bots.list();
    return c.json({ bots: bots.map((b) => ({ ...botView(b), busy: s.threads.conversationThreads(b.id).some((t) => s.chat.isBusy(t.id)) })) });
  });

  api.post('/messages', async (c) => {
    try {
      const p = SendSchema.parse(await body(c));
      const caller = c.get('caller');
      const bot = botOf(caller, p.bot);
      let thread: Thread | undefined;
      if (p.chat) {
        thread = chatOf(caller, p.chat);
        if (thread.botId !== bot.id) throw new ApiError(400, `Chat ${p.chat} is another bot's.`);
        if (thread.source === 'group') throw new ApiError(400, 'That chat is a group\'s.');
      } else if (p.new) thread = s.chat.startThread(bot.id, 'desktop');
      const streaming = p.stream ?? (c.req.header('accept') ?? '').includes('text/event-stream');
      // the reply's words as they come (heard from before the send, so none is missed): each text part's pieces, a
      // bubble the bot sent on its own whole, parts apart
      let message = '';
      let lastPart = -1;
      const pieces: string[] = [];
      let write: ((text: string) => void) | null = null;
      const take = (partIndex: number, text: string) => {
        const piece = (lastPart >= 0 && partIndex !== lastPart ? '\n\n' : '') + text;
        lastPart = partIndex;
        if (write) write(piece); else pieces.push(piece);
      };
      const off = streaming ? ctx.bus.on((e) => {
        if (e.event === 'message.delta') {
          const d = e.payload as { messageId: string; partIndex: number; partType: string; delta: string };
          if (d.messageId === message && d.partType === 'text' && d.delta) take(d.partIndex, d.delta);
        } else if (e.event === 'message.part') {
          const d = e.payload as { messageId: string; partIndex: number; part: Message['parts'][number] };
          if (d.messageId === message && d.part.type === 'text' && d.part.said && d.part.text.trim()) take(d.partIndex, d.part.text.trim());
        }
      }) : () => undefined;
      let sent: ReturnType<typeof s.chat.send>;
      try {
        sent = s.chat.send({ botId: bot.id, ...(thread ? { threadId: thread.id } : {}), text: p.text, attachments: [], images: [] }, 'desktop', { device: 'api' });
      } catch (e) { off(); throw e; }
      message = sent.agentMessageId;
      const chat = sent.userMessage.threadId;
      const head = { bot: { id: bot.id, name: bot.name }, chat, message };
      const ms = (p.timeout ?? API_WAIT_DEFAULT_S) * 1000;
      if (streaming) {
        return streamSSE(c, async (stream) => {
          const abort = new AbortController();
          stream.onAbort(() => abort.abort());
          try {
            await stream.writeSSE({ event: 'start', data: JSON.stringify(head) });
            const send = (text: string) => { void stream.writeSSE({ event: 'text', data: JSON.stringify({ text }) }); };
            for (const piece of pieces.splice(0)) send(piece);
            write = send;
            const out = await waitReply(chat, message, ms, abort.signal);
            // the bus holds a delta back for a moment: what it still holds of this reply comes before `done`
            ctx.bus.flush();
            if (!abort.signal.aborted) await stream.writeSSE({ event: 'done', data: JSON.stringify({ ...head, ...out }) });
          } finally { off(); }
        });
      }
      if (p.wait === false) return c.json({ ...head, status: 'running' }, 202);
      const out = await waitReply(chat, message, ms, c.req.raw.signal);
      return c.json({ ...head, ...out }, out.status === 'running' || out.status === 'waiting' ? 202 : 200);
    } catch (e) { return fail(c, e); }
  });

  api.get('/chats', (c) => {
    try {
      const caller = c.get('caller');
      const bot = botOf(caller, c.req.query('bot'));
      const threads = s.threads.list({ botId: bot.id, limit: 50 });
      const current = currentChat(s.threads.conversationThreads(bot.id), bot.id)?.id;
      return c.json({ chats: threads.map((t) => chatView(t, current)) });
    } catch (e) { return fail(c, e); }
  });

  api.get('/chats/:id/messages', (c) => {
    try {
      const t = chatOf(c.get('caller'), c.req.param('id'));
      const limit = Math.max(1, Math.min(Math.floor(Number(c.req.query('limit')) || MESSAGES_DEFAULT), MESSAGES_MAX));
      const messages = s.threads.messages(t.id, { limit }).filter((m) => m.via !== 'system' || textOf(m));
      return c.json({ chat: chatView(t), messages: messages.map(messageView) });
    } catch (e) { return fail(c, e); }
  });

  api.get('/chats/:id/reply', async (c) => {
    try {
      const t = chatOf(c.get('caller'), c.req.param('id'));
      const asked = c.req.query('message');
      // no message named: the reply being written there now, else the chat's latest
      const message = asked ?? s.chat.currentAgentMessage(t.id)?.id ?? [...s.threads.messages(t.id, { limit: 20 })].reverse().find((m) => m.role === 'agent')?.id;
      if (!message) throw new ApiError(404, 'No reply in that chat yet.');
      if (asked && !s.threads.findMessage(t.id, asked) && !s.chat.hasWork(t.id)) throw new ApiError(404, `No message ${asked} in that chat.`);
      const out = await waitReply(t.id, message, seconds(c.req.query('timeout'), API_WAIT_DEFAULT_S) * 1000, c.req.raw.signal);
      return c.json({ chat: t.id, message, ...out }, out.status === 'running' || out.status === 'waiting' ? 202 : 200);
    } catch (e) { return fail(c, e); }
  });

  api.post('/chats/:id/stop', async (c) => {
    try {
      const t = chatOf(c.get('caller'), c.req.param('id'));
      await s.chat.cancel(t.id);
      return c.json({ ok: true });
    } catch (e) { return fail(c, e); }
  });

  api.get('/models', async (c) => {
    try {
      const bot = botOf(c.get('caller'), c.req.query('bot'));
      const chat = currentChat(s.threads.conversationThreads(bot.id), bot.id);
      // the chat's own list once its agent has said it, else the agent's
      const listed = chat?.models.length ? chat.models : (await s.providers.choices(bot.providerId)).models;
      return c.json({ bot: bot.id, current: bot.modelId ?? chat?.modelId ?? null, models: listed.map((m) => ({ id: m.id, name: m.name })) });
    } catch (e) { return fail(c, e); }
  });

  api.post('/model', async (c) => {
    try {
      const p = ModelSchema.parse(await body(c));
      const bot = botOf(c.get('caller'), p.bot);
      const chat = currentChat(s.threads.conversationThreads(bot.id), bot.id);
      const listed = chat?.models.length ? chat.models : (await s.providers.choices(bot.providerId)).models;
      const want = p.model.trim().toLowerCase();
      const model = listed.find((m) => m.id === p.model) ?? listed.find((m) => m.id.toLowerCase() === want || m.name.trim().toLowerCase() === want);
      if (listed.length && !model) throw new ApiError(400, `${bot.name} has no model ${p.model}. Models: ${listed.map((m) => m.id).join(', ')}`);
      const next = s.bots.update(bot.id, { modelId: model?.id ?? p.model });
      return c.json({ bot: next.id, model: next.modelId ?? null });
    } catch (e) { return fail(c, e); }
  });

  api.notFound((c) => c.json({ error: 'Not found' }, 404));
  return api;
}
