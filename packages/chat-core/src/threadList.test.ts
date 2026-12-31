import { describe, expect, it } from 'vitest';
import { BotSchema, MessageSchema, SettingsSchema, ThreadSchema, currentChat, type Thread } from '@appubot/protocol';
import { buildRoster } from './roster';
import { todayItems } from './today';
import { isOldThreadLine, listedThreads, threadGroups } from './threadList';

const T0 = 1_760_000_000_000;
let n = 0;
function chat(id: string, o: Partial<Thread> = {}): Thread {
  n++;
  return ThreadSchema.parse({ id, botId: 'bot_a', title: id, providerId: 'claude-code', cwd: '/w', createdAt: T0 + n, updatedAt: T0 + n, lastActiveAt: T0 + n, ...o });
}
const ids = (rows: { thread: Thread }[]) => rows.map((r) => r.thread.id);

describe('a side thread from before they were removed', () => {
  const old = { id: 's1', botId: 'bot_a', title: 'Compare vendors', providerId: 'codex', cwd: '/w', createdAt: T0, updatedAt: T0 + 5, lastActiveAt: 0, task: { parentId: 'main', rootId: 'main', depth: 1, state: 'done', brief: 'do it', startedAt: T0 } };

  it('reads as an ordinary chat of its bot', () => {
    const t = ThreadSchema.parse(old);
    expect(t).not.toHaveProperty('task');
    expect(t.botId).toBe('bot_a');
    expect(ids(listedThreads([chat('main'), t], 'bot_a', { main: 'main', open: true }))).toEqual(['s1']);
  });

  it('never becomes the current chat ahead of one the person talked in', () => {
    expect(currentChat([chat('c1'), ThreadSchema.parse(old)], 'bot_a')?.id).toBe('c1');
  });

  it("reads its report line, a bot's and the settings' old choices without them", () => {
    const line = { id: 'm1', threadId: 'main', role: 'agent', via: 'system', status: 'complete', parts: [{ type: 'system', level: 'info', text: 'Found 3', task: { threadId: 's1', reportId: 'r', status: 'done', title: 'x' } }], createdAt: T0, updatedAt: T0 };
    expect(isOldThreadLine(line)).toBe(true);
    expect(isOldThreadLine({ parts: [{ type: 'system', level: 'info', text: 'Started 2', started: [{ threadId: 's1', title: 'x' }] }] })).toBe(true);
    expect(isOldThreadLine({ parts: [{ type: 'system', level: 'info', text: 'Memory saved' }] })).toBe(false);
    const m = MessageSchema.parse(line);
    expect(m.parts[0]).not.toHaveProperty('task');
    const bot = BotSchema.parse({ id: 'bot_a', slug: 'a', name: 'A', providerId: 'claude-code', workspace: '/w', createdAt: T0, updatedAt: T0, threads: { on: true, atOnce: 3 } });
    expect(bot).not.toHaveProperty('threads');
    expect(SettingsSchema.parse({ threads: { atOnce: 4 } })).not.toHaveProperty('threads');
  });
});

describe("an open bot's list", () => {
  const older = [chat('c1'), chat('c2'), chat('c3'), chat('c4'), chat('c5'), chat('c6')].reverse();

  it('without a main thread: its chats by latest activity, five on top', () => {
    const rows = listedThreads(older, 'bot_a');
    expect(ids(rows.filter((r) => !r.hidden))).toEqual(['c6', 'c5', 'c4', 'c3', 'c2']);
    expect(ids(rows.filter((r) => r.hidden))).toEqual(['c1']);
    expect(listedThreads(older, 'bot_a', { open: true }).every((r) => !r.hidden)).toBe(true);
  });
});

