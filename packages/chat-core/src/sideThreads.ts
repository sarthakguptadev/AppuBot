/**
 * Side threads (protocol `ThreadTask`): a chat of a bot starts chats of the same bot for parts of a task, each on the
 * agent and model it picks, working on its own until it reports back to the thread that started it, which AppuBot then
 * wakes. Shared by the desktop core (the prompts), the desktop's sidebar and chat, and the phone: where a side thread
 * stands, the strongest state under it, how an open bot lists its threads, and what the agents are told.
 */
import { TASK_STATES, botThreads, shownPreview, stripMarkdown, type TaskState, type Thread, type ThreadTask } from '@appubot/protocol';

type WithTask = { task?: Pick<ThreadTask, 'state'> & Partial<ThreadTask> };

/** A side thread: one a chat (or another side thread) started. */
export const isSideThread = (t: WithTask | undefined): boolean => !!t?.task;

/** Where a side thread stands; a state a later version added reads as `working`. Undefined for a chat. */
export function taskState(t: WithTask | undefined): TaskState | undefined {
  const s = t?.task?.state;
  if (s === undefined) return undefined;
  return (TASK_STATES as readonly string[]).includes(s) ? (s as TaskState) : 'working';
}

/** still going: holds a slot or waits for someone */
export const LIVE_TASK_STATES: readonly TaskState[] = ['queued', 'working', 'waiting', 'blocked'];
export const isLiveState = (s: TaskState | undefined): boolean => !!s && LIVE_TASK_STATES.includes(s);
/** a side thread that is still going */
export const isLiveTask = (t: WithTask | undefined): boolean => isLiveState(taskState(t));

/** shown on top in the lists: anything but done (failed and stopped stay in sight until someone acts on them) */
export const isOpenTask = (t: WithTask | undefined): boolean => { const s = taskState(t); return !!s && s !== 'done'; };

/** The thread status that goes with a task state (what apps that read only `Thread.status` show). */
export function threadStatusOf(s: TaskState): Thread['status'] {
  return s === 'working' ? 'running' : s === 'waiting' ? 'waiting' : s === 'failed' ? 'error' : 'idle';
}

/** States strongest first: what a row stands for when it holds several (waiting on you beats failed beats working…). */
export const TASK_STATE_ORDER: readonly TaskState[] = ['waiting', 'failed', 'blocked', 'working', 'queued', 'stopped', 'done'];
const rank = (s: TaskState): number => TASK_STATE_ORDER.indexOf(s);

/** The side threads `id` started. */
export function childrenOf<T extends Pick<Thread, 'id'> & WithTask>(all: readonly T[], id: string): T[] {
  return all.filter((t) => t.task?.parentId === id);
}

/** Every side thread under `id`, at any depth, parents before their own (each once, whatever loops the data has). */
export function treeOf<T extends Pick<Thread, 'id'> & WithTask>(all: readonly T[], id: string): T[] {
  const out: T[] = [];
  const seen = new Set<string>([id]);
  for (let i = -1; i < out.length; i++) {
    const at = i < 0 ? id : out[i]!.id;
    for (const c of all) if (c.task?.parentId === at && !seen.has(c.id)) { seen.add(c.id); out.push(c); }
  }
  return out;
}

/** The strongest state of a side thread and everything under it (its own, for a thread with nothing under it). */
export function rollUpState<T extends Pick<Thread, 'id'> & WithTask>(t: T, all: readonly T[]): TaskState | undefined {
  let best = taskState(t);
  if (!best) return undefined;
  for (const c of treeOf(all, t.id)) {
    const s = taskState(c);
    if (s && s !== 'done' && rank(s) < rank(best)) best = s;
  }
  return best;
}

/** How many side threads under `id` (at any depth) are still going. */
export function liveUnder<T extends Pick<Thread, 'id'> & WithTask>(all: readonly T[], id: string): number {
  return treeOf(all, id).filter(isLiveTask).length;
}

/** One row of an open bot's list: a chat, or a side thread one step in under its chat. */
export interface ListedThread<T> {
  thread: T;
  /** a side thread, drawn one step in under the chat that started it */
  nested: boolean;
  /** behind "Show N more" until the list is opened in full */
  hidden: boolean;
}

