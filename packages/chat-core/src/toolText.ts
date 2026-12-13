/**
 * How a tool call reads in the transcript: one sentence whose verb tells whether it is still going ("Running
 * `npm test`") or done ("Ran `npm test`", "Read package.json", "Sent you invoice.pdf"), the short tail after it
 * (a live clock, "Failed · exit 1"), and the text it printed.
 */
import type { Part } from '@appubot/protocol';
import { actionSentence } from './computerSummary';
import { diffLines, diffStats } from './diff';
import { elapsedText } from './durations';
import { basename, joinList, truncate } from './format';
import { t as tr, type MessageKey } from './i18n';
import { filesReadBy, shortPath, shownCommand } from './shellCommand';

export type ToolCallPart = Extract<Part, { type: 'tool_call' }>;

/* ---------- the call's own input ---------- */

type Input = Record<string, unknown>;
const inputOf = (raw: unknown): Input => (raw !== null && typeof raw === 'object' ? (raw as Input) : {});
/** A non-blank string field, as given. */
const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v : undefined);

/** AppuBot's own bridge tool behind a raw title (`mcp__appubot__apps_execute`, `mcp.appubot.get_workflow`, `appubot.send_message`, OpenCode's `appubot_send_message`), if any. */
export function bridgeTool(title: string): string | undefined {
  return /^(?:mcp(?:__|[./:_-]))?(?:appubot__|appubot[./:_-])([a-z_]+)(?::\s*[a-z_]+)?$/.exec(title.trim())?.[1];
}

/** A tool's raw MCP id (`mcp__linear__create_issue`, `mcp.github.list_issues`): its own name in words ("create issue"), else undefined. */
export function rawToolWords(title: string): string | undefined {
  return /^mcp(?:__|[./:])[\w-]+?(?:__|[./:])([\w-]+)$/.exec(title.trim())?.[1]?.replace(/[_-]+/g, ' ').trim() || undefined;
}

const MEMORY_BRIDGE = new Set(['remember', 'update_memory', 'forget', 'read_memory', 'recall']);
const MEMORY_TITLES = new Set(['Remember', 'Update memory', 'Forget', 'Read memory']);

/** A call to the bot's own memory tools (saving, changing, reading or searching MEMORY.md). */
export function isMemoryTool(call: Pick<ToolCallPart, 'title'>): boolean {
  const bridge = bridgeTool(call.title);
  return bridge ? MEMORY_BRIDGE.has(bridge) : MEMORY_TITLES.has(call.title);
}

/** The command a shell call ran (`command` or `cmd`, a string or an argv list). */
export function rawCommand(raw: unknown): string | undefined {
  const input = inputOf(raw);
  const c = input.command ?? input.cmd;
  return typeof c === 'string' ? c : Array.isArray(c) ? c.map(String).join(' ') : undefined;
}

/** The file a call names in its input, under any of the names agents use for it. */
export function rawPath(raw: unknown): string | undefined {
  const input = inputOf(raw);
  for (const key of ['file_path', 'path', 'filePath', 'notebook_path']) {
    const v = text(input[key]);
    if (v) return v;
  }
  return undefined;
}

/** Whether a call is still in flight; nothing in a settled message is. */
export const isRunning = (call: ToolCallPart, settled: boolean): boolean => !settled && (call.status === 'pending' || call.status === 'in_progress');

/** The send_file tool's title (agent-runtime `friendlyToolTitle`), and the one older transcripts saved. */
export const isSendFileTitle = (title: string): boolean => title === 'Send file to you' || title === 'Send file to your phone';

/** Files the call touched, in order, each once: its locations, then its diffs, then the file in its input. */
export function toolPaths(call: ToolCallPart): string[] {
  const seen = new Set(call.locations.map((l) => l.path));
  for (const c of call.content) if (c.type === 'diff') seen.add(c.path);
  const named = rawPath(call.rawInput);
  if (named) seen.add(named);
  return [...seen];
}

/* ---------- icons ---------- */

/** Which glyph a tool row wears (each client maps these to its own icon set). */
export type ToolIconKey = 'command' | 'read' | 'edit' | 'search' | 'fetch' | 'think' | 'mode' | 'computer' | 'send' | 'ask' | 'tool';

