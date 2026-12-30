/**
 * A model connection: an API (one of three shapes), where it is, and how it signs its requests. Everything in this
 * package runs on fetch and web streams alone (a Cloudflare Worker, a browser, Node), with no file or process access.
 */

/** The three request shapes every connection speaks one of: OpenAI Chat Completions, OpenAI Responses, Anthropic Messages. */
export type ApiStyle = 'chat' | 'responses' | 'anthropic';
export const API_STYLES: readonly ApiStyle[] = ['chat', 'responses', 'anthropic'];

/** How the key goes on a request: `Authorization: Bearer`, Anthropic's `x-api-key`, or both (servers that take either). */
export type AuthStyle = 'bearer' | 'x-api-key' | 'both';

export interface Connection {
  api: ApiStyle;
  /** the API's base, version path included (`https://api.openai.com/v1`, `https://api.z.ai/api/anthropic/v1`) */
  baseUrl: string;
  apiKey?: string;
  /** defaults to `x-api-key` for Anthropic's own API, `both` for other Messages servers, else `bearer` */
  auth?: AuthStyle;
  /** sent on every request (a session id a server asks for, a user agent where the runtime allows one) */
  headers?: Record<string, string>;
  /** Chat Completions servers whose thinking models want their reasoning back with the calls it led to (`reasoning_content`) */
  replayReasoning?: boolean;
}

export interface TextPart { type: 'text'; text: string }
/** an image as base64 (no `data:` prefix) */
export interface ImagePart { type: 'image'; mediaType: string; data: string }
export interface ToolCallPart { type: 'tool-call'; id: string; name: string; input: unknown }
/** what the model thought before the calls of the same message (only sent where the connection says `replayReasoning`) */
export interface ReasoningPart { type: 'reasoning'; text: string }

export type Message =
  | { role: 'user'; content: string | (TextPart | ImagePart)[] }
  | { role: 'assistant'; content: string | (TextPart | ToolCallPart | ReasoningPart)[] }
  /** `opens`: late tools the model may call from here on (`ToolDefinition.late`); Anthropic's API is given them in place of `content` */
  | { role: 'tool'; toolCallId: string; content: string | (TextPart | ImagePart)[]; opens?: string[] };

export interface ToolDefinition {
  name: string;
  description?: string;
  /** JSON Schema of the arguments */
  parameters: Record<string, unknown>;
  /**
   * kept out of the prompt until a tool's answer opens it, so it costs nothing before and what was cached stays cached.
   * For Anthropic's own API (Claude 4.5 and later); the other shapes send it like any tool
   */
  late?: boolean;
}

export interface ModelRequest {
  model: string;
  system?: string;
  messages: Message[];
  tools?: ToolDefinition[];
  maxTokens?: number;
  temperature?: number;
  /**
   * the conversation goes on after this call: Anthropic Messages servers are asked to cache the prompt up to here, so
   * the next call reads it back at a fraction of its price (the other shapes cache by themselves)
   */
  cache?: boolean;
  /** fields added to the request body as they are (an effort, a provider's own option) */
  extra?: Record<string, unknown>;
}

/** `inputTokens` counts every input token; `cachedTokens` (read from a cache) and `cacheWriteTokens` (written to one) are parts of it */
export interface Usage { inputTokens: number; outputTokens: number; cachedTokens?: number; cacheWriteTokens?: number }

export type FinishReason = 'stop' | 'length' | 'tool-calls' | 'content-filter' | 'other';

/** What a streamed answer is made of, in order. Tool calls come whole, once their arguments are complete. */
export type ModelEvent =
  | { type: 'text'; text: string }
  | { type: 'reasoning'; text: string }
  | { type: 'tool-call'; id: string; name: string; input: unknown }
  | { type: 'usage'; usage: Usage }
  | { type: 'finish'; reason: FinishReason };

export interface CallOptions {
  fetch?: typeof fetch;
  signal?: AbortSignal;
}

/** A refused or failed call: the HTTP status (0: never answered) and the server's own message. */
export class ModelApiError extends Error {
  constructor(readonly status: number, message: string, readonly body?: string) {
    super(message);
    this.name = 'ModelApiError';
  }
  /** the key is wrong or lacks access */
  get unauthorized(): boolean { return this.status === 401 || this.status === 403; }
  /** worth trying again later */
  get retryable(): boolean { return this.status === 0 || this.status === 408 || this.status === 409 || this.status === 429 || this.status >= 500; }
}
