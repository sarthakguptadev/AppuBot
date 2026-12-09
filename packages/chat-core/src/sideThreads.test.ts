import { describe, expect, it } from 'vitest';
import { BotSchema, MessageSchema, SettingsSchema, ThreadSchema, currentChat, type Thread } from '@appubot/protocol';
import { buildRoster } from './roster';
import { todayItems } from './today';
import {
  childrenOf, hiddenThreadLine, isLiveTask, isSideThread, listedThreads, liveUnder, renderReports, renderTaskBrief, renderThreadsGuide, rollUpState,
  sidePreview, taskBriefPreface, taskContinuePrompt, taskState, threadGroups, threadStatusOf, treeOf,
} from './sideThreads';

const T0 = 1_760_000_000_000;
let n = 0;
function chat(id: string, o: Partial<Thread> = {}): Thread {
  n++;
  return ThreadSchema.parse({ id, botId: 'bot_a', title: id, providerId: 'claude-code', cwd: '/w', createdAt: T0 + n, updatedAt: T0 + n, lastActiveAt: T0 + n, ...o });
}
function side(id: string, parentId: string, state: string, o: Partial<Thread> = {}, depth = 1, rootId = 'main'): Thread {
  n++;
  return ThreadSchema.parse({
    id, botId: 'bot_a', title: id, providerId: 'codex', cwd: '/w', createdAt: T0 + n, updatedAt: T0 + n, lastActiveAt: 0,
    task: { parentId, rootId, depth, state, brief: 'do it', startedAt: T0 + n }, ...o,
  });
}

describe('side threads on the wire', () => {
  it('reads a thread with a task, and one whose task it cannot read as a plain chat', () => {
    const t = side('s1', 'main', 'working');
    expect(t.task?.parentId).toBe('main');
    expect(t.task?.maxTurns).toBe(30);
    const bad = ThreadSchema.parse({ ...chat('x'), task: { parentId: 5 } });
    expect(bad.task).toBeUndefined();
    expect(bad.id).toBe('x');
  });

  it('keeps a state a later version adds, and reads it as working', () => {
    const t = side('s1', 'main', 'thinking-hard');
    expect(t.task?.state).toBe('thinking-hard');
    expect(taskState(t)).toBe('working');
    expect(taskState(chat('c'))).toBeUndefined();
  });

  it("drops a report part's card it can't read but keeps the line", () => {
    const m = MessageSchema.parse({ id: 'm', threadId: 'main', role: 'agent', parts: [{ type: 'system', text: 'Found 23 vendors.', task: { threadId: 7 } }], createdAt: T0, updatedAt: T0 });
    const p = m.parts[0]!;
    expect(p.type === 'system' && p.text).toBe('Found 23 vendors.');
    expect(p.type === 'system' && p.task).toBeUndefined();
    const ok = MessageSchema.parse({ id: 'm', threadId: 'main', role: 'agent', parts: [{ type: 'system', text: 'x', task: { threadId: 's1', reportId: 'r1', status: 'done', title: 'Vendors' } }], createdAt: T0, updatedAt: T0 });
    expect(ok.parts[0]!.type === 'system' && ok.parts[0]!.task?.reportId).toBe('r1');
  });

  it("reads bots' and settings' side-thread choices, and leaves out what it can't read", () => {
    const base = { id: 'b', slug: 'b', name: 'B', providerId: 'claude-code', workspace: '/w', createdAt: T0, updatedAt: T0 };
    expect(BotSchema.parse(base).threads).toBeUndefined();
    expect(BotSchema.parse({ ...base, threads: { on: false, atOnce: 2 } }).threads).toEqual({ on: false, agents: 'any', atOnce: 2 });
    expect(BotSchema.parse({ ...base, threads: { agents: 'everyone', atOnce: 99 } }).threads).toEqual({ on: true, agents: 'any', atOnce: undefined });
    expect(BotSchema.parse({ ...base, threads: 'yes' }).threads).toBeUndefined();
    expect(SettingsSchema.parse({}).threads).toBeUndefined();
    expect(SettingsSchema.parse({ threads: {} }).threads).toEqual({ atOnce: 3, depth: 2, perTask: 20, turns: 30, hours: 6, tokens: 3_000_000 });
    expect(SettingsSchema.parse({ threads: { atOnce: 50 } }).threads).toBeUndefined();
  });
});

