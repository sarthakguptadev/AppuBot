// The answers view's working row, in plain words: what the bot is doing right now, from the newest thing its turn holds.
// It names no tool and shows no command (the owner's call, 2026-11-15, on seeing "Running nohup google-chrome --no-…"
// beside the bot): a command is "Running a command", a file or a site goes by its name, an app by its own name.
import type { Part } from '@appubot/protocol';
import { basename, truncate } from './format';
import { t as tr } from './i18n';
import { filesReadBy } from './shellCommand';
import { bridgeTool, isMemoryTool, rawCommand, sentenceText, toolPaths, type ToolCallPart } from './toolText';
import { trailSentence, workCategory } from './workTrail';

/** The longest a step's label runs before it is cut ("Reading quarterly-travel-spend-by-person…"). */
const MAX = 48;

/** "Reading a.ts, b.ts" (`key`), else "Reading a file" (`key` + "File"). */
const named = (key: string, names: string[]) => (names.length ? truncate(tr(key, { names: names.join(', ') }), MAX) : tr(`${key}File`));

function hostOf(url: string): string | undefined {
  try { return new URL(url).hostname.replace(/^www\./, '') || undefined; } catch { return undefined; }
}

/** One call as the step it is, or undefined when there are no plain words for it (the row then says "Working"). */
export function stepLabel(t: ToolCallPart): string | undefined {
  const r = t.rawInput && typeof t.rawInput === 'object' ? (t.rawInput as Record<string, unknown>) : {};
  const str = (k: string) => (typeof r[k] === 'string' && (r[k] as string).trim() ? (r[k] as string).trim() : undefined);
  const files = toolPaths(t).map(basename);
  const bridge = bridgeTool(t.title);
  if (bridge) {
    if (bridge.startsWith('computer_')) return tr('shared.step.usingComputer');
    const s = trailSentence(t, true);
    // the bridge tools without words of their own read as their raw name ("Using some tool"): none here
    return s.verb === tr('shared.trail.usedToolLive', { tool: bridge.replace(/_/g, ' ') }) ? undefined : truncate(sentenceText(s), MAX);
  }
  switch (t.kind) {
    case 'read': return named('shared.step.reading', files);
    case 'edit': return named('shared.step.editing', files);
    case 'delete': return named('shared.step.deleting', files);
    case 'move': return named('shared.step.moving', files);
    case 'search': return tr('shared.step.searchingFiles');
    case 'execute': {
      const reads = filesReadBy(rawCommand(t.rawInput) ?? t.title);
      return reads ? named('shared.step.reading', reads.map(basename)) : tr('shared.step.runningCommand');
    }
    case 'fetch': {
      const host = str('url') ? hostOf(str('url')!) : undefined;
      if (host) return truncate(tr('shared.step.reading', { names: host }), MAX);
      return str('query') ? truncate(tr('shared.step.searchingWebFor', { query: str('query')! }), MAX) : tr('shared.step.searchingWeb');
    }
    case 'computer': return tr('shared.step.usingComputer');
    default: break;
  }
  switch (workCategory(t)) {
    case 'agent': return tr('shared.step.workingOnPart');
    case 'ask': return tr('shared.step.askingYou');
    case 'send': return tr('shared.step.sendingMessage');
    default: return t.kind === 'think' ? tr('shared.step.thinking') : undefined;
  }
}

/**
 * What a live turn is doing now: "Typing…" once its reply is coming in after its last call, "Thinking" over a thought,
 * else its newest call's step. Undefined before anything has happened, or when the step has no plain words.
 */
export function liveStepLabel(parts: readonly Part[]): string | undefined {
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i]!;
    if (p.type === 'text') {
      // a message the bot sent on its own (`said`) is a bubble along the way, not its reply
      if (p.said || !p.text.trim()) continue;
      return tr('shared.step.typing');
    }
    if (p.type === 'thought') return tr('shared.step.thinking');
    // the bot's memory works quietly: its last other step stands
    if (p.type === 'tool_call' && !isMemoryTool(p)) return stepLabel(p);
  }
  return undefined;
}

/** The step a live turn did before the one it is on now (its newest call with plain words that says something else), for a second line. */
export function previousStepLabel(parts: readonly Part[]): string | undefined {
  const now = liveStepLabel(parts);
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i]!;
    if (p.type !== 'tool_call' || isMemoryTool(p)) continue;
    const label = stepLabel(p);
    if (label && label !== now) return label;
  }
  return undefined;
}
