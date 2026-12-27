import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { DashboardCardKind } from '@appubot/protocol';
import { addDashboardTools } from './dashboardTools';

async function connect(answer: (method: string, params: Record<string, unknown>) => unknown) {
  const server = new McpServer({ name: 'appubot', version: '0' });
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const names = addDashboardTools(server, async (method, params) => { calls.push({ method, params }); return answer(method, params); });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: 't', version: '0' });
  await client.connect(b);
  return { client, calls, names };
}
const textOf = (r: unknown) => ((r as { content: { text: string }[] }).content[0]!.text);

describe('the Dashboard tools in the bridge', () => {
  it('offers list, set, a whole board and remove, and says a refresh waits for the user\'s Allow', async () => {
    const { client, names } = await connect(() => ({}));
    expect(names).toEqual(['dashboard_list_cards', 'dashboard_set_card', 'dashboard_set_board', 'dashboard_remove_card']);
    const { tools } = await client.listTools();
    const set = tools.find((t) => t.name === 'dashboard_set_card')!;
    expect(set.description).toMatch(/Allow/);
    // every kind is named, with its data's shape, and the richer ones with an example
    for (const kind of DashboardCardKind.options) expect(set.description).toContain(`${kind}: {`);
    for (const kind of ['code', 'mermaid', 'kpis', 'gauge', 'heatmap', 'timeline', 'kanban', 'media', 'app']) expect(set.description).toMatch(new RegExp(`${kind}: \\{[^;]*e\\.g\\. \\{`));
    expect(Object.keys((set.inputSchema as { properties: object }).properties)).toEqual(['id', 'title', 'kind', 'data', 'chart', 'width', 'height', 'before', 'request', 'refresh', 'network']);
  });

  it('passes a card to the computer in its own words and hands back its answer', async () => {
    const { client, calls } = await connect((method) => (method === 'agent.dashboard.set' ? { id: 'stars', text: 'Card "Stars" (id stars) is on the Dashboard.' } : { text: 'ok' }));
    const r = await client.callTool({ name: 'dashboard_set_card', arguments: { id: 'stars', title: 'Stars', kind: 'number', data: { value: 5 }, width: 3, refresh: { url: 'https://api.example.com/s', every_minutes: 5, pick: 'count' } } });
    expect(textOf(r)).toContain('is on the Dashboard');
    expect(calls[0]).toEqual({ method: 'agent.dashboard.set', params: { id: 'stars', title: 'Stars', kind: 'number', data: { value: 5 }, w: 3, refresh: { url: 'https://api.example.com/s', everyMinutes: 5, pick: 'count' } } });
    await client.callTool({ name: 'dashboard_set_card', arguments: { id: 'stars', title: 'Stars', kind: 'number', data: { value: 5 }, refresh: null } });
    expect(calls[1]!.params.refresh).toBeNull();
    await client.callTool({ name: 'dashboard_set_card', arguments: { title: 'Note', kind: 'note', data: { text: 'hi' } } });
    expect(calls[2]!.params).toEqual({ title: 'Note', kind: 'note', data: { text: 'hi' } });
    await client.callTool({ name: 'dashboard_remove_card', arguments: { id: 'stars' } });
    expect(calls[3]).toEqual({ method: 'agent.dashboard.remove', params: { id: 'stars' } });
    await client.callTool({ name: 'dashboard_list_cards', arguments: {} });
    expect(calls[4]).toEqual({ method: 'agent.dashboard.list', params: {} });
    await client.callTool({ name: 'dashboard_list_cards', arguments: { id: 'stars' } });
    expect(calls[5]).toEqual({ method: 'agent.dashboard.list', params: { id: 'stars' } });
    // the user's own words go along for the line under the title
    await client.callTool({ name: 'dashboard_set_card', arguments: { title: 'Top', kind: 'note', data: { text: 'hi' }, request: 'what ships this week' } });
    expect(calls[6]!.params).toMatchObject({ request: 'what ships this week' });
    await client.callTool({ name: 'dashboard_set_card', arguments: { title: 'Next', kind: 'note', data: { text: 'hi' }, before: 'stars' } });
    expect(calls[7]!.params).toMatchObject({ before: 'stars' });
  });

  it('takes a chart as text lines and tells the bot what the board is for', async () => {
    const { client, calls } = await connect(() => ({ id: 'rev', text: 'ok' }));
    const { tools } = await client.listTools();
    const set = tools.find((t) => t.name === 'dashboard_set_card')!;
    expect(set.description).toMatch(/4 columns wide on its own page/);
    expect(set.description).toMatch(/not for a one-off answer/);
    expect(set.description).toMatch(/scheduled routine fits better/);
    expect(set.description).toMatch(/only when the user asks/);
    expect(tools.find((t) => t.name === 'dashboard_list_cards')!.description).toMatch(/when it last changed/);
    await client.callTool({ name: 'dashboard_set_card', arguments: { id: 'rev', title: 'Revenue', kind: 'chart', chart: 'type: bar\nmonth,Revenue\nJan,1' } });
    expect(calls[0]!.params).toEqual({ id: 'rev', title: 'Revenue', kind: 'chart', chart: 'type: bar\nmonth,Revenue\nJan,1' });
    await client.callTool({ name: 'dashboard_set_card', arguments: { id: 'rev', title: 'Revenue this year', kind: 'chart' } });
    expect(calls[1]!.params).toEqual({ id: 'rev', title: 'Revenue this year', kind: 'chart' });
  });

  it('answers an error as an error', async () => {
    const { client } = await connect(() => { throw new Error('data doesn\'t fit a chart card'); });
    const r = await client.callTool({ name: 'dashboard_set_card', arguments: { title: 'x', kind: 'chart', data: {} } });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toBe('Error: data doesn\'t fit a chart card');
  });
});
