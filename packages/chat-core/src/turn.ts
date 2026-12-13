/**
 * How a bot's turn is laid out in the chat. While it works, the steps it takes (tool calls, thoughts, the notes it
 * writes as it goes) sit in a fold headed "Worked for 20s"; what it asks you or hands you (questions, files, pictures,
 * notices) and its final answer always show. Two or more tool calls in a row read as one summary line ("Read 2 files,
 * ran 3 commands").
 */
import type { Message, Part } from '@appubot/protocol';
import { spanText } from './durations';
import { t, tn } from './i18n';
import { filesReadBy } from './shellCommand';
import { diffStat, isMemoryTool, isSendFileTitle, rawCommand, thoughtLine, toolPaths, type ToolCallPart } from './toolText';

type PartOf<K extends Part['type']> = Extract<Part, { type: K }>;
/** A part with its place in the message. */
export interface Indexed<T extends Part = Part> { part: T; index: number }

export type WorkItem = Indexed<ToolCallPart> | Indexed<PartOf<'thought'>> | Indexed<PartOf<'text'>>;
export type Chunk = { kind: 'item'; item: Indexed } | { kind: 'group'; id: string; tools: Indexed<ToolCallPart>[] };

export interface TurnLayout {
  /** the steps, behind the "Worked for" fold */
  work: WorkItem[];
  /** what came along the way and never folds, shown between the fold and the answer */
  pinned: Indexed[];
  /** the answer, with any files or pictures sent after the last step */
  answer: Indexed[];
  /** whether there is anything to fold; a turn that only replied has no fold */
  hasWork: boolean;
}

/**
 * Parts nobody needs to see: Claude Code looking up its own tools, the bot's memory calls and thoughts with nothing
 * readable in them.
 */
function unseen(p: Part): boolean {
  if (p.type === 'tool_call') return p.title === 'ToolSearch' || isMemoryTool(p);
  return p.type === 'thought' && thoughtLine(p.text) === null;
}

/** A step of the bot's working: a tool call, a thought, or a note it wrote as it went (not a message it sent you on purpose). */
function isStep(p: Part): p is ToolCallPart | PartOf<'thought'> | PartOf<'text'> {
  return p.type === 'tool_call' || p.type === 'thought' || (p.type === 'text' && !p.said);
}

const isBlankText = (p: Part) => p.type === 'text' && p.text.trim() === '';
const hasWords = (x: Indexed) => x.part.type === 'text' && !isBlankText(x.part);
const seen = (parts: Part[]): Indexed[] => parts.flatMap((part, index) => (unseen(part) ? [] : [{ part, index }]));

export function layoutTurn(parts: Part[]): TurnLayout {
  const shown = seen(parts);
  // everything up to the last tool call or thought is working; what comes after it is the answer
  let lastStep = -1;
  for (const x of shown) if (x.part.type === 'tool_call' || x.part.type === 'thought') lastStep = x.index;
  if (lastStep === -1) return { work: [], pinned: [], answer: shown, hasWork: false };

  const layout: TurnLayout = { work: [], pinned: [], answer: [], hasWork: true };
  for (const x of shown) {
    if (x.index > lastStep) layout.answer.push(x);
    else if (!isStep(x.part)) layout.pinned.push(x);
    else if (!isBlankText(x.part)) layout.work.push(x as WorkItem);
  }
  // a turn that ends on a tool call answers with the last note it wrote
  if (!layout.answer.some(hasWords)) {
    let at = layout.work.length - 1;
    while (at >= 0 && !hasWords(layout.work[at]!)) at--;
    if (at >= 0) layout.answer.unshift(...layout.work.splice(at, 1));
  }
  return layout;
}

/** A working turn in the answers-only view: only what the bot asks or sends you; its reply shows once it is done. */
export function liveAnswerParts(parts: Part[]): Indexed[] {
  return seen(parts).filter((x) => !isStep(x.part) && x.part.type !== 'plan');
}

/** A finished turn in the answers-only view: its reply, and what it asked or sent along the way, without its plan. */
export function answerOnly(layout: TurnLayout): Indexed[] {
  return [...layout.pinned, ...layout.answer].filter((x) => x.part.type !== 'plan');
}

