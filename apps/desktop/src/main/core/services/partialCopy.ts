/**
 * One person's part of a computer several people use, for "Download everything" (`cloudExport.ts`) and a backup's
 * download (`backup.ts`): the bots they may use with their folders, chats, files and the rest, by the rules every list
 * keeps to (memberAccess.ts). What isn't known to be theirs or everyone's stays out: a folder of no bot, a file of the
 * data folder that isn't listed here, and the search indexes, which AppuBot makes again.
 */
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { Bot, Channel, Dashboard, Group, LibraryFolder, Messenger, Routine, Thread, Workflow, WorkflowFolders, WorkflowPlace, WorkflowRun } from '@appubot/protocol';
import { ABOUT_FILE } from '@appubot/chat-core';
import type { CoreCtx } from '../context';
import { mayUse, seesCard, seesChat, seesFile, seesGroup, seesRun, seesWorkflow, workflowFoldersFor, type Caller } from '../memberAccess';
import type { FileRecord } from '../store';
import { BOTS_PAST_FILE, asBotsPast } from './botPast';

/** what a copy takes: a file of the bots' folder or of the data folder, by its path in it, as it is, not at all, or as `text` */
export interface PartialCopy {
  /** the note on who the user is (`ABOUT_FILE`) is the computer's own account's */
  bots(rel: string): boolean;
  data(rel: string): boolean | { text: string };
}

/** files of the data folder about the computer and nobody's bots */
const EVERYONES = new Set(['settings.json', 'providers.json', 'characters.json']);

const list = <T>(v: unknown): T[] => (Array.isArray(v) ? v as T[] : []);
const map = <T>(v: unknown): Record<string, T> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, T> : {});
const pick = <T>(v: Record<string, T>, keep: (id: string, x: T) => boolean): Record<string, T> => Object.fromEntries(Object.entries(v).filter(([id, x]) => keep(id, x)));

