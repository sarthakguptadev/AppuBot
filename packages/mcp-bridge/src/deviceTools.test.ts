import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Methods, type MethodParams } from '@appubot/protocol';
import { addDeviceTools } from './deviceTools';

describe('the person’s devices in the bridge', () => {
  it('lists them, does one thing on one, and gives its words, picture and refusal back', async () => {
    const server = new McpServer({ name: 'appubot', version: '0' });
    const asked: MethodParams<'agent.devices.use'>[] = [];
    addDeviceTools(server, '“Studio”, on', {
      list: async () => ({ text: '“Studio”, asleep' }),
      use: async (p) => {
        asked.push(Methods['agent.devices.use'].params.parse(p));
        if (p.tool === 'computer_window') return { text: 'A window', image: { mimeType: 'image/png', data: 'AA==' } };
        if (p.tool === 'run_command') return { text: 'The user didn’t allow this.', isError: true };
        throw new Error('offline');
      },
    });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const client = new Client({ name: 't', version: '0' });
    await client.connect(b);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(['list_devices', 'use_device']);
    expect(tools[1]!.description).toContain('“Studio”, on');
    expect(await client.callTool({ name: 'list_devices', arguments: {} })).toMatchObject({ content: [{ type: 'text', text: '“Studio”, asleep' }] });
    expect(await client.callTool({ name: 'use_device', arguments: { device: 'Studio', tool: 'computer_window', input: { pid: 1 } } })).toMatchObject({ content: [{ type: 'text', text: 'A window' }, { type: 'image', data: 'AA==', mimeType: 'image/png' }] });
    expect(await client.callTool({ name: 'use_device', arguments: { device: 'Studio', tool: 'run_command', input: { command: 'ls' } } })).toMatchObject({ isError: true });
    expect(await client.callTool({ name: 'use_device', arguments: { tool: 'get_file' } })).toMatchObject({ content: [{ type: 'text', text: 'Error: offline' }], isError: true });
    expect(asked).toEqual([{ device: 'Studio', tool: 'computer_window', input: { pid: 1 } }, { device: 'Studio', tool: 'run_command', input: { command: 'ls' } }, { tool: 'get_file', input: {} }]);
  });
});