/** Groups two or more tool calls in a row; anything else between them (a note, a thought, a card) starts a new run. */
export function chunkWork(items: Indexed[]): Chunk[] {
  const chunks: Chunk[] = [];
  let run: Indexed<ToolCallPart>[] = [];
  const endRun = () => {
    if (run.length > 1) chunks.push({ kind: 'group', id: run[0]!.part.toolCallId || `g${run[0]!.index}`, tools: run });
    else for (const item of run) chunks.push({ kind: 'item', item });
    run = [];
  };
  for (const item of items) {
    if (unseen(item.part)) continue;
    if (item.part.type === 'tool_call') run.push(item as Indexed<ToolCallPart>);
    else { endRun(); chunks.push({ kind: 'item', item }); }
  }
  endRun();
  return chunks;
}

/** Tool calls, runs of them and thoughts: rows of the working rather than of the reply. */
export const isWorkChunk = (c: Chunk): boolean => c.kind === 'group' || c.item.part.type === 'tool_call' || c.item.part.type === 'thought';

/**
 * One stretch of a reply: the working that led up to its words (`lead`), the words and cards themselves (`content`),
 * and, on the last stretch only, working that came after the last words (`inline`). Working between two stretches of
 * words always leads the later one.
 */
export interface Segment { lead: Chunk[]; content: Indexed[]; inline: Chunk[] }

export function segmentFlow(chunks: Chunk[]): Segment[] {
  const segments: Segment[] = [];
  let waiting: Chunk[] = [];
  for (const c of chunks) {
    if (isWorkChunk(c)) waiting.push(c);
    else if (c.kind === 'item') {
      const current = segments.at(-1);
      if (current && waiting.length === 0) current.content.push(c.item);
      else segments.push({ lead: waiting, content: [c.item], inline: [] });
      waiting = [];
    }
  }
  if (waiting.length) {
    const current = segments.at(-1);
    if (current) current.inline.push(...waiting);
    else segments.push({ lead: waiting, content: [], inline: [] });
  }
  return segments;
}

/* ---------- a run of tool calls in one line ---------- */

export type Category = 'read' | 'edit' | 'search' | 'command' | 'fetch' | 'computer' | 'ask' | 'send' | 'tool' | 'other';

const CATEGORY_BY_KIND: Partial<Record<ToolCallPart['kind'], Category>> = {
  read: 'read', edit: 'edit', delete: 'edit', move: 'edit', search: 'search', fetch: 'fetch', computer: 'computer', think: 'other', switch_mode: 'other',
};
const SEARCH_COMMAND = /^\s*(?:grep|rg|find|fd|ag)\s/;

export function categoryOf(call: ToolCallPart): Category {
  if (call.kind === 'execute') {
    const command = rawCommand(call.rawInput) ?? call.title;
    return filesReadBy(command) ? 'read' : SEARCH_COMMAND.test(command) ? 'search' : 'command';
  }
  return CATEGORY_BY_KIND[call.kind] ?? (call.title === 'Ask you' ? 'ask' : isSendFileTitle(call.title) ? 'send' : 'tool');
}

/** "read 2 files", "searched twice", "3 tool calls" (when nothing else is in the run) or "3 other actions". */
function countPhrase(category: Category, count: number, alone: boolean): string {
  if (count === 2 && (category === 'search' || category === 'computer')) return t(`shared.turn.group.${category}Twice`);
  if (category === 'other') return tn(alone ? 'shared.turn.group.toolCalls' : 'shared.turn.group.otherActions', count);
  return tn(`shared.turn.group.${category}`, count);
}

export interface GroupSummary { label: string; failed: number; running: boolean; icon: Category | 'mixed' }

/**
 * A run of tool calls as one line, its kinds in the order they first came ("Read 2 files, ran 3 commands"): reads and
 * edits count files (each once), everything else counts calls. More than three kinds name the first two and fold the
 * rest into "N other actions"; plain "other" calls always come last.
 */
export function summarizeGroup(calls: ToolCallPart[], settled: boolean): GroupSummary {
  const tally = new Map<Category, { calls: number; files: Set<string> }>();
  let failed = 0;
  let running = false;
  for (const call of calls) {
    if (call.status === 'failed') failed++;
    if (!settled && (call.status === 'pending' || call.status === 'in_progress')) running = true;
    const category = categoryOf(call);
    const entry = tally.get(category) ?? { calls: 0, files: new Set<string>() };
    tally.set(category, entry);
    const files = category === 'read' || category === 'edit' ? toolPaths(call) : [];
    if (files.length) for (const f of files) entry.files.add(f);
    else entry.calls++;
  }
  const kinds = [...tally]
    .map(([category, e]) => ({ category, count: e.calls + e.files.size }))
    .filter((k) => k.count > 0)
    .sort((a, b) => Number(a.category === 'other') - Number(b.category === 'other'));
  const named = kinds.length > 3 ? kinds.slice(0, 2) : kinds;
  const phrases = named.map((k) => countPhrase(k.category, k.count, kinds.length === 1));
  const rest = kinds.slice(named.length).reduce((sum, k) => sum + k.count, 0);
  if (rest) phrases.push(tn('shared.turn.group.otherActions', rest));
  const line = phrases.join(t('shared.list.separator'));
  return { label: line.slice(0, 1).toUpperCase() + line.slice(1), failed, running, icon: kinds.length === 1 ? kinds[0]!.category : 'mixed' };
}