describe('the current chat', () => {
  it('is never a side thread, however recent', () => {
    const main = chat('main');
    const s = side('s1', 'main', 'working', { lastActiveAt: T0 + 10_000, createdAt: T0 + 10_000 });
    expect(currentChat([main, s], 'bot_a')?.id).toBe('main');
  });
});

describe('a tree of side threads', () => {
  const main = chat('main');
  const a = side('a', 'main', 'working');
  const b = side('b', 'main', 'done');
  const a1 = side('a1', 'a', 'waiting', {}, 2);
  const a2 = side('a2', 'a', 'working', {}, 2);
  const a1x = side('a1x', 'a1', 'failed', {}, 3);
  const all = [main, a, b, a1, a2, a1x];

  it('lists children, and the whole tree parents first', () => {
    expect(childrenOf(all, 'main').map((t) => t.id)).toEqual(['a', 'b']);
    expect(treeOf(all, 'main').map((t) => t.id)).toEqual(['a', 'b', 'a1', 'a2', 'a1x']);
    expect(treeOf(all, 'a').map((t) => t.id)).toEqual(['a1', 'a2', 'a1x']);
  });

  it('survives a loop in the data', () => {
    const x = side('x', 'y', 'working');
    const y = side('y', 'x', 'working');
    expect(treeOf([x, y], 'x').map((t) => t.id)).toEqual(['y']);
  });

  it('rolls up the strongest live state, and counts what is live under a thread', () => {
    expect(rollUpState(a, all)).toBe('waiting');
    expect(rollUpState(b, all)).toBe('done');
    expect(rollUpState(main, all)).toBeUndefined();
    expect(liveUnder(all, 'a')).toBe(2);
    expect(liveUnder(all, 'main')).toBe(3);
  });

  it('maps task states onto thread statuses', () => {
    expect(threadStatusOf('working')).toBe('running');
    expect(threadStatusOf('waiting')).toBe('waiting');
    expect(threadStatusOf('failed')).toBe('error');
    expect(threadStatusOf('queued')).toBe('idle');
    expect(threadStatusOf('done')).toBe('idle');
    expect(isLiveTask(a)).toBe(true);
    expect(isLiveTask(b)).toBe(false);
    expect(isSideThread(a)).toBe(true);
    expect(isSideThread(main)).toBe(false);
  });
});

describe("an open bot's list", () => {
  const main = chat('main');
  const older = [chat('c1', { updatedAt: T0 - 5 }), chat('c2', { updatedAt: T0 - 6 }), chat('c3', { updatedAt: T0 - 7 }), chat('c4', { updatedAt: T0 - 8 })];
  const kids = [
    side('k-queued', 'main', 'queued'), side('k-work', 'main', 'working'), side('k-wait', 'main', 'waiting'),
    side('k-fail', 'main', 'failed'), side('k-stop', 'main', 'stopped'), side('k-done', 'main', 'done'),
  ];
  const deep = side('k-work-1', 'k-work', 'working', {}, 2);
  const all = [...older, main, ...kids, deep];
  const ids = (rows: { thread: Thread }[]) => rows.map((r) => r.thread.id);

  it('puts the chat with open side threads first, them under it by state, two chats at least, and finished ones behind Show more', () => {
    const rows = listedThreads(all, 'bot_a');
    const top = rows.filter((r) => !r.hidden);
    expect(ids(top)).toEqual(['main', 'k-wait', 'k-fail', 'k-work', 'k-queued', 'k-stop', 'c1']);
    expect(top.filter((r) => r.nested).length).toBe(5);
    expect(ids(rows.filter((r) => r.hidden))).toEqual(['k-done', 'c2', 'c3', 'c4']);
    expect(ids(rows)).not.toContain('k-work-1');
  });

  it('opened, shows each finished side thread under its own chat', () => {
    expect(ids(listedThreads(all, 'bot_a', { open: true }))).toEqual(['main', 'k-wait', 'k-fail', 'k-work', 'k-queued', 'k-stop', 'k-done', 'c1', 'c2', 'c3', 'c4']);
  });

  it('keeps one that just finished in place while its check draws', () => {
    const done = all.map((t) => (t.id === 'k-work' ? { ...t, task: { ...t.task!, state: 'done' } } : t));
    expect(ids(listedThreads(done, 'bot_a').filter((r) => !r.hidden))).not.toContain('k-work');
    expect(ids(listedThreads(done, 'bot_a', { landing: new Set(['k-work']) }).filter((r) => !r.hidden))).toContain('k-work');
  });

  it('is today\'s list for a bot without side threads', () => {
    const rows = listedThreads([...older, main], 'bot_a');
    expect(ids(rows.filter((r) => !r.hidden))).toEqual(['main', 'c1', 'c2', 'c3', 'c4']);
    expect(rows.every((r) => !r.nested)).toBe(true);
  });
});

