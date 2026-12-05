import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ThreadSchema, type Part } from '@appubot/protocol';
import { OFFLOAD_MIN_CHARS, Store } from './store';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'appubot-store-images-')); mkdirSync(join(dir, 'threads'), { recursive: true }); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const now = Date.now();
const thread = ThreadSchema.parse({ id: 'thr_a', botId: 'bot_a', title: 'Chat', providerId: 'claude-code', cwd: '/tmp/a', createdAt: now, updatedAt: now });
const big = 'A'.repeat(OFFLOAD_MIN_CHARS + 10);
const small = 'B'.repeat(100);
const tool = (data: string): Part => ({
  type: 'tool_call', toolCallId: 't1', title: 'read', kind: 'read', status: 'completed', locations: [],
  content: [{ type: 'text', text: 'Read the screenshot' }, { type: 'image', mimeType: 'image/png', data }],
});

describe("a tool's pictures in a chat", () => {
  it('go to files when an older chat is read, and its file keeps only their links', () => {
    writeFileSync(join(dir, 'threads.json'), JSON.stringify([thread]));
    writeFileSync(join(dir, 'threads', 'thr_a.json'), JSON.stringify({ thread, messages: [
      { id: 'm1', threadId: 'thr_a', role: 'agent', parts: [tool(big), tool(small)], status: 'complete', createdAt: now, updatedAt: now },
    ] }));
    const store = new Store(dir);
    const kept: string[] = [];
    store.threads.setImageOffloader((data) => { kept.push(data); return `/files/file_t${kept.length}`; });
    const [first, second] = store.threads.getMessages('thr_a')[0]!.parts as Extract<Part, { type: 'tool_call' }>[];
    expect(first!.content[1]).toEqual({ type: 'image', mimeType: 'image/png', data: '', uri: '/files/file_t1' });
    // a small one stays where it is
    expect(second!.content[1]).toEqual({ type: 'image', mimeType: 'image/png', data: small });
    expect(kept).toEqual([big]);
    store.threads.flush();
    const written = readFileSync(join(dir, 'threads', 'thr_a.json'), 'utf8');
    expect(written).not.toContain(big);
    expect(written).toContain('/files/file_t1');
  });

  it('stay in the chat when no file can be written', () => {
    const store = new Store(dir);
    store.threads.setImageOffloader(() => null);
    const part = tool(big);
    expect(store.threads.offloadToolImages('thr_a', part)).toBe(false);
    expect((part as Extract<Part, { type: 'tool_call' }>).content[1]).toMatchObject({ data: big });
  });
});