/**
 * An open bot's threads in the sidebar (the phone's threads sheet the same): each chat followed by its side threads
 * that aren't done (waiting on you, failed, blocked, working, queued, stopped; then newest first), a chat with live side threads
 * always on top, then the next of its chats up to `shown` rows in all. Behind "Show N more": finished side threads
 * (under their own chat once opened) and the older chats. Only a chat's own side threads have rows: deeper ones count
 * on their parent's row (`liveUnder`, `rollUpState`). `landing`: side threads that just finished, kept in place a
 * moment while their check draws. `open`: the whole list in tree order; else the rows on top, then the rest.
 */
export function listedThreads<T extends Thread>(
  all: readonly T[],
  botId: string,
  o: { shown?: number; landing?: ReadonlySet<string>; open?: boolean; main?: string } = {},
): ListedThread<T>[] {
  if (o.main) return mainsThreads(all, botId, o.main, o);
  const landing = o.landing ?? new Set<string>();
  const shown = o.shown ?? 5;
  const byId = new Map(all.map((t) => [t.id, t]));
  const mine = botThreads(all, botId).filter((t) => !t.task || !byId.get(t.task.parentId)?.task);
  const live = (t: T): boolean => isOpenTask(t) || landing.has(t.id);
  const kids = new Map<string, T[]>();
  for (const t of mine) if (t.task) kids.set(t.task.parentId, [...(kids.get(t.task.parentId) ?? []), t]);
  const chats = mine.filter((t) => !t.task);
  const busy = chats.filter((c) => (kids.get(c.id) ?? []).some(live));
  const ordered = [...busy, ...chats.filter((c) => !busy.includes(c))];
  const liveCount = mine.filter((t) => t.task && live(t)).length;
  const topChats = Math.max(busy.length, shown - liveCount, Math.min(2, chats.length));
  const order = (t: T): number => (landing.has(t.id) ? rank('working') : rank(taskState(t) ?? 'working'));
  const out: ListedThread<T>[] = [];
  ordered.forEach((c, i) => {
    const top = i < topChats;
    out.push({ thread: c, nested: false, hidden: !top });
    const own = kids.get(c.id) ?? [];
    for (const k of own.filter(live).sort((a, b) => order(a) - order(b) || b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1))) out.push({ thread: k, nested: true, hidden: !top });
    for (const k of own.filter((x) => !live(x))) out.push({ thread: k, nested: true, hidden: true });
  });
  // a side thread whose chat isn't listed (gone, or another bot's): at the end, behind Show more
  for (const t of mine) if (t.task && !out.some((r) => r.thread.id === t.id)) out.push({ thread: t, nested: false, hidden: !live(t) });
  return o.open ? out : [...out.filter((r) => !r.hidden), ...out.filter((r) => r.hidden)];
}

/**
 * A bot with a main thread (`Bot.mainThreadId`): its threads, never the main thread itself. The threads main started
 * and any other chat of the bot (one from before main, a channel's, one an older app made) are rows of their own, each
 * followed one step in by its side threads that aren't done. Still going on top (a side thread that isn't done, a chat
 * running or waiting on someone), strongest state first, then newest; behind "Show N more" everything else, latest
 * first, with its finished side threads under it once opened.
 */
function mainsThreads<T extends Thread>(all: readonly T[], botId: string, main: string, o: { landing?: ReadonlySet<string>; open?: boolean }): ListedThread<T>[] {
  const landing = o.landing ?? new Set<string>();
  const byId = new Map(all.map((t) => [t.id, t]));
  const mine = botThreads(all, botId).filter((t) => t.id !== main);
  const top = (t: T): boolean => !t.task || t.task.parentId === main || !byId.has(t.task.parentId) || byId.get(t.task.parentId)!.botId !== botId;
  const rows = mine.filter(top);
  const state = (t: T): TaskState | undefined => (landing.has(t.id) ? 'working' : t.task ? taskState(t) : t.status === 'waiting' ? 'waiting' : t.status === 'running' ? 'working' : undefined);
  const live = (t: T): boolean => landing.has(t.id) || (t.task ? isOpenTask(t) : t.status === 'waiting' || t.status === 'running');
  const when = (t: T): number => t.task?.endedAt ?? (t.lastActiveAt || t.updatedAt || t.createdAt);
  const on = rows.filter(live).sort((a, b) => rank(state(a) ?? 'working') - rank(state(b) ?? 'working') || b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1));
  const off = rows.filter((t) => !live(t)).sort((a, b) => when(b) - when(a));
  const out: ListedThread<T>[] = [];
  for (const [list, hidden] of [[on, false], [off, true]] as const) {
    for (const r of list) {
      out.push({ thread: r, nested: false, hidden });
      const own = mine.filter((k) => k.task?.parentId === r.id);
      for (const k of own.filter((x) => isOpenTask(x) || landing.has(x.id))) out.push({ thread: k, nested: true, hidden });
      for (const k of own.filter((x) => !isOpenTask(x) && !landing.has(x.id))) out.push({ thread: k, nested: true, hidden: true });
    }
  }
  return o.open ? out : [...out.filter((r) => !r.hidden), ...out.filter((r) => r.hidden)];
}

