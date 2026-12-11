/**
 * The Library's folder tools (`agent.library.*`): the bot reads its own folders in the user's Library and the files in
 * them, and keeps them in order by folder path and file key. Only its own folders and files; no file moves on disk.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { LIBRARY_FOLDER_NAME_MAX, LIBRARY_MOVE_MAX, type MethodName } from '@appubot/protocol';

const PATH = 'A folder path from your top level, names joined by "/" ("Trips/Goa")';

export const LIBRARY_TOOLS = {
  library_folders: {
    description: 'Your folders in the user\'s Library (the Library page, every file shared in your chats), each by path with the key and name of each file in it, then your files in no folder. Give folder to see one folder only. Keys are what library_organize takes.',
    input: z.object({ folder: z.string().max(500).optional().describe(PATH) }),
  },
  library_organize: {
    description: 'Change your Library folders. create: makes folder (and any level above it that is missing) and puts files in it. rename: gives folder the new name. move: puts folder (with what is in it) inside to, or at your top level without to. delete: removes folder and the folders in it; the files in them stay in the Library, in no folder. place: puts files in to (made if missing), or without to takes them out of folders. Files are keys from library_folders, your own only. Nothing moves on disk. Rename or delete only folders the user asked you to.',
    input: z.object({
      action: z.enum(['create', 'rename', 'move', 'delete', 'place']),
      folder: z.string().max(500).optional().describe(`${PATH}: the folder to create, rename, move or delete`),
      name: z.string().min(1).max(LIBRARY_FOLDER_NAME_MAX).optional().describe('rename: the new name'),
      to: z.string().max(500).optional().describe(`${PATH}: where move and place put things`),
      files: z.array(z.string().min(1).max(100)).min(1).max(LIBRARY_MOVE_MAX).optional().describe('File keys from library_folders'),
    }),
  },
} as const;

type Call = (method: MethodName, params: Record<string, unknown>) => Promise<unknown>;
type Result = { content: { type: 'text'; text: string }[]; isError?: boolean };
const text = (t: string): Result => ({ content: [{ type: 'text', text: t }] });
const fail = (e: unknown): Result => ({ content: [{ type: 'text', text: `Error: ${e instanceof Error ? e.message : String(e)}` }], isError: true });

/** Registers the Library's folder tools on the bridge's server. Returns the tool names. */
export function addLibraryTools(server: McpServer, call: Call): string[] {
  const names: string[] = [];
  const add = <K extends keyof typeof LIBRARY_TOOLS>(name: K, run: (a: z.infer<(typeof LIBRARY_TOOLS)[K]['input']>) => Promise<unknown>) => {
    const t = LIBRARY_TOOLS[name];
    server.registerTool(name, { description: t.description, inputSchema: t.input.shape }, (async (a: z.infer<(typeof LIBRARY_TOOLS)[K]['input']>) => {
      try { return text(((await run(a)) as { text: string }).text); } catch (e) { return fail(e); }
    }) as never);
    names.push(name);
  };
  add('library_folders', (a) => call('agent.library.folders', a.folder ? { folder: a.folder } : {}));
  add('library_organize', (a) => call('agent.library.organize', Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined))));
  return names;
}
