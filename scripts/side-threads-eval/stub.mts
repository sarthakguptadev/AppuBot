/**
 * Stands in for AppuBot's MCP bridge (server "appubot") in the side-threads eval: the bridge's own user and side-thread
 * tools, with their real descriptions, answering the way AppuBot does and writing every call to EVAL_LOG (JSON lines).
 */
import { appendFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { userTools } from '../../packages/mcp-bridge/src/tools';
import { addThreadTools } from '../../packages/mcp-bridge/src/threadTools';

const req = createRequire(new URL('../../packages/mcp-bridge/package.json', import.meta.url));
const { McpServer } = await import(req.resolve('@modelcontextprotocol/sdk/server/mcp.js'));
const { StdioServerTransport } = await import(req.resolve('@modelcontextprotocol/sdk/server/stdio.js'));
const note = (tool: string, args: unknown) => appendFileSync(process.env.EVAL_LOG!, `${JSON.stringify({ at: Date.now(), tool, args })}\n`);

const server = new McpServer({ name: 'appubot', version: '0.0.0' });
for (const [name, t] of Object.entries(userTools as Record<string, { description: string; input: { shape: object } }>)) {
  server.registerTool(name, { description: t.description, inputSchema: t.input.shape, _meta: { 'anthropic/alwaysLoad': true } }, async (a: unknown) => {
    note(name, a);
    return { content: [{ type: 'text', text: name === 'send_message' ? 'Sent.' : /^ask_/.test(name) ? 'No answer: the person is away. Carry on with what you have, and say what you assumed.' : 'Done.' }] };
  });
}
let started = 0;
addThreadTools(server, async (method, params: Record<string, unknown>) => {
  note(method, params);
  switch (method) {
    case 'agent.threads.start':
      started++;
      return { threadId: `thr_${started}`, state: started > 3 ? 'queued' : 'working', agent: params.agent ?? 'own', model: params.model, depth: 1, slotsLeft: Math.max(0, 3 - started), threadsLeft: 20 - started };
    case 'agent.threads.list': return [];
    case 'agent.threads.wait': return { waiting: Math.max(started, 1) };
    case 'agent.threads.agents': return [{ agent: 'claude-code', name: 'Claude Code', models: [{ id: 'claude-sonnet-5-5', efforts: ['low', 'medium', 'high'], default: true }], signed_in: true, cost_hint: 'plan' }, { agent: 'opencode', name: 'OpenCode', models: [{ id: 'opencode/big-pickle', efforts: [], default: true }], signed_in: true, cost_hint: 'free' }];
    default: return { ok: true };
  }
}, { side: process.env.EVAL_SIDE === '1' });
await server.connect(new StdioServerTransport());