describe("a bot with a main thread: its list", () => {
  const main = chat('main');
  const kids = [
    side('k-work', 'main', 'working'), side('k-wait', 'main', 'waiting'), side('k-done', 'main', 'done', { task: { parentId: 'main', rootId: 'main', depth: 1, state: 'done', brief: '', startedAt: T0, endedAt: T0 + 500 } as Thread['task'] }),
  ];
  const deep = [side('k-work-1', 'k-work', 'working', {}, 2), side('k-work-2', 'k-work', 'done', {}, 2)];
  // chats from before the main thread: one still running, one waiting on the person, two done with
  const older = [chat('o-run', { status: 'running', lastActiveAt: T0 - 50 }), chat('o-ask', { status: 'waiting', lastActiveAt: T0 - 60 }), chat('o-1', { lastActiveAt: T0 + 400 }), chat('o-2', { lastActiveAt: T0 - 90 })];
  const all = [main, ...kids, ...deep, ...older];
  const ids = (rows: { thread: Thread }[]) => rows.map((r) => r.thread.id);

  it('never lists the main thread; what is still going on top, strongest first (then newest), each with its own under it', () => {
    const rows = listedThreads(all, 'bot_a', { main: 'main' });
    expect(ids(rows)).not.toContain('main');
    const top = rows.filter((r) => !r.hidden);
    expect(ids(top)).toEqual(['o-ask', 'k-wait', 'o-run', 'k-work', 'k-work-1']);
    expect(top.filter((r) => r.nested).map((r) => r.thread.id)).toEqual(['k-work-1']);
  });

  it('puts everything else behind Show more, latest first, and opened, in place', () => {
    const rows = listedThreads(all, 'bot_a', { main: 'main' });
    expect(ids(rows.filter((r) => r.hidden))).toEqual(['k-work-2', 'k-done', 'o-1', 'o-2']);
    expect(ids(listedThreads(all, 'bot_a', { main: 'main', open: true }))).toEqual(['o-ask', 'k-wait', 'o-run', 'k-work', 'k-work-1', 'k-work-2', 'k-done', 'o-1', 'o-2']);
  });

  it('groups the list: In progress (going), Done, and Archived (what the person archived), each one step in only under its own group', () => {
    const failed = side('k-fail', 'main', 'failed');
    const shelved = side('k-arch', 'main', 'done', { archivedAt: T0 + 900 });
    // archived, then going again: In progress
    const back = side('k-back', 'main', 'working', { archivedAt: T0 + 900 });
    const g = threadGroups(listedThreads([...all, failed, shelved, back], 'bot_a', { main: 'main', open: true }));
    expect(ids(g.progress)).toEqual(['o-ask', 'k-wait', 'k-back', 'o-run', 'k-work', 'k-work-1']);
    expect(ids(g.done).sort()).toEqual(['k-done', 'k-fail', 'k-work-2', 'o-1', 'o-2']);
    expect(ids(g.archived)).toEqual(['k-arch']);
    expect(g.progress.find((r) => r.thread.id === 'k-work-1')!.nested).toBe(true);
    expect(g.done.find((r) => r.thread.id === 'k-work-2')!.nested).toBe(false);
     // one that just finished stays in In progress while its check draws
    expect(ids(threadGroups(listedThreads(all, 'bot_a', { main: 'main', open: true }), new Set(['k-done'])).progress)).toContain('k-done');
  });

  it('opens the bot on its main thread in the roster', () => {
    const bot = BotSchema.parse({ id: 'bot_a', slug: 'a', name: 'A', providerId: 'claude-code', workspace: '/w', createdAt: T0, updatedAt: T0, mainThreadId: 'main' });
    const [row] = buildRoster([bot], all, { unread: {}, waiting: new Set() });
    expect(row!.chat?.id).toBe('main');
  });
});

