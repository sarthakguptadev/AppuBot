/**
 * The floor as Claude Code's pre-tool hook (`bridge.mjs --floor-hook`): Claude Code runs it before every shell
 * command at any permission mode, Auto and Bypass included, where no approval reaches AppuBot. It reads the hook's
 * JSON on stdin and refuses (exit 2, the reason on stderr, which Claude reads) a command no level allows (protocol
 * `neverAllowed`); anything else goes on to the mode's own rules.
 */
import { homedir } from 'node:os';
import { FLOOR_TEXT, commandOfInput, neverAllowed } from '@appubot/protocol';

/** The refusal Claude reads, or undefined to let the command through. */
export function floorVerdict(input: string, home = homedir()): string | undefined {
  let hook: { tool_input?: unknown };
  try { hook = JSON.parse(input) as { tool_input?: unknown }; } catch { return undefined; }
  const command = commandOfInput(hook.tool_input);
  const reason = command ? neverAllowed(command, home) : undefined;
  if (!reason) return undefined;
  return `AppuBot never allows this command, at any approval level: it ${FLOOR_TEXT[reason]}. Don't look for another way to do it. Tell the user what you were trying to do instead.`;
}

export async function runFloorHook(): Promise<never> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  const refusal = floorVerdict(Buffer.concat(chunks).toString('utf8'));
  if (refusal) process.stderr.write(refusal);
  process.exit(refusal ? 2 : 0);
}