/** The part of the data in `dataDir` (this computer's, or a backup's as it was unpacked) that `caller` may have. */
export function partialCopy(ctx: CoreCtx, dataDir: string, caller: Caller): PartialCopy {
  const read = (name: string): unknown => {
    const p = join(dataDir, name);
    if (!existsSync(p)) return undefined;
    try { return JSON.parse(readFileSync(p, 'utf8')) as unknown; } catch { return undefined; }
  };
  const bots = list<Bot>(read('bots.json'));
  const past = asBotsPast(read(BOTS_PAST_FILE));
  const threads = list<Thread>(read('threads.json'));
  const groups = list<Group>(read('groups.json'));
  const workflows = list<Workflow>(read('workflows.json'));
  const runs = list<WorkflowRun>(read('workflow-runs.json'));
  const people = map<string>(read('workflow-people.json'));
  const files = list<FileRecord>(read('files.json'));
  const byId = <T extends { id: string }>(l: T[]) => { const m = new Map(l.map((x) => [x.id, x])); return (id: string) => m.get(id); };
  const botOf = byId(bots);
  const threadOf = byId(threads);
  const runOf = byId(runs);
  const fileOf = byId(files);
  const groupOf = byId(groups);
  const workflowOf = byId(workflows);
  // the rules, reading the copy's own records in place of the services'
  const at = {
    deps: ctx.deps,
    s: {
      system: ctx.s.system, devices: ctx.s.devices,
      bots: { list: () => bots, get: botOf },
      past: { bot: (id: string) => past.bots[id], inGroup: (id: string) => past.groups[id] ?? [] },
      threads: { get: threadOf }, groups: { list: () => groups },
      workflows: { list: () => workflows, findRun: runOf, whose: (id: string) => people[id] },
    },
  } as unknown as CoreCtx;
  const bot = (id: string | undefined): boolean => { const b = id ? botOf(id) : undefined; return !!b && mayUse(b, caller); };
  const chat = (id: string | undefined): boolean => { const t = id ? threadOf(id) : undefined; return !!t && seesChat(at, t, caller); };
  const group = (id: string): boolean => { const g = groupOf(id); return !!g && seesGroup(at, g, caller); };
  const workflow = (id: string): boolean => { const w = workflowOf(id); return !!w && seesWorkflow(at, w, caller); };
  const run = (r: WorkflowRun | undefined): boolean => !!r && workflow(r.workflowId) && seesRun(at, r, caller);
  const file = (f: FileRecord | undefined): boolean => !!f && !!f.threadId && seesFile(at, f, caller);
  const folders = new Set(bots.filter((b) => mayUse(b, caller)).map((b) => basename(b.workspace)));

  const parts: Record<string, (v: unknown) => unknown> = {
    'bots.json': () => bots.filter((b) => mayUse(b, caller)),
    'threads.json': () => threads.filter((t) => seesChat(at, t, caller)),
    'groups.json': () => groups.filter((g) => seesGroup(at, g, caller)),
    'files.json': () => files.filter((f) => file(f)),
    'routines.json': (v) => list<Routine>(v).filter((r) => bot(r.botId)),
    'routine-runs.json': (v) => list<{ botId: string }>(v).filter((r) => bot(r.botId)),
    'channels.json': (v) => list<Channel>(v).filter((c) => bot(c.botId)),
    'workflows.json': () => workflows.filter((w) => workflow(w.id)),
    'workflow-runs.json': () => runs.filter((r) => run(r)),
    'workflow-versions.json': (v) => list<{ workflowId: string; nodes?: Workflow['nodes'] }>(v).filter((x) => workflow(x.workflowId) && seesWorkflow(at, { id: x.workflowId, nodes: x.nodes ?? [] }, caller)),
    'workflow-chats.json': (v) => pick(map(v), workflow),
    'workflow-people.json': () => pick(people, (id) => workflow(id) || run(runOf(id))),
    'workflow-folders.json': (v) => workflowFoldersFor(at, { ...map(v), folders: list(map(v).folders), placement: map(map(v).placement) } as WorkflowFolders, caller),
    'workflow-places.json': (v) => {
      const via = new Map([...list<Channel>(read('channels.json')), ...list<Messenger>(read('messengers.json'))].map((c) => [c.id, c.botId]));
      return list<WorkflowPlace>(v).filter((p) => bot(via.get(p.via)));
    },
    'dashboard.json': (v) => {
      const d = map<unknown>(v);
      const cards = list<Dashboard['cards'][number]>(d.cards).filter((c) => seesCard(at, c, caller));
      const kept = new Set(cards.map((c) => c.id));
      return { ...d, cards, allowed: pick(map(d.allowed), (id) => kept.has(id)), allowedNetwork: pick(map(d.allowedNetwork), (id) => kept.has(id)) };
    },
    'library-folders.json': (v) => {
      const d = map<unknown>(v);
      const kept = list<LibraryFolder>(d.folders).filter((f) => bot(f.botId));
      const ids = new Set(kept.map((f) => f.id));
      return { ...d, folders: kept, placed: pick(map<string>(d.placed), (_k, f) => ids.has(f)) };
    },
    'usage-sessions.json': (v) => ({ ...map(v), sessions: pick(map<[string, number]>(map(v).sessions), (_s, x) => Array.isArray(x) && chat(x[0])) }),
  };

  return {
    bots: (rel) => (rel.includes('/') ? folders.has(rel.split('/')[0]!) : rel === ABOUT_FILE && caller.account === true),
    data: (rel) => {
      const [top, ...rest] = rel.split('/');
      if (!rest.length) {
        const part = Object.prototype.hasOwnProperty.call(parts, rel) ? parts[rel] : undefined;
        return part ? { text: JSON.stringify(part(read(rel)), null, 2) } : EVERYONES.has(rel);
      }
      const name = rest[0]!;
      // `threads/<id>.json` and its archive folder, `groups/<id>.json` and `groups/<id>.<thread>.json`, `files/<id>/…`
      if (top === 'threads') return chat(name.split('.')[0]);
      if (top === 'groups') return group(name.split('.')[0]!);
      if (top === 'files') return file(fileOf(name));
      if (top === 'memory-backups') return bot(name);
      return top === 'character-photos';
    },
  };
}