describe('roster and Home', () => {
  it("never previews a side thread's words on the bot's row, but its attention counts", () => {
    const main = chat('main', { lastMessagePreview: 'On it.' });
    const s = side('s', 'main', 'waiting', { status: 'waiting', lastMessagePreview: 'Need the OTP', updatedAt: T0 + 99_999 });
    const bot = BotSchema.parse({ id: 'bot_a', slug: 'a', name: 'A', providerId: 'claude-code', workspace: '/w', createdAt: T0, updatedAt: T0 });
    const [row] = buildRoster([bot], [main, s], { unread: {}, waiting: new Set() });
    expect(row!.latest?.id).toBe('main');
    expect(row!.presence).toBe('needs-you');
  });

  it("marks a bot with a main thread unread only for its main thread, never for its threads' replies", () => {
    const main = chat('main');
    const s = side('s', 'main', 'done');
    const older = chat('older');
    const bot = BotSchema.parse({ id: 'bot_a', slug: 'a', name: 'A', providerId: 'claude-code', workspace: '/w', createdAt: T0, updatedAt: T0, mainThreadId: 'main' });
    expect(buildRoster([bot], [main, s, older], { unread: { s: 'm1', older: true }, waiting: new Set() })[0]!.unread).toBe(false);
    expect(buildRoster([bot], [main, s, older], { unread: { main: 'm2' }, waiting: new Set() })[0]!.unread).toBe(true);
    // a bot from before main threads: any of its chats
    expect(buildRoster([{ ...bot, mainThreadId: undefined }], [main, older], { unread: { older: true }, waiting: new Set() })[0]!.unread).toBe(true);
  });

  it("lists a side thread on Home only while it needs the person", () => {
    const now = T0 + 60_000;
    const waiting = side('w', 'main', 'waiting', { status: 'waiting', lastMessagePreview: 'x', updatedAt: now - 1000 });
    const finished = side('f', 'main', 'done', { lastMessagePreview: 'done', updatedAt: now - 1000 });
    const items = todayItems({ threads: [waiting, finished], routines: [], waiting: new Set(), now });
    expect(items.map((x) => x.threadId)).toEqual(['w']);
  });
});

describe('the thread lines a chat draws', () => {
  const going = side('l-go', 'main', 'working');
  const ended = side('l-end', 'main', 'done');
  const failed = side('l-fail', 'main', 'failed');
  const started = (ids: string[]) => ({ parts: [{ type: 'system', text: 'Started', started: { threadIds: ids } }] });

  it('never draws a report: its agent answers in its own words', () => {
    expect(hiddenThreadLine({ parts: [{ type: 'system', text: 'Done', task: { threadId: 'l-end' } }] }, [ended])).toBe(true);
    expect(hiddenThreadLine({ parts: [{ type: 'text', text: 'Hi' }] }, [ended])).toBe(false);
  });

  it('keeps a Started line while one of its threads still goes, and drops it once none does', () => {
    expect(hiddenThreadLine(started(['l-go', 'l-end']), [going, ended])).toBe(false);
    expect(hiddenThreadLine(started(['l-end', 'l-fail']), [ended, failed])).toBe(true);
    // its threads gone (deleted): nothing left to show
    expect(hiddenThreadLine(started(['l-gone']), [going])).toBe(true);
  });
});