const ICON_BY_KIND: Partial<Record<ToolCallPart['kind'], ToolIconKey>> = {
  execute: 'command', read: 'read', edit: 'edit', delete: 'edit', move: 'edit', search: 'search', fetch: 'fetch',
  think: 'think', switch_mode: 'mode', computer: 'computer',
};
const ICON_BY_TITLE: Record<string, ToolIconKey> = {
  'Notify you': 'send', 'Ask you': 'ask', Remember: 'think', 'Update memory': 'think', Forget: 'think', 'Read memory': 'think',
};

export function toolIconKey(call: ToolCallPart): ToolIconKey {
  return ICON_BY_KIND[call.kind] ?? (isSendFileTitle(call.title) ? 'send' : ICON_BY_TITLE[call.title] ?? 'tool');
}

/* ---------- the sentence ---------- */

/** Past and present forms of the verbs tool titles start with. */
const TENSES: Record<string, readonly [done: string, doing: string]> = {
  send: ['Sent', 'Sending'], click: ['Clicked', 'Clicking'], open: ['Opened', 'Opening'], read: ['Read', 'Reading'],
  write: ['Wrote', 'Writing'], create: ['Created', 'Creating'], ask: ['Asked', 'Asking'], remember: ['Remembered', 'Remembering'],
  save: ['Saved', 'Saving'], take: ['Took', 'Taking'], look: ['Looked', 'Looking'], type: ['Typed', 'Typing'],
  press: ['Pressed', 'Pressing'], search: ['Searched', 'Searching'], run: ['Ran', 'Running'], find: ['Found', 'Finding'],
  list: ['Listed', 'Listing'], get: ['Got', 'Getting'], fetch: ['Fetched', 'Fetching'], show: ['Showed', 'Showing'],
  schedule: ['Scheduled', 'Scheduling'], update: ['Updated', 'Updating'], delete: ['Deleted', 'Deleting'], use: ['Used', 'Using'],
  check: ['Checked', 'Checking'], make: ['Made', 'Making'], add: ['Added', 'Adding'], move: ['Moved', 'Moving'],
  scroll: ['Scrolled', 'Scrolling'], drag: ['Dragged', 'Dragging'], wait: ['Waited', 'Waiting'], switch: ['Switched', 'Switching'],
  focus: ['Focused', 'Focusing'], copy: ['Copied', 'Copying'], paste: ['Pasted', 'Pasting'], notify: ['Notified', 'Notifying'],
  edit: ['Edited', 'Editing'], install: ['Installed', 'Installing'], download: ['Downloaded', 'Downloading'], set: ['Set', 'Setting'],
  'double-click': ['Double-clicked', 'Double-clicking'], 'right-click': ['Right-clicked', 'Right-clicking'],
};

/** A title's first word in the right tense ("Send file to you" → "Sent file to you" / "Sending file to you"); other titles as they are. */
export function withTense(title: string, running: boolean): string {
  const trimmed = title.trim();
  const space = trimmed.search(/\s/);
  const first = space === -1 ? trimmed : trimmed.slice(0, space);
  const forms = first ? TENSES[first.toLowerCase()] : undefined;
  return forms ? forms[running ? 1 : 0] + trimmed.slice(first.length) : title;
}

export interface Sentence {
  verb: string;
  /** what the call acted on; shown as a mono chip when `chip` */
  object?: string;
  chip?: boolean;
}

/** Long or multi-line input as one line of at most 160 characters, line breaks shown as ⏎. */
const oneLine = (s: string) => truncate(s.replace(/\s*\n\s*/g, ' ⏎ ').trim(), 160);
const quoted = (s: string, max: number) => tr('shared.tool.quoted', { text: truncate(s, max) });

