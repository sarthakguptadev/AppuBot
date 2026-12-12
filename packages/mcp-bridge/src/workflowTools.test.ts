import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { addWorkflowTools } from './workflowTools';

async function connect(answer: (method: string, params: Record<string, unknown>) => unknown) {
  const server = new McpServer({ name: 'appubot', version: '0' });
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const names = addWorkflowTools(server, async (method, params) => { calls.push({ method, params }); return answer(method, params); });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: 't', version: '0' });
  await client.connect(b);
  return { client, calls, names };
}
const textOf = (r: unknown) => ((r as { content: { text: string }[] }).content[0]!.text);

describe('the Workflows tools in the bridge', () => {
  it('offers list, read, make, change, run and runs, and says what waits for the user\'s Allow', async () => {
    const { client, names } = await connect(() => ({ text: '' }));
    expect(names).toEqual(['list_workflows', 'get_workflow', 'create_workflow', 'update_workflow', 'edit_workflow', 'run_workflow', 'list_workflow_runs']);
    const { tools } = await client.listTools();
    const by = (n: string) => tools.find((t) => t.name === n)!;
    for (const n of ['create_workflow', 'update_workflow', 'run_workflow']) expect(by(n).description).toMatch(/Allow/);
    expect(by('run_workflow').description).toMatch(/dry_run/);
    // every kind of step is described, with the placeholders
    for (const kind of ['trigger', 'prompt', 'agent', 'approval', 'output', 'wait']) expect(by('create_workflow').description).toContain(`kind: "${kind}"`);
    expect(by('create_workflow').description).toContain('{{previous}}');
  });

  it('passes calls to the computer in its own words and hands back its answer', async () => {
    const { client, calls } = await connect((method) => ({ id: 'wfl_1', runId: 'wfr_1', text: `answered ${method}` }));
    const nodes = [{ id: 't', kind: 'trigger', trigger: { type: 'schedule', cron: '0 9 * * *' } }, { id: 'a', kind: 'agent', task: 'Gather the news.' }, { kind: 'wait', minutes: 5 }];
    const made = await client.callTool({ name: 'create_workflow', arguments: { name: 'News', nodes, edges: [{ from: 't', to: 'a' }] } });
    expect(textOf(made)).toBe('answered agent.workflows.create');
    expect(calls[0]!.method).toBe('agent.workflows.create');
    expect(calls[0]!.params).toMatchObject({ name: 'News', nodes: [{ id: 't', kind: 'trigger', trigger: { type: 'schedule', cron: '0 9 * * *' } }, { id: 'a', kind: 'agent', task: 'Gather the news.' }, { kind: 'wait', minutes: 5 }], edges: [{ from: 't', to: 'a' }] });
    await client.callTool({ name: 'update_workflow', arguments: { workflow_id: 'wfl_1', enabled: false } });
    expect(calls[1]).toEqual({ method: 'agent.workflows.update', params: { id: 'wfl_1', patch: { enabled: false } } });
    await client.callTool({ name: 'run_workflow', arguments: { workflow_id: 'wfl_1', input: 'today', dry_run: true } });
    expect(calls[2]).toEqual({ method: 'agent.workflows.run', params: { id: 'wfl_1', input: 'today', dryRun: true } });
    await client.callTool({ name: 'list_workflow_runs', arguments: { workflow_id: 'wfl_1', limit: 2 } });
    expect(calls[3]).toEqual({ method: 'agent.workflows.runs', params: { id: 'wfl_1', limit: 2 } });
  });

  it('turns a refusal into an error the bot reads', async () => {
    const { client } = await connect(() => { throw new Error("The user didn't allow it, so the workflow News did not run. Don't do it another way."); });
    const r = await client.callTool({ name: 'run_workflow', arguments: { workflow_id: 'wfl_1' } });
    expect((r as { isError?: boolean }).isError).toBe(true);
    expect(textOf(r)).toMatch(/didn't allow it/);
  });
});
