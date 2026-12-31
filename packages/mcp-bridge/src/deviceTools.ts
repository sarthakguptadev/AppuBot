/**
 * The person's own devices (Settings › Devices) for an agent that runs on an AppuBot Cloud computer: which there are
 * (`agent.devices.list`) and one thing done on one of them (`agent.devices.use`). Whose they are and whether the person
 * is asked first is decided there, as for a bot the cloud itself runs. Offered only where the gateway answers the list.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { MethodParams, MethodResult } from '@appubot/protocol';

export const deviceTools = {
  list_devices: {
    description: 'See which of the user\'s own devices you can work on now (computers in the cloud that keep their files, and their laptops), with their kind and state. Devices are added in Settings › Devices.',
    input: z.object({}),
  },
  use_device: {
    description: `Do one thing on one of the user's own devices, not on the computer you are running on. Use it when the user names a device, or when the work or its files are already on one. Name the \`tool\` and give its \`input\`:
- run_command { command, timeout_sec? }: a shell command. It may take 2 minutes unless you ask for up to 480 seconds
- list_files { path? }, read_file { path, offset?, limit? }, write_file { path, content }, edit_file { path, old_string, new_string, replace_all? }
- send_file { path, caption? }: puts a file of that device into the chat, where the user sees it, and answers with its id
- get_file { id }: puts a file of this chat on that device, by its id, and answers with its path there. With \`device\` left out it goes to your own computer
- browser_open, browser_snapshot, browser_click and your other browser_* tools: the same input as your own, in that device's browser
- computer_window, computer_batch and your other computer_* tools: the same input as your own, on that device's screen
Files are not shared between computers: move one through the chat with send_file, then get_file. Refs, window ids and paths belong to the device they came from. A device that is asleep wakes by itself. The user may be asked first. If a device can't be used, say so instead of doing the work somewhere else.`,
    input: z.object({
      device: z.string().min(1).max(200).optional().describe('The device, by its name or id from list_devices. Only get_file may leave it out'),
      tool: z.string().min(1).max(60).describe('What to do there, e.g. "run_command"'),
      input: z.record(z.string(), z.unknown()).default({}).describe('That tool\'s input'),
    }),
  },
};

type Answer = MethodResult<'agent.devices.use'>;
export interface DeviceCalls {
  list(): Promise<MethodResult<'agent.devices.list'>>;
  use(p: MethodParams<'agent.devices.use'>): Promise<Answer>;
}
const failed = (e: unknown) => ({ content: [{ type: 'text' as const, text: `Error: ${e instanceof Error ? e.message : String(e)}` }], isError: true });

/** `known`: the devices as the agent starts, told with the tool itself */
export function addDeviceTools(server: McpServer, known: string, calls: DeviceCalls): void {
  const D = deviceTools;
  const meta = { 'anthropic/alwaysLoad': true };
  server.registerTool('list_devices', { description: D.list_devices.description, inputSchema: D.list_devices.input.shape }, async () => {
    try { return { content: [{ type: 'text' as const, text: (await calls.list()).text }] }; } catch (e) { return failed(e); }
  });
  server.registerTool('use_device', { description: `${D.use_device.description}\n\nWhen this chat's agent started: ${known}`, inputSchema: D.use_device.input.shape, _meta: meta }, async (a) => {
    try {
      const r = await calls.use(a);
      return { content: [{ type: 'text' as const, text: r.text }, ...(r.image ? [{ type: 'image' as const, data: r.image.data, mimeType: r.image.mimeType }] : [])], ...(r.isError ? { isError: true } : {}) };
    } catch (e) { return failed(e); }
  });
}
