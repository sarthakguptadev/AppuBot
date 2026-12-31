import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { addPaidTools } from './paidTools';

describe('the Marketplace’s tools in the bridge', () => {
  it('finds, prices and runs one, and gives the cloud’s words and refusals back', async () => {
    const server = new McpServer({ name: 'appubot', version: '0' });
    const asked: unknown[] = [];
    addPaidTools(server, {
      find: async (p) => { asked.push(p); return { text: '- email.find: Find a work email' }; },
      price: async (p) => { asked.push(p); return { text: '0.0495 credits' }; },
      run: async (p) => { asked.push(p); if (p.items) return { text: 'The user didn’t allow it.', isError: true }; throw new Error('not yet'); },
    });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const client = new Client({ name: 't', version: '0' });
    await client.connect(b);
    expect((await client.listTools()).tools.map((t) => t.name)).toEqual(['find_tools', 'price_tool', 'run_tool']);
    expect(await client.callTool({ name: 'find_tools', arguments: { query: 'email' } })).toMatchObject({ content: [{ type: 'text', text: '- email.find: Find a work email' }] });
    expect(await client.callTool({ name: 'price_tool', arguments: { tool: 'email.find' } })).toMatchObject({ content: [{ type: 'text', text: '0.0495 credits' }] });
    expect(await client.callTool({ name: 'run_tool', arguments: { tool: 'email.find', items: [{ domain: 'x.test' }] } })).toMatchObject({ isError: true });
    expect(await client.callTool({ name: 'run_tool', arguments: { tool: 'email.find', input: { domain: 'x.test' }, max_credits: 2 } })).toMatchObject({ content: [{ type: 'text', text: 'Error: not yet' }], isError: true });
    expect(asked).toEqual([{ query: 'email' }, { tool: 'email.find' }, { tool: 'email.find', items: [{ domain: 'x.test' }] }, { tool: 'email.find', input: { domain: 'x.test' }, max_credits: 2 }]);
  });
});