describe('what the agents are told', () => {
  it('guides a chat, and a side thread on how to finish', () => {
    const g = renderThreadsGuide({ depthLeft: 2, atOnce: 3, perTask: 20, side: false });
    expect(g).toContain('never use a subagent, background agent or task tool of your own');
    expect(g).toContain('start_thread');
    expect(g).toContain('wait_threads');
    expect(g).toContain('2 levels deeper');
    expect(g).not.toContain('report_to_parent');
    // the main thread splits a big job on its own, and keeps one-step asks
    expect(g).toContain("Don't wait to be asked for threads");
    expect(g).toContain('two or more parts that can be worked on apart');
    expect(g).toContain('Do it yourself, right there, when it is one step');
    expect(g).not.toContain('answer them there');
    const s = renderThreadsGuide({ depthLeft: 0, atOnce: 3, perTask: 20, side: true });
    expect(s).toContain('report_to_parent');
    expect(s).toContain("can't start side threads");
  });

  it('briefs a side thread and prompts it on', () => {
    const b = renderTaskBrief({ title: 'Vendors', brief: '  List them.  ', from: 'October GST', depthLeft: 1, maxTurns: 30 });
    expect(b).toContain('# Vendors');
    expect(b).toContain('"October GST"');
    expect(b.endsWith('List them.')).toBe(true);
    expect(b).toBe(`${taskBriefPreface({ title: 'Vendors', from: 'October GST', depthLeft: 1, maxTurns: 30 })}\nList them.`);
    expect(taskContinuePrompt({ turns: 3, maxTurns: 30, quiet: 1 })).toContain('turn 4 of 30');
    expect(taskContinuePrompt({ turns: 3, maxTurns: 30, quiet: 2 })).toContain('without a report');
    expect(taskContinuePrompt({ turns: 29, maxTurns: 30, quiet: 0 })).toContain('Only 1 turn left');
  });

  it('wakes the parent with every report, and says what to do next', () => {
    const r = renderReports([
      { threadId: 's1', title: 'Vendors', status: 'done', summary: '23 vendors.', files: ['gst/vendors.csv'], agent: 'Codex', model: 'GPT-6.2', tookMs: 360_000 },
      { threadId: 's2', title: 'Bank', status: 'failed', summary: 'OTP needed.' },
    ], { live: 2 });
    expect(r).toContain('## Vendors [done] (Codex GPT-6.2 · 6m)');
    expect(r).toContain('thread_id: s2');
    expect(r).toContain('Files: gst/vendors.csv');
    expect(r).toContain('2 side threads are still going');
    expect(renderReports([{ threadId: 's', title: 'x', status: 'done', summary: 'y' }], { live: 0, again: true })).toContain('again after a restart');
    expect(renderReports([{ threadId: 's', title: 'x', status: 'done', summary: 'y' }], { live: 0 })).toContain('Give the person the result');
  });
});

describe("a side thread's line in the lists", () => {
  const withTask = (state: string, task: Record<string, unknown>, o: Partial<Thread> = {}) => {
    const t = side('s', 'main', state, o);
    return ThreadSchema.parse({ ...t, task: { ...t.task, ...task } });
  };
  const report = (status: string, summary: string) => ({ report: { status, summary, at: T0 } });

  it('shows the report once it reported: the summary, why it failed, or its question', () => {
    expect(sidePreview(withTask('done', { brief: 'Find the invoices', ...report('done', 'Found **12** invoices\nin March') }))).toBe('Found 12 invoices in March');
    expect(sidePreview(withTask('failed', report('failed', 'The site asked for a login')))).toBe('The site asked for a login');
    expect(sidePreview(withTask('stopped', report('stopped', 'Stopped by you')))).toBe('Stopped by you');
    expect(sidePreview(withTask('blocked', report('question', 'Which account?')))).toBe('Which account?');
  });

  it('shows what it is doing while it works: the live step, else the last thing it said, else what it was asked', () => {
    const working = withTask('working', { brief: '## Task\nFind the March invoices' }, { lastMessagePreview: 'Found 31 in **Gmail**' });
    expect(sidePreview(working, 'Reading invoices.csv')).toBe('Reading invoices.csv');
    expect(sidePreview(working)).toBe('Found 31 in Gmail');
    expect(sidePreview(withTask('working', { brief: '## Task\nFind the March invoices\nfrom Gmail' }))).toBe('Find the March invoices');
    // its first message from before the chat showed the brief alone: never the agent's preface
    expect(sidePreview(withTask('working', { brief: 'Compare Linux distros' }, { lastMessagePreview: '(A side thread, started by "Sprout". You have up to 15 turns; finish with report_to_parent.) # Distros Compare Linux distros' }))).toBe('Compare Linux distros');
    // a report from before a retry is not what it is doing now
    expect(sidePreview(withTask('working', { brief: 'Try again', ...report('failed', 'old') }))).toBe('Try again');
    expect(sidePreview(withTask('queued', { brief: 'Wait for a slot' }))).toBe('Wait for a slot');
  });

  it('falls back to its last message, and is empty for a chat', () => {
    expect(sidePreview(withTask('done', { brief: 'Asked' }, { lastMessagePreview: 'Done, see above' }))).toBe('Done, see above');
    expect(sidePreview(withTask('done', { brief: 'Asked' }))).toBe('Asked');
    expect(sidePreview(chat('c', { lastMessagePreview: 'hi' }))).toBe('');
  });
});
