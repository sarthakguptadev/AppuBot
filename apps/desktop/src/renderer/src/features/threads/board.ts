/**
 * The Threads page's board: every side thread of every bot, in the groups that say what each needs. Needs you: one
 * waiting on the person, or ended and not archived yet (its answer is there to read); Working: going, or asked the
 * chat that started it; Waiting: queued for a free slot (and a start still on this screen for its undo); Archived.
 * Open groups put the latest change first, Archived the latest archived.
 */
import { taskState } from '@appubot/chat-core';
import type { Thread } from '@appubot/protocol';

export const BOARD_GROUPS = ['needs', 'working', 'waiting', 'archived'] as const;
export type BoardGroup = (typeof BOARD_GROUPS)[number];

/** what a row says at its end */
export type BoardStatus = 'working' | 'approval' | 'waiting' | 'blocked' | 'queued' | 'done' | 'failed' | 'stopped';

export interface BoardRow { thread: Thread; group: BoardGroup; status: BoardStatus }

/** how many archived rows show before "Show all" */
export const ARCHIVED_SHOWN = 2;
/** the longest title a start gets (`threads.startSide`) */
export const START_TITLE_MAX = 80;

/** whether the board lists it: a side thread, not a workflow step's */
export const onBoard = (t: Thread): boolean => !!t.task && !t.workflow;

/** `approvals`: the threads with an approval open */
export function boardStatus(t: Thread, approvals: ReadonlySet<string>): BoardStatus {
  if (approvals.has(t.id)) return 'approval';
  const s = taskState(t) ?? 'working';
  return s;
}

export function boardGroup(t: Thread, status: BoardStatus): BoardGroup {
  if (t.archivedAt) return 'archived';
  switch (status) {
    case 'approval': case 'waiting': case 'done': case 'failed': case 'stopped': return 'needs';
    case 'working': case 'blocked': return 'working';
    case 'queued': return 'waiting';
  }
}

/** the board's rows by group, each group in its order; a group with no rows is left out */
export function boardRows(all: readonly Thread[], approvals: ReadonlySet<string>): { group: BoardGroup; rows: BoardRow[] }[] {
  const by = new Map<BoardGroup, BoardRow[]>(BOARD_GROUPS.map((g) => [g, []]));
  for (const t of all) {
    if (!onBoard(t)) continue;
    const status = boardStatus(t, approvals);
    const group = boardGroup(t, status);
    by.get(group)!.push({ thread: t, group, status });
  }
  const when = (r: BoardRow) => (r.group === 'archived' ? r.thread.archivedAt ?? r.thread.updatedAt : r.thread.updatedAt);
  return BOARD_GROUPS.flatMap((group) => {
    const rows = by.get(group)!.sort((a, b) => when(b) - when(a) || (a.thread.id < b.thread.id ? 1 : -1));
    return rows.length ? [{ group, rows }] : [];
  });
}

/**
 * The tone of a row's status: a working line, one that asks something of the person (an answer to read counts, until
 * it is archived), a bad end, or quiet.
 */
export function statusTone(s: BoardStatus, archived = false): 'working' | 'attention' | 'danger' | 'quiet' {
  if (s === 'working') return 'working';
  if (s === 'approval' || s === 'waiting' || (s === 'done' && !archived)) return 'attention';
  if (s === 'failed' || s === 'stopped') return 'danger';
  return 'quiet';
}

/**
 * A start's title from what was typed: the first line with bot mentions (`@Name`) taken out and its spaces closed up,
 * cut to `START_TITLE_MAX` at a word where it can, with an ellipsis. Empty when nothing is left.
 */
export function startTitle(text: string, botNames: readonly string[] = []): string {
  let s = text.trim().split('\n').find((l) => l.trim()) ?? '';
  for (const name of [...botNames].sort((a, b) => b.length - a.length)) {
    if (!name) continue;
    s = s.split(`@${name}`).join(' ');
  }
  s = s.replace(/\s+/g, ' ').trim();
  if (s.length <= START_TITLE_MAX) return s;
  const cut = s.slice(0, START_TITLE_MAX - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > START_TITLE_MAX / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/**
 * What was typed and the files the box adds under it (one `Files: <path>` line each, the chat composer's way of handing a
 * bot files on this computer).
 */
export function splitFileLines(text: string): { typed: string; paths: string[] } {
  const lines = text.split('\n');
  const paths: string[] = [];
  while (lines.length && /^Files: ./.test(lines[lines.length - 1]!)) paths.unshift(lines.pop()!.slice('Files: '.length));
  return { typed: lines.join('\n').trim(), paths };
}

/** A start with only files: its title is the first one's name. */
export function filesTitle(paths: readonly string[], names: readonly string[]): string {
  const first = paths[0]?.split(/[\\/]/).pop() ?? names[0] ?? '';
  return first.length <= START_TITLE_MAX ? first : `${first.slice(0, START_TITLE_MAX - 1)}…`;
}
