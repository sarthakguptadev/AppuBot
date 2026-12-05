import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { addThreadTools } from './threadTools';

async function connect(side: boolean, answer: (method: string, params: Record<string, unknown>) => unknown) {
  const server = new McpServer({ name: 'appubot', version: '0' });
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const names = addThreadTools(server, async (method, params) => { calls.push({ method, params }); return answer(method, params); }, { side });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: 't', version: '0' });
  await client.connect(b);
  return { client, calls, names };
}
const textOf = (r: unknown) => ((r as { content: { text: string }[] }).content[0]!.text);

describe('side-thread tools in the bridge', () => {
  it('offers the tools every chat has, always loaded, and the report tools only in a side thread', async () => {
    const chat = await connect(false, () => ({}));
    const { tools } = await chat.client.listTools();
    expect(tools.map((t) => t.name)).toEqual(['start_thread', 'list_threads', 'read_thread', 'message_thread', 'update_thread', 'stop_thread', 'wait_threads', 'list_agents']);
    for (const t of tools) expect(t._meta).toMatchObject({ 'anthropic/alwaysLoad': true });
    const side = await connect(true, () => ({}));
    expect((await side.client.listTools()).tools.map((t) => t.name)).toEqual([...chat.names, 'report_to_parent', 'ask_parent']);
  });

  it('calls agent.threads.* with the gateway\'s names and answers in the tools\' own', async () => {
    const { client, calls } = await connect(true, (method) => {
      if (method === 'agent.threads.start') return { threadId: 'thr_1', state: 'queued', agent: 'codex', model: 'gpt-6.2', depth: 1, slotsLeft: 0, threadsLeft: 19 };
      if (method === 'agent.threads.wait') return { waiting: 2 };
      if (method === 'agent.threads.list') return [{ threadId: 'thr_1', parentId: 'thr_0', depth: 1, title: 'Vendors', state: 'working', agent: 'codex', turns: 2, tookSeconds: 40, lastLine: 'On it', live: 0, total: 0 }];
      return { ok: true };
    });
    const start = await client.callTool({ name: 'start_thread', arguments: { title: 'Vendors', brief: 'List them', agent: 'codex', model: 'gpt-6.2', max_turns: 5, tools: { computer: false }, key: 'k1' } });
    expect(JSON.parse(textOf(start))).toEqual({ thread_id: 'thr_1', state: 'queued', agent: 'codex', model: 'gpt-6.2', depth: 1, slots_left: 0, threads_left: 19 });
    expect(calls[0]).toEqual({ method: 'agent.threads.start', params: { title: 'Vendors', brief: 'List them', agent: 'codex', model: 'gpt-6.2', maxTurns: 5, tools: { computer: false }, key: 'k1' } });
    const list = await client.callTool({ name: 'list_threads', arguments: { scope: 'tree' } });
    expect(JSON.parse(textOf(list))[0]).toMatchObject({ thread_id: 'thr_1', parent_id: 'thr_0', took_s: 40, last_line: 'On it', state: 'working' });
    expect(calls[1]).toEqual({ method: 'agent.threads.list', params: { scope: 'tree' } });
    expect(textOf(await client.callTool({ name: 'wait_threads', arguments: { until: 'all' } }))).toContain('End your turn now');
    expect(calls[2]).toEqual({ method: 'agent.threads.wait', params: { until: 'all' } });
    await client.callTool({ name: 'message_thread', arguments: { thread_id: 'thr_1', text: 'October' } });
    expect(calls[3]).toEqual({ method: 'agent.threads.message', params: { threadId: 'thr_1', text: 'October', reopen: false } });
    await client.callTool({ name: 'report_to_parent', arguments: { status: 'done', summary: 'All listed', files: ['/tmp/v.csv'] } });
    expect(calls[4]).toEqual({ method: 'agent.threads.report', params: { status: 'done', summary: 'All listed', files: ['/tmp/v.csv'] } });
    await client.callTool({ name: 'ask_parent', arguments: { question: 'Which month?' } });
    expect(calls[5]).toEqual({ method: 'agent.threads.ask', params: { question: 'Which month?' } });
  });

  it('answers an error with its code', async () => {
    const { client } = await connect(false, () => { throw Object.assign(new Error('No side threads from here'), { code: 'depth_limit' }); });
    const r = await client.callTool({ name: 'start_thread', arguments: { title: 'x', brief: 'y' } });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toBe('Error (depth_limit): No side threads from here');
  });
});