/* ---------- how a turn ended ---------- */

export type TurnEnding = 'completed' | 'stopped' | 'interrupted';
export interface TurnEnd {
  /** how long it ran, or null when that isn't known */
  took: string | null;
  ending: TurnEnding;
  /** an interrupted turn's error, as the agent gave it */
  why: string | null;
}

/** How a finished turn ended and how long it took; `endAt` is when it stopped streaming (later edits to the message don't count). */
export function turnEnd(msg: Pick<Message, 'status' | 'error' | 'createdAt' | 'updatedAt'>, endAt = msg.updatedAt): TurnEnd {
  const ran = endAt - msg.createdAt;
  const ending: TurnEnding = msg.status === 'cancelled' ? 'stopped' : msg.status === 'error' ? 'interrupted' : 'completed';
  return {
    took: ran >= 0 && Number.isFinite(ran) ? spanText(ran) : null,
    ending,
    why: ending === 'interrupted' ? msg.error?.trim() || null : null,
  };
}

/**
 * The fold's heading: "Worked for 20s", "Stopped after 16s", "Interrupted after 9s · usage limit reached", or just
 * "Details", "Stopped", "Interrupted" without a time. It never says who stopped a turn: an agent may end its own turn
 * that way, and a person who stopped one knows.
 */
export function turnEndLabel(end: TurnEnd): string {
  if (end.ending === 'completed') return end.took ? t('shared.turn.workedFor', { elapsed: end.took }) : t('shared.turn.details');
  if (end.ending === 'stopped') return end.took ? t('shared.turn.stoppedAfter', { elapsed: end.took }) : t('shared.turn.stopped');
  const label = end.took ? t('shared.turn.interruptedAfter', { elapsed: end.took }) : t('shared.turn.interrupted');
  return end.why ? `${label} · ${end.why}` : label;
}

/* ---------- long runs of tool rows ---------- */

/** Tool rows a block of working shows before the rest hide behind "+N more tool calls". */
const SHOWN_TOOL_ROWS = 4;
/** The "+N more" toggle takes a row itself, so fewer than this many hidden rows aren't worth one. */
const LEAST_WORTH_HIDING = 3;

/**
 * Keeps a block of working short: past four single tool rows (runs and thoughts always stay), a working turn shows
 * its newest ones and a finished turn its first. `hidden` is how many the cap hides (or would, while expanded); 0
 * means no toggle.
 */
export function capOpenTools(chunks: Chunk[], opts: { expanded: boolean; keep: 'first' | 'last' }): { chunks: Chunk[]; hidden: number } {
  const max = SHOWN_TOOL_ROWS;
  const single = (c: Chunk) => c.kind === 'item' && c.item.part.type === 'tool_call';
  const rows = chunks.filter(single);
  const over = rows.length - max;
  const hidden = over >= LEAST_WORTH_HIDING ? over : 0;
  if (hidden === 0 || opts.expanded) return { chunks, hidden };
  const shown = new Set(opts.keep === 'first' ? rows.slice(0, max) : rows.slice(rows.length - max));
  return { chunks: chunks.filter((c) => !single(c) || shown.has(c)), hidden };
}

/* ---------- files a turn changed ---------- */

export interface FileChange { path: string; added: number; removed: number; created: boolean }

/** The files a turn's edits changed (failed edits aside), each once with its lines added and removed summed. */
export function turnFileChanges(parts: Part[]): FileChange[] {
  const files = new Map<string, FileChange>();
  for (const p of parts) {
    if (p.type !== 'tool_call' || p.status === 'failed' || (p.kind !== 'edit' && p.kind !== 'delete' && p.kind !== 'move')) continue;
    for (const block of p.content) {
      if (block.type !== 'diff') continue;
      let file = files.get(block.path);
      if (!file) files.set(block.path, (file = { path: block.path, added: 0, removed: 0, created: block.oldText === null }));
      const { added, removed } = diffStat(block);
      file.added += added;
      file.removed += removed;
    }
  }
  return [...files.values()];
}