/** Going: a side thread still at work or waiting on someone, or a chat running or waiting on someone. */
export const isGoing = (t: WithTask & Pick<Thread, 'status'>): boolean => (t.task ? isLiveTask(t) : t.status === 'running' || t.status === 'waiting');

export type ThreadGroup = 'progress' | 'done' | 'archived';
/** The groups in their order, each with its name. */
export const THREAD_GROUPS: readonly (readonly [ThreadGroup, 'chat.threads.inProgress' | 'chat.threads.done' | 'chat.threads.archived'])[] = [
  ['progress', 'chat.threads.inProgress'], ['done', 'chat.threads.done'], ['archived', 'chat.threads.archived'],
];
/** How the groups show each time the list does (never kept): In progress open, the others closed. */
export const THREAD_GROUPS_OPEN: Readonly<Record<ThreadGroup, boolean>> = { progress: true, done: false, archived: false };

/**
 * The Threads tab's groups (the phone's sheet the same), each in the list's order: In progress (going, `isGoing`),
 * Done (finished, stopped or failed) and Archived (what the person archived once it was done). A row sits one step in
 * only under a row of its own group. `landing`: side threads that just finished, kept in In progress a moment while their
 * check draws.
 */
export function threadGroups<T extends Thread>(rows: readonly ListedThread<T>[], landing?: ReadonlySet<string>): Record<ThreadGroup, ListedThread<T>[]> {
  const groupOf = (t: T): ThreadGroup => (isGoing(t) || landing?.has(t.id) ? 'progress' : t.archivedAt ? 'archived' : 'done');
  const out: Record<ThreadGroup, ListedThread<T>[]> = { progress: [], done: [], archived: [] };
  const where = new Map(rows.map((r) => [r.thread.id, groupOf(r.thread)]));
  for (const r of rows) {
    const g = where.get(r.thread.id)!;
    out[g].push({ ...r, nested: r.nested && where.get(r.thread.task?.parentId ?? '') === g });
  }
  return out;
}

type Line = { parts: readonly { type: string; text?: string; task?: unknown; started?: { threadIds: readonly string[] } }[] };

/** A side thread's report in the chat that started it (a system part's `task`): its agent reads it and answers in its own words. */
export const isReportLine = (m: Line): boolean => m.parts.length > 0 && m.parts.every((p) => p.type === 'system' && !!p.task);

/** The threads a Started line names (a system part's `started`). */
export const startedIds = (m: Line): readonly string[] | undefined => (m.parts.length === 1 && m.parts[0]!.type === 'system' ? m.parts[0]!.started?.threadIds : undefined);

/**
 * A line of a chat the apps don't draw: a side thread's report, and a Started line once none of its threads is still
 * going (it leaves the chat then; one with a thread still going stays, live).
 */
export function hiddenThreadLine(m: Line, all: readonly (Pick<Thread, 'id'> & WithTask)[]): boolean {
  if (isReportLine(m)) return true;
  const ids = startedIds(m);
  return !!ids && !ids.some((id) => isLiveTask(all.find((x) => x.id === id)));
}

const oneLine = (s: string | undefined): string => (s ? stripMarkdown(s).replace(/\s+/g, ' ').trim() : '');

