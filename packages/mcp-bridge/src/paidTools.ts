/**
 * The tools the user added in the Marketplace, each paid with their Usage Credits (`agent.tools.*`), for an agent that runs
 * on an AppuBot Cloud computer. The cloud finds, prices, asks and charges; these only pass the call on. Offered only
 * where the cloud answers that the user has some. The words are the ones a bot the cloud itself runs is given too.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Methods, type MethodParams, type MethodResult } from '@appubot/protocol';

export const paidTools = {
  find_tools: {
    description: 'Find a tool among those the user added from the Marketplace, by what it does ("work email", "instagram posts", "video"). Each line says what one is called, what it takes and what it costs in the user\'s Usage Credits.',
    input: Methods['agent.tools.find'].params.unwrap(),
  },
  price_tool: {
    description: 'What one of those tools takes, who does it, and what a call would cost for your input. It runs nothing and costs nothing. Read it before the first run of a tool, and always before pictures or video, where you pick the provider: each is a model of its own.',
    input: Methods['agent.tools.price'].params,
  },
  run_tool: {
    description: 'Run one of those tools: `input` for one call, or `items` for the same tool on many inputs at once. The user pays what it costs from their Usage Credits, so run only what the task needs, and never the same input twice. A call that costs little runs at once; for a dear one, and for a list, the user is shown the price and allows it first. `max_credits` is the most it may cost. Without a `provider` the cheapest that can do it is tried first. Files go in as public https links. Pictures, video and sound it makes come into the chat by themselves. Prefer your own free tools where they do as well (web search, reading a page). Say what it cost when it was more than a credit.',
    input: Methods['agent.tools.run'].params,
  },
};

export interface PaidToolCalls {
  find(p: MethodParams<'agent.tools.find'>): Promise<MethodResult<'agent.tools.find'>>;
  price(p: MethodParams<'agent.tools.price'>): Promise<MethodResult<'agent.tools.price'>>;
  run(p: MethodParams<'agent.tools.run'>): Promise<MethodResult<'agent.tools.run'>>;
}
const answer = async (call: Promise<{ text: string; isError?: boolean }>) => {
  try {
    const r = await call;
    return { content: [{ type: 'text' as const, text: r.text }], ...(r.isError ? { isError: true } : {}) };
  } catch (e) { return { content: [{ type: 'text' as const, text: `Error: ${e instanceof Error ? e.message : String(e)}` }], isError: true }; }
};

export function addPaidTools(server: McpServer, calls: PaidToolCalls): void {
  const T = paidTools;
  server.registerTool('find_tools', { description: `${T.find_tools.description} Look here when a task needs something you can't do or reach yourself.`, inputSchema: T.find_tools.input.shape, _meta: { 'anthropic/alwaysLoad': true } }, (a) => answer(calls.find(a)));
  server.registerTool('price_tool', { description: T.price_tool.description, inputSchema: T.price_tool.input.shape }, (a) => answer(calls.price(a)));
  server.registerTool('run_tool', { description: T.run_tool.description, inputSchema: T.run_tool.input.shape }, (a) => answer(calls.run(a)));
}
