/**
 * Anthropic Messages (`POST /messages`, streamed): Anthropic's API, and the Messages servers of Z.ai, Kimi Code,
 * Morph, Ollama, OpenCode Go and others. Tool use comes as content blocks whose input arrives as JSON pieces.
 */
import { cutOff, postJson } from '../http';
import { jsonData, readSse } from '../sse';
import type { CallOptions, Connection, FinishReason, ImagePart, ModelEvent, ModelRequest, TextPart } from '../types';
import { parseArgs } from './chat';

/** Messages requires an output cap; this is the default when the request has none. */
export const ANTHROPIC_DEFAULT_MAX_TOKENS = 8192;

export function anthropicBody(req: ModelRequest): Record<string, unknown> {
  const messages: { role: 'user' | 'assistant'; content: unknown[] }[] = [];
  const push = (role: 'user' | 'assistant', blocks: unknown[]) => {
    const last = messages.at(-1);
    if (last?.role === role) last.content.push(...blocks);
    else messages.push({ role, content: blocks });
  };
  const seen = (parts: (TextPart | ImagePart)[]) => parts.map((p) => (p.type === 'text' ? { type: 'text', text: p.text } : { type: 'image', source: { type: 'base64', media_type: p.mediaType, data: p.data } }));
  for (const m of req.messages) {
    if (m.role === 'tool') { push('user', [{ type: 'tool_result', tool_use_id: m.toolCallId, content: m.opens?.length ? m.opens.map((name) => ({ type: 'tool_reference', tool_name: name })) : typeof m.content === 'string' ? m.content : seen(m.content) }]); continue; }
    if (m.role === 'user') { push('user', typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : seen(m.content)); continue; }
    push('assistant', typeof m.content === 'string' ? [{ type: 'text', text: m.content }]
      : m.content.flatMap((p): unknown[] => (p.type === 'text' ? [{ type: 'text', text: p.text }] : p.type === 'tool-call' ? [{ type: 'tool_use', id: p.id, name: p.name, input: p.input ?? {} }] : [])));
  }
  // three marks: the tools, the system prompt, and the conversation so far
  const mark = req.cache ? { cache_control: { type: 'ephemeral' } } : {};
  const last = messages.at(-1);
  // a late tool isn't in the prompt, so it can't carry the tools' mark
  const marked = req.tools?.filter((t) => !t.late).at(-1);
  if (req.cache && last?.role === 'user' && last.content.length) last.content.push({ ...(last.content.pop() as object), ...mark });
  return {
    model: req.model,
    messages,
    stream: true,
    max_tokens: req.maxTokens ?? ANTHROPIC_DEFAULT_MAX_TOKENS,
    ...(req.system ? { system: req.cache ? [{ type: 'text', text: req.system, ...mark }] : req.system } : {}),
    ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
    ...(req.tools?.length ? { tools: req.tools.map((t) => ({ name: t.name, ...(t.description ? { description: t.description } : {}), input_schema: t.parameters, ...(t.late ? { defer_loading: true } : {}), ...(t === marked ? mark : {}) })) } : {}),
    ...req.extra,
  };
}

const STOP: Record<string, FinishReason> = { end_turn: 'stop', stop_sequence: 'stop', max_tokens: 'length', tool_use: 'tool-calls', refusal: 'content-filter', pause_turn: 'other' };

interface AnthropicEvent {
  type?: string;
  index?: number;
  message?: { usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number } };
  content_block?: { type?: string; id?: string; name?: string; text?: string };
  delta?: { type?: string; text?: string; thinking?: string; partial_json?: string; stop_reason?: string | null };
  usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
  error?: { message?: string };
}

export async function* streamAnthropic(c: Connection, req: ModelRequest, o: CallOptions = {}): AsyncGenerator<ModelEvent> {
  const res = await postJson(c, 'messages', anthropicBody(req), o);
  const blocks = new Map<number, { id: string; name: string; json: string }>();
  let input = 0;
  let output = 0;
  let cached = 0;
  let written = 0;
  let finish: FinishReason | undefined;
  let calls = 0;
  let whole = false;
  for await (const e of readSse(res.body!, o.signal)) {
    const j = jsonData<AnthropicEvent>(e);
    if (!j) continue;
    switch (j.type ?? e.event) {
      case 'message_start': {
        const u = j.message?.usage;
        input = u?.input_tokens ?? 0;
        output = u?.output_tokens ?? 0;
        cached = u?.cache_read_input_tokens ?? 0;
        written = u?.cache_creation_input_tokens ?? 0;
        break;
      }
      case 'content_block_start':
        if (j.content_block?.type === 'tool_use') blocks.set(j.index ?? 0, { id: j.content_block.id ?? '', name: j.content_block.name ?? '', json: '' });
        else if (j.content_block?.type === 'text' && j.content_block.text) yield { type: 'text', text: j.content_block.text };
        break;
      case 'content_block_delta':
        if (j.delta?.type === 'text_delta' && j.delta.text) yield { type: 'text', text: j.delta.text };
        else if (j.delta?.type === 'thinking_delta' && j.delta.thinking) yield { type: 'reasoning', text: j.delta.thinking };
        else if (j.delta?.type === 'input_json_delta') { const b = blocks.get(j.index ?? 0); if (b) b.json += j.delta.partial_json ?? ''; }
        break;
      case 'content_block_stop': {
        const b = blocks.get(j.index ?? 0);
        if (b) { calls++; blocks.delete(j.index ?? 0); yield { type: 'tool-call', id: b.id || `call_${calls}`, name: b.name, input: parseArgs(b.json) }; }
        break;
      }
      case 'message_delta':
        if (j.delta?.stop_reason) finish = STOP[j.delta.stop_reason] ?? 'other';
        if (j.usage?.output_tokens !== undefined) output = j.usage.output_tokens;
        if (j.usage?.input_tokens) input = j.usage.input_tokens;
        if (j.usage?.cache_read_input_tokens !== undefined) cached = j.usage.cache_read_input_tokens;
        if (j.usage?.cache_creation_input_tokens !== undefined) written = j.usage.cache_creation_input_tokens;
        break;
      case 'message_stop':
        whole = true;
        break;
      case 'error':
        throw new Error(j.error?.message ?? 'The model failed');
      default:
        break;
    }
  }
  yield { type: 'usage', usage: { inputTokens: input + cached + written, outputTokens: output, ...(cached ? { cachedTokens: cached } : {}), ...(written ? { cacheWriteTokens: written } : {}) } };
  if (!whole && !finish) throw cutOff();
  yield { type: 'finish', reason: finish ?? (calls ? 'tool-calls' : 'stop') };
}