/** A brief's first real line: the first that says something (a heading only names a section), in plain words. */
const briefLine = (brief: string): string => {
  const lines = brief.split('\n').filter((l) => l.trim());
  return oneLine(lines.find((l) => !/^\s*#/.test(l)) ?? lines[0]);
};

/**
 * A side thread's second line in the lists, the words its report card shows: once it reported (done, failed and why,
 * stopped, or a question for the thread that started it), its summary; while it works, what it is doing (`step`, the
 * live step when its turn is loaded), else the last thing it said, else what it was asked. Empty for a chat.
 */
export function sidePreview(t: WithTask & { lastMessagePreview?: string }, step?: string): string {
  if (!t.task) return '';
  const s = taskState(t);
  const live = isLiveState(s);
  const report = (!live || s === 'blocked') && t.task.report ? oneLine(t.task.report.summary) : '';
  if (report) return report;
  // a side thread whose first message still carries its agent's preface (one started before the chat showed the brief alone)
  const said = shownPreview(t.lastMessagePreview);
  return (live && step) || (said.startsWith(BRIEF_PREFACE) ? '' : oneLine(said)) || briefLine(t.task.brief ?? '');
}

/* ------------------------------------------------------------------ what the agents are told */

/**
 * The first line of "How you work" in the instructions of a bot with side threads on: whether to split an ask is the
 * first thing it decides, ahead of the guide's details further down.
 */
export const THREADS_FIRST_RULE = '- You lead a team of side threads (see "Your main thread" below). Before you start on an ask, decide who does it: a one-step ask you do yourself; a job with two or more parts that can be worked on apart (choosing between several options, a plan with several parts, a set of pieces to make), or one that takes many steps, you hand to side threads with start_thread, without being asked, even when you could write it all from what you know. In a side thread, do your brief yourself.';

/** What every session of a bot with side threads on is told about them (with its instructions). */
export function renderThreadsGuide(o: { depthLeft: number; atOnce: number; perTask: number; side: boolean }): string {
  const lines = [
    '## Side threads',
    'You can hand parts of a job to side threads: chats of your own that work on their own, in parallel, and report back to you. The person sees each one and can watch, steer and stop it.',
    '- Start one with start_thread: a short title and a brief that stands on its own (the side thread sees nothing of this chat). Pick its agent and model with list_agents in mind: a quick lookup needs a small model, hard work a strong one, and an agent near its plan limit is best left alone.',
    '- After starting side threads, call wait_threads and end your turn. AppuBot wakes you with each report (or when all are in, with until "all"); never poll in a loop.',
    '- list_threads and read_thread show where they stand; message_thread steers one, update_thread changes its model, stop_thread stops one and everything under it.',
    `- At most ${o.atOnce} run at once (more wait their turn) and ${o.perTask} in a task. ${o.depthLeft > 0 ? `Side threads you start can go ${o.depthLeft} level${o.depthLeft === 1 ? '' : 's'} deeper.` : 'You can\'t start side threads from here: do the work yourself.'}`,
    '- Side threads are your only way to run work in parallel: never use a subagent, background agent or task tool of your own. Searching or reading many things at once inside your own turn is not a side thread either: the person sees none of it and the chat is busy until you end.',
    '- Approvals and questions in a side thread go to the person, never to you. Tell the person what you are doing in a line, and give them the result when everything is in.',
    '- A group room\'s chat or a channel\'s chat has none of these tools: do the work yourself there.',
  ];
  lines.push(
    '',
    '## Your main thread',
    'The person talks to you in your main thread: one chat that stays, named after you. There, and in any other chat of yours that has start_thread, you lead, like a lead with a team: you take each ask, hand the work to side threads, follow them, and bring the person the result. In a side thread, work on its brief instead.',
    '- Decide at the start of each ask, before you search, read or write anything for it: do it yourself, or start side threads. Don\'t wait to be asked for threads or for parallel work.',
    '- Start side threads when the job has two or more parts that can be worked on apart (several options, places, products, people or pieces to look into or make, each with work of its own), or when it will take many steps or more than a few minutes. One thread per part; one thread for a long job that has no clear parts. This holds even when it is asked as one question and even when you could write it all from what you already know: a plan, a choice between several options or a set of pieces is a big job, and a thread can check current facts and do its part properly.',
    '- Do it yourself, right there, when it is one step: a fact, a quick calculation, one lookup, a short rewrite or reply, or a small follow-up on work already done. Also when the person asks you to do it yourself.',
    '- Each brief says the goal, what done looks like, where to save results and anything it must not do. Your one line before a big job is what you started; then call wait_threads and end your turn.',
    '- Follow them: when a report or a question comes, answer it, steer with message_thread, stop what is no longer needed, start what is missing.',
    '- When the work is in, merge it and give the person the answer, result first and short. Never relay status noise: no "still working", no step-by-step updates, no repeating what a report card already shows.',
    '- The person can open any thread and talk to it directly; you hear from it again when it reports.',
    '- Chats the person had with you before the main thread are kept: read_bot_history reads them when the person refers to one.',
    '- A routine\'s run comes to you as a message: do it (with threads when it is big), and when nothing needs the person, say so in a few words.',
  );
  if (o.side) {
    lines.push(
      '',
      '## You are a side thread',
      '- Work on your brief by yourself. When it is done, call report_to_parent with status "done" and a summary the thread that started you can act on (what you found or made, where files are). Then end your turn.',
      '- If you can\'t finish, call report_to_parent with status "failed" and why, or "blocked" with exactly what you need.',
      '- If you need a decision from the thread that started you, call ask_parent and end your turn; its answer comes as your next message.',
    );
  }
  return lines.join('\n');
}

const BRIEF_PREFACE = '(A side thread, started by';

/** What a side thread's agent reads first: where it comes from and how to finish, then its brief. */
export function renderTaskBrief(o: { title: string; brief: string; from: string; depthLeft: number; maxTurns: number }): string {
  return `${taskBriefPreface(o)}\n${o.brief.trim()}`;
}

/** How a side thread's brief opens for its agent; the chat shows the brief alone (the message's agent-only preface). */
export function taskBriefPreface(o: { title: string; from: string; depthLeft: number; maxTurns: number }): string {
  return [
    `${BRIEF_PREFACE} "${o.from}". You have up to ${o.maxTurns} turns; finish with report_to_parent.${o.depthLeft > 0 ? '' : ' Do this work yourself: no side threads from here.'})`,
    '',
    `# ${o.title}`,
    '',
  ].join('\n');
}

/**
 * What a side thread is told after a turn that ended without a report (a hidden prompt, like a goal's). `quiet`: how
 * many turns in a row have ended without a report.
 */
export function taskContinuePrompt(o: { turns: number; maxTurns: number; quiet: number }): string {
  const left = o.maxTurns - o.turns;
  return [
    `(Side thread, turn ${o.turns + 1} of ${o.maxTurns}: nobody wrote this, AppuBot sends it while your task is open.)`,
    o.quiet >= 2
      ? 'You have ended turns without a report. If the work is done, call report_to_parent with status "done" now; if you can\'t go on, report "failed" or "blocked" with why.'
      : 'Carry on with your brief. When it is done, call report_to_parent with status "done" and a summary.',
    left <= 2 ? `Only ${left} turn${left === 1 ? '' : 's'} left: wrap up and report.` : '',
  ].filter(Boolean).join('\n');
}

/** One report as the thread that started the side thread reads it when it is woken. */
export interface ReportForParent {
  threadId: string;
  title: string;
  status: string;
  summary: string;
  files?: readonly string[];
  agent?: string;
  model?: string;
  tookMs?: number;
}

/** The prompt that wakes a thread with its side threads' reports (a turn of AppuBot's own; never shown as a message). */
export function renderReports(reports: readonly ReportForParent[], o: { live: number; again?: boolean }): string {
  const head = `(Side thread report${reports.length === 1 ? '' : 's'}: nobody wrote this, AppuBot sends it when side threads report${o.again ? ', again after a restart: you may have seen some of these already' : ''}.)`;
  const body = reports.map((r) => {
    const took = r.tookMs ? ` · ${Math.max(1, Math.round(r.tookMs / 60_000))}m` : '';
    const on = [r.agent, r.model].filter(Boolean).join(' ');
    const files = r.files?.length ? `\nFiles: ${r.files.join(', ')}` : '';
    return `## ${r.title} [${r.status}]${on ? ` (${on}${took})` : took}\nthread_id: ${r.threadId}\n${r.summary.trim()}${files}`;
  });
  const tail = o.live > 0
    ? `${o.live} side thread${o.live === 1 ? ' is' : 's are'} still going. Act on these reports (start, steer or stop side threads), then call wait_threads and end your turn.`
    : 'Every side thread has ended. Give the person the result.';
  return [head, '', ...body, '', tail].join('\n');
}