describe('a bot with a main thread: its list', () => {
  const main = chat('main');
  const going = [chat('o-run', { status: 'running', lastActiveAt: T0 - 50 }), chat('o-ask', { status: 'waiting', lastActiveAt: T0 - 60 })];
  const done = [chat('o-1', { lastActiveAt: T0 + 400 }), chat('o-2', { lastActiveAt: T0 - 90 })];
  const all = [main, ...going, ...done];

  it('never lists the main thread; what is going on top, waiting on someone first, then newest', () => {
    const rows = listedThreads(all, 'bot_a', { main: 'main' });
    expect(ids(rows)).not.toContain('main');
    expect(ids(rows.filter((r) => !r.hidden))).toEqual(['o-ask', 'o-run']);
  });

  it('puts everything else behind Show more, latest first', () => {
    expect(ids(listedThreads(all, 'bot_a', { main: 'main' }).filter((r) => r.hidden))).toEqual(['o-1', 'o-2']);
  });

  it('groups the list: In progress (going), Done, and Archived (what the person archived)', () => {
    const shelved = chat('o-arch', { archivedAt: T0 + 900 });
    // archived, then going again: In progress
    const back = chat('o-back', { status: 'running', archivedAt: T0 + 900 });
    const g = threadGroups(listedThreads([...all, shelved, back], 'bot_a', { main: 'main', open: true }));
    expect(ids(g.progress)).toEqual(['o-ask', 'o-back', 'o-run']);
    expect(ids(g.done)).toEqual(['o-1', 'o-2']);
    expect(ids(g.archived)).toEqual(['o-arch']);
  });

  it('opens the bot on its main thread in the roster, unread only for it', () => {
    const bot = BotSchema.parse({ id: 'bot_a', slug: 'a', name: 'A', providerId: 'claude-code', workspace: '/w', createdAt: T0, updatedAt: T0, mainThreadId: 'main' });
    const [row] = buildRoster([bot], all, { unread: { 'o-1': true }, waiting: new Set() });
    expect(row!.chat?.id).toBe('main');
    expect(row!.unread).toBe(false);
    expect(buildRoster([bot], all, { unread: { main: 'm2' }, waiting: new Set() })[0]!.unread).toBe(true);
    // a bot from before main threads: any of its chats
    expect(buildRoster([{ ...bot, mainThreadId: undefined }], all, { unread: { 'o-1': true }, waiting: new Set() })[0]!.unread).toBe(true);
  });

  it('one row for all its chats: any reply marks it, and what to open first is what waits, its own chat ahead', () => {
    const bot = BotSchema.parse({ id: 'bot_a', slug: 'a', name: 'A', providerId: 'claude-code', workspace: '/w', createdAt: T0, updatedAt: T0, mainThreadId: 'main' });
    const row = (threads: Thread[], unread: Record<string, boolean>, waiting: string[] = []) => buildRoster([bot], threads, { unread, waiting: new Set(waiting), everyChat: true })[0]!;
    const calls = (r: { calls: Thread[] }) => r.calls.map((t) => t.id);
    expect(row(all, {})).toMatchObject({ unread: false, presence: 'needs-you' });
    expect(calls(row(all, {}))).toEqual(['o-ask']);
    // a reply in an older chat: the row says so, and still opens on its own chat without one
    const seen = row([main, ...done], { 'o-2': true });
    expect(seen.unread).toBe(true);
    expect(calls(seen)).toEqual(['o-2']);
    expect(seen.chat?.id).toBe('main');
    // waiting ahead of unread, its own chat ahead of the others, then the newest
    expect(calls(row(all, { 'o-1': true, 'o-2': true, main: true }))).toEqual(['o-ask', 'main', 'o-2', 'o-1']);
    expect(calls(row([main, ...done], { main: true }, ['o-1', 'main']))).toEqual(['main', 'o-1']);
    // one the person archived, a room's and a workflow's never call from here
    const apart = [chat('arch', { archivedAt: T0 + 1 }), chat('room', { source: 'group', groupId: 'g', status: 'waiting' }), chat('step', { status: 'waiting', workflow: { id: 'w', runId: 'r' } })];
    expect(row([main, ...apart], { arch: true, room: true, step: true })).toMatchObject({ unread: false, presence: null, calls: [] });
  });

  it('lists a chat on Home once it needs the person or has finished', () => {
    const now = T0 + 60_000;
    const waiting = chat('w', { status: 'waiting', lastMessagePreview: 'x', updatedAt: now - 1000 });
    const finished = chat('f', { lastMessagePreview: 'done', updatedAt: now - 1000 });
    expect(todayItems({ threads: [waiting, finished], routines: [], waiting: new Set(), now }).map((x) => x.threadId)).toEqual(['w', 'f']);
  });
});