/** The site a URL points at, without "www." ("example.com"); React Native's URL has no hostname, so a plain read backs it up. */
function siteOf(url: string): string {
  let host = '';
  try { host = new URL(url).hostname; } catch { /* not a URL, or a URL without hostname */ }
  host ||= /^[a-z][\w+.-]*:\/\/(?:[^/?#@]*@)?([^/?#:]+)/i.exec(url)?.[1] ?? '';
  return host ? host.replace(/^www\./, '') : url;
}

/** "Read /a/b/c.ts" (or "Read C:\\a\\c.ts") names its file "c.ts" when the title is just a verb and a full path. */
function fileInTitle(title: string): string | undefined {
  const m = /^\S+\s+(\/\S+|[a-z]:[\\/]\S+)$/i.exec(title.trim());
  return m ? basename(m[1]!) : undefined;
}

/** What an update_bot call changed, in words ("job and instructions"). */
const BOT_FIELD_WORDS: [field: string, word: string][] = [['name', 'name'], ['emoji', 'look'], ['color', 'look'], ['shape', 'look'], ['job', 'job'], ['instructions', 'instructions'], ['model_id', 'model']];
function changedBotFields(input: Input): string {
  const words = [...new Set(BOT_FIELD_WORDS.filter(([field]) => input[field] !== undefined).map(([, word]) => word))];
  return words.length ? joinList(words.map((w) => tr(`shared.tool.botField.${w}` as MessageKey))) : tr('shared.tool.botField.profile');
}

type Phrase = (call: ToolCallPart, input: Input, tense: <K extends MessageKey>(done: K, doing: K) => K, running: boolean) => Sentence;

/** One phrase per kind of call the agent protocol names. */
const BY_KIND: Partial<Record<ToolCallPart['kind'], Phrase>> = {
  execute: (call, _input, tense) => {
    const command = rawCommand(call.rawInput) ?? call.title;
    const files = filesReadBy(command);
    if (files) return { verb: tr(tense('shared.tool.read', 'shared.tool.reading')), object: files.join(', ') };
    return { verb: tr(tense('shared.tool.ran', 'shared.tool.running')), object: shownCommand(command) || oneLine(command), chip: true };
  },
  read: (call, _input, tense) => ({
    verb: tr(tense('shared.tool.read', 'shared.tool.reading')),
    object: toolPaths(call).map(shortPath).join(', ') || fileInTitle(call.title) || call.title.replace(/^Read\s+/i, ''),
  }),
  // an edit reads "Edited" from the start, whether the file is new or not
  edit: (call) => ({ verb: tr('shared.tool.edited'), object: fileNames(call).join(', ') || fileInTitle(call.title) }),
  delete: (call, _input, tense) => ({ verb: tr(tense('shared.tool.deleted', 'shared.tool.deleting')), object: fileNames(call).join(', ') || fileInTitle(call.title) }),
  move: (call, _input, tense) => ({ verb: tr(tense('shared.tool.moved', 'shared.tool.moving')), object: fileNames(call).join(' → ') || fileInTitle(call.title) }),
  search: (call, input, tense, running) => {
    const pattern = text(input.pattern) ?? text(input.glob);
    if (pattern) return { verb: tr(tense('shared.tool.searchedFor', 'shared.tool.searchingFor')), object: oneLine(pattern), chip: true };
    const query = text(input.query);
    return query ? { verb: tr(tense('shared.tool.searchedFor', 'shared.tool.searchingFor')), object: quoted(query, 80) } : { verb: withTense(call.title, running) };
  },
  fetch: (call, input, tense, running) => {
    const url = text(input.url);
    if (url) return { verb: tr(tense('shared.tool.fetched', 'shared.tool.fetching')), object: siteOf(url) };
    const query = text(input.query);
    return query ? { verb: tr(tense('shared.tool.searchedWeb', 'shared.tool.searchingWeb')), object: quoted(query, 80) } : { verb: withTense(call.title, running) };
  },
  computer: (call, _input, _tense, running) => ({ verb: call.computer?.action ? actionSentence(call.computer.action, running) : withTense(call.title, running) }),
  switch_mode: (_call, _input, tense) => ({ verb: tr(tense('shared.tool.switchedMode', 'shared.tool.switchingMode')) }),
  think: (call, _input, tense) => ({ verb: call.title || tr(tense('shared.tool.thought', 'shared.tool.thinking')) }),
};

/** AppuBot's own tools, by the titles agent-runtime gives them; the bot tools without a bot_id act on the bot itself. */
const BY_TITLE: Record<string, Phrase> = {
  'Ask you': (_c, _i, tense) => ({ verb: tr(tense('shared.tool.askedQuestion', 'shared.tool.askingQuestion')) }),
  'Notify you': (_c, input, tense) => ({ verb: tr(tense('shared.tool.notified', 'shared.tool.notifying')), object: text(input.title) ? quoted(text(input.title)!, 60) : undefined }),
  Remember: (_c, _i, tense) => ({ verb: tr(tense('shared.tool.savedMemory', 'shared.tool.savingMemory')) }),
  'Update memory': (_c, input, tense) => ({ verb: tr(text(input.text) ? tense('shared.tool.updatedMemory', 'shared.tool.updatingMemory') : tense('shared.tool.removedMemory', 'shared.tool.removingMemory')) }),
  Forget: (_c, _i, tense) => ({ verb: tr(tense('shared.tool.removedMemory', 'shared.tool.removingMemory')) }),
  'Read memory': (_c, _i, tense) => ({ verb: tr(tense('shared.tool.readMemory', 'shared.tool.readingMemory')) }),
  'Save skill': (_c, input, tense) => ({ verb: tr(tense('shared.tool.savedSkill', 'shared.tool.savingSkill')), object: text(input.name) }),
  'List bots': (_c, _i, tense) => ({ verb: tr(tense('shared.tool.listedBots', 'shared.tool.listingBots')) }),
  'Look at a bot': (_c, input, tense) => ({ verb: tr(text(input.bot_id) ? tense('shared.tool.lookedAtBot', 'shared.tool.lookingAtBot') : tense('shared.tool.lookedAtProfile', 'shared.tool.lookingAtProfile')) }),
  'Update a bot': (_c, input, tense) => {
    const fields = changedBotFields(input);
    return { verb: tr(text(input.bot_id) ? tense('shared.tool.updatedBot', 'shared.tool.updatingBot') : tense('shared.tool.updatedOwn', 'shared.tool.updatingOwn'), { fields }) };
  },
  'Read a bot’s chat': (_c, input, tense) => ({ verb: tr(text(input.bot_id) ? tense('shared.tool.readBotChat', 'shared.tool.readingBotChat') : tense('shared.tool.readOwnChat', 'shared.tool.readingOwnChat')) }),
  ToolSearch: (_c, _i, tense) => ({ verb: tr(tense('shared.tool.loadedTools', 'shared.tool.loadingTools')) }),
  TodoWrite: (_c, _i, tense) => ({ verb: tr(tense('shared.tool.updatedPlan', 'shared.tool.updatingPlan')) }),
};

const fileNames = (call: ToolCallPart) => toolPaths(call).map(basename);

export function toolSentence(call: ToolCallPart, running: boolean): Sentence {
  const input = inputOf(call.rawInput);
  const tense = <K extends MessageKey>(done: K, doing: K): K => (running ? doing : done);
  const byKind = BY_KIND[call.kind];
  if (byKind) return byKind(call, input, tense, running);
  if (isSendFileTitle(call.title)) {
    const file = rawPath(call.rawInput);
    return { verb: tr(tense('shared.tool.sentYou', 'shared.tool.sendingYou')), object: file ? basename(file) : tr('shared.tool.aFile') };
  }
  const byTitle = BY_TITLE[call.title];
  if (byTitle) return byTitle(call, input, tense, running);
  const words = rawToolWords(call.title);
  if (words) return { verb: tr(running ? 'shared.trail.usedToolLive' : 'shared.trail.usedTool', { tool: words }) };
  return { verb: call.title ? withTense(call.title, running) : tr('shared.tool.toolCall') };
}

/** Plain-text form of a sentence (group lines, tooltips, copy). */
export const sentenceText = (s: Sentence): string => (s.object ? `${s.verb} ${s.object}` : s.verb);

/* ---------- output, failures and edits ---------- */

/** What a call printed: its terminal's output, else its text blocks (a block wrapped in one code fence unwrapped), else its raw output. */
export function toolOutput(call: ToolCallPart): string | undefined {
  const terminal = call.content.find((c) => c.type === 'terminal');
  if (terminal?.type === 'terminal' && terminal.output) return terminal.output;
  const blocks = call.content.flatMap((c) => (c.type === 'text' ? [c.text.replace(/^```[\w-]*\n([\s\S]*?)\n?```\s*$/, '$1')] : []));
  if (blocks.length) return blocks.join('\n');
  return typeof call.rawOutput === 'string' ? call.rawOutput : undefined;
}

const EXPLAINS_FAILURE = /error|no such|not found|denied|cannot|can't|fatal|failed|invalid|unknown/i;

/** A failed call's exit code and the line most likely to say why (one that looks like an error, else the last one printed). */
export function failureInfo(call: ToolCallPart): { exitCode?: number; excerpt?: string } {
  const output = toolOutput(call) ?? '';
  const code = /Exit code (\d+)/.exec(output);
  const printed = output.split('\n').map((l) => l.trim()).filter((l) => l !== '' && !/^Exit code \d+$/.test(l) && !l.startsWith('```'));
  const why = printed.find((l) => EXPLAINS_FAILURE.test(l)) ?? printed.at(-1);
  return { exitCode: code ? Number(code[1]) : undefined, excerpt: why ? truncate(why, 200) : undefined };
}

const statCache = new WeakMap<object, { added: number; removed: number }>();
/** Lines added and removed by one diff block (worked out once per block). */
export function diffStat(block: { oldText: string | null; newText: string }): { added: number; removed: number } {
  let stat = statCache.get(block);
  if (!stat) {
    stat = diffStats(diffLines(block.oldText, block.newText));
    statCache.set(block, stat);
  }
  return stat;
}

/** An edit call's files with their lines added and removed ("Edited a.ts +3 -1"), in the order it touched them. */
export function editedFiles(call: ToolCallPart): { path: string; added: number; removed: number }[] {
  return toolPaths(call).map((path) => {
    const total = { path, added: 0, removed: 0 };
    for (const c of call.content) {
      if (c.type !== 'diff' || c.path !== path) continue;
      const { added, removed } = diffStat(c);
      total.added += added;
      total.removed += removed;
    }
    return total;
  });
}

/* ---------- the row's tail ---------- */

/**
 * What follows a row's sentence, only when the sentence can't say it: a live clock while it runs (from `since`),
 * "Failed · exit 1" when it failed, "Cancelled · 4s elapsed" when the turn stopped while it was still going. A call
 * that simply finished has none.
 */
export type ToolMeta = { tone: 'running'; since: number } | { tone: 'failed' | 'cancelled'; text: string };

export function toolMeta(call: ToolCallPart, opts: { settled: boolean; interrupted?: boolean; endedAt?: number }): ToolMeta | null {
  if (call.status === 'failed') {
    const { exitCode } = failureInfo(call);
    return { tone: 'failed', text: exitCode === undefined ? tr('shared.tool.failed') : tr('shared.tool.failedExit', { code: exitCode }) };
  }
  if (call.status !== 'pending' && call.status !== 'in_progress') return null;
  if (!opts.settled) return call.startedAt ? { tone: 'running', since: call.startedAt } : null;
  if (!opts.interrupted) return null;
  const end = call.endedAt ?? opts.endedAt;
  const ran = call.startedAt && end !== undefined && end >= call.startedAt ? elapsedText(end - call.startedAt) : null;
  return { tone: 'cancelled', text: ran ? tr('shared.tool.cancelledElapsed', { elapsed: ran }) : tr('shared.tool.cancelled') };
}

/* ---------- thoughts ---------- */

/** Markup a thought's line may be wrapped in, removed in this order. */
const LINE_WRAPPERS: [RegExp, string][] = [[/^#{1,6}\s+/, ''], [/^\*\*(.+)\*\*$/, '$1'], [/^__(.+)__$/, '$1'], [/^`(.+)`$/, '$1']];

/**
 * A thought as one row: its last line that has words in it, without HTML comments, a heading's hashes or a bold or
 * code wrapper round the whole line, and without a leading "Reasoning:" or "Running:" label. Null when no line reads.
 */
export function thoughtLine(thought: string): string | null {
  const readable = thought.replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '' && !l.startsWith('<!--'));
  const last = readable.at(-1);
  if (last === undefined) return null;
  const bare = LINE_WRAPPERS.reduce((line, [re, by]) => line.replace(re, by), last).trim();
  const unlabelled = bare.replace(/^reasoning(?:\s+(?:update|trace|summary))?\b[\s:.-]*/i, '').trim();
  return unlabelled.replace(/^running\b[\s:.-]*/i, '').trim() || unlabelled || null;
}
