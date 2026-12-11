import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { addLibraryTools } from './libraryTools';

async function connect(answer: (method: string, params: Record<string, unknown>) => unknown) {
  const server = new McpServer({ name: 'appubot', version: '0' });
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const names = addLibraryTools(server, async (method, params) => { calls.push({ method, params }); return answer(method, params); });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: 't', version: '0' });
  await client.connect(b);
  return { client, calls, names };
}
const textOf = (r: unknown) => ((r as { content: { text: string }[] }).content[0]!.text);

describe('the Library folder tools in the bridge', () => {
  it('lists and organizes, passing only what was given', async () => {
    const { client, calls, names } = await connect((method) => ({ text: `answered ${method}` }));
    expect(names).toEqual(['library_folders', 'library_organize']);
    expect(textOf(await client.callTool({ name: 'library_folders', arguments: {} }))).toBe('answered agent.library.folders');
    await client.callTool({ name: 'library_folders', arguments: { folder: 'Trips' } });
    await client.callTool({ name: 'library_organize', arguments: { action: 'place', to: 'Trips/Goa', files: ['m1:0'] } });
    expect(calls).toEqual([
      { method: 'agent.library.folders', params: {} },
      { method: 'agent.library.folders', params: { folder: 'Trips' } },
      { method: 'agent.library.organize', params: { action: 'place', to: 'Trips/Goa', files: ['m1:0'] } },
    ]);
  });

  it('hands an error back as one', async () => {
    const { client } = await connect(() => { throw new Error('No folder "X".'); });
    const r = await client.callTool({ name: 'library_organize', arguments: { action: 'delete', folder: 'X' } });
    expect((r as { isError?: boolean }).isError).toBe(true);
    expect(textOf(r)).toBe('Error: No folder "X".');
  });
});
