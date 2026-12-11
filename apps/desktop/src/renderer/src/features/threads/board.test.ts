import { describe, expect, it } from 'vitest';
import { ThreadSchema, type Thread } from '@appubot/protocol';
import { ARCHIVED_SHOWN, START_TITLE_MAX, boardRows, filesTitle, splitFileLines, statusTone, startTitle } from './board';
import { pendingThread } from './starts';

const side = (id: string, state: string, at: number, more: Partial<Thread> = {}): Thread => ThreadSchema.parse({
  id, botId: more.botId ?? 'b1', title: id, providerId: 'codex', cwd: '/', createdAt: at, updatedAt: at,
  task: { parentId: 'main', rootId: 'main', depth: 1, state, by: 'person', startedAt: at },
  ...more,
});
const chat = (id: string, at: number): Thread => ThreadSchema.parse({ id, botId: 'b1', title: id, providerId: 'codex', cwd: '/', createdAt: at, updatedAt: at });
const ids = (g: { rows: { thread: Thread }[] }) => g.rows.map((r) => r.thread.id);

describe('the Threads board', () => {
  it('groups side threads by what each needs, in a fixed order, and leaves out chats and empty groups', () => {
    const groups = boardRows([
      chat('c', 1),
      side('w', 'working', 5), side('b', 'blocked', 6), side('q', 'queued', 4),
      side('d', 'done', 3), side('f', 'failed', 2), side('ask', 'waiting', 7),
    ], new Set());
    expect(groups.map((g) => g.group)).toEqual(['needs', 'working', 'waiting']);
    expect(ids(groups[0]!)).toEqual(['ask', 'd', 'f']);
    expect(ids(groups[1]!)).toEqual(['b', 'w']);
    expect(ids(groups[2]!)).toEqual(['q']);
  });

  it('puts a thread with an approval open under Needs you, whatever its task says', () => {
    const [needs] = boardRows([side('w', 'working', 5)], new Set(['w']));
    expect(needs!.group).toBe('needs');
    expect(needs!.rows[0]!.status).toBe('approval');
  });

  it('lists archived threads last, the latest archived first', () => {
    const groups = boardRows([
      side('a1', 'done', 9, { archivedAt: 10 }), side('a2', 'done', 1, { archivedAt: 20 }), side('d', 'done', 5),
    ], new Set());
    expect(groups.map((g) => g.group)).toEqual(['needs', 'archived']);
    expect(ids(groups[1]!)).toEqual(['a2', 'a1']);
    expect(ARCHIVED_SHOWN).toBe(2);
  });

  it('leaves out a workflow step\'s thread', () => {
    expect(boardRows([side('wf', 'working', 1, { workflow: { id: 'x', runId: 'y' } })], new Set())).toEqual([]);
  });

  it('shows a start still waiting as a queued row of its bot', () => {
    const t = pendingThread({ id: 'start:1', botId: 'b2', text: 'Find venues', title: 'Find venues', at: 3, images: [], blobs: [] });
    const [g] = boardRows([t], new Set());
    expect(g!.group).toBe('waiting');
    expect(g!.rows[0]!.thread.botId).toBe('b2');
  });

  it('colours what a row says by what it asks of the person', () => {
    expect(statusTone('working')).toBe('working');
    expect(statusTone('approval')).toBe('attention');
    expect(statusTone('waiting')).toBe('attention');
    expect(statusTone('failed')).toBe('danger');
    expect(statusTone('stopped')).toBe('danger');
    expect(statusTone('done')).toBe('attention');
    expect(statusTone('done', true)).toBe('quiet');
    expect(statusTone('queued')).toBe('quiet');
  });
});

describe('a start\'s title', () => {
  it('is the first line, without bot mentions, its spaces closed up', () => {
    expect(startTitle('  \n Ask @Ledger   for the  invoices\nand more', ['Ledger'])).toBe('Ask for the invoices');
    expect(startTitle('@Big Bot check this', ['Big', 'Big Bot'])).toBe('check this');
  });

  it('is empty when only mentions were typed', () => {
    expect(startTitle('@Appu ', ['Appu'])).toBe('');
  });

  it('is cut at a word with an ellipsis past the most a title takes', () => {
    const long = 'word '.repeat(40);
    const title = startTitle(long);
    expect(title.length).toBeLessThanOrEqual(START_TITLE_MAX);
    expect(title.endsWith('word…')).toBe(true);
  });
});

describe('a start with files', () => {
  it('keeps what was typed apart from the file lines under it', () => {
    expect(splitFileLines('Sum this up\n\nFiles: /Users/a/sales.csv\nFiles: /Users/a/q3 notes.pdf')).toEqual({ typed: 'Sum this up', paths: ['/Users/a/sales.csv', '/Users/a/q3 notes.pdf'] });
    expect(splitFileLines('Files: /tmp/x.png')).toEqual({ typed: '', paths: ['/tmp/x.png'] });
    expect(splitFileLines('Read the Files: section')).toEqual({ typed: 'Read the Files: section', paths: [] });
  });

  it('takes its first file\'s name as its title when nothing was typed', () => {
    expect(filesTitle(['/Users/a/sales.csv', '/Users/a/b.pdf'], [])).toBe('sales.csv');
    expect(filesTitle(['C:\\Users\\a\\deck.pptx'], [])).toBe('deck.pptx');
    expect(filesTitle([], ['photo.heic'])).toBe('photo.heic');
    expect(filesTitle([], [])).toBe('');
    expect(filesTitle([`/x/${'a'.repeat(100)}.txt`], []).length).toBe(START_TITLE_MAX);
  });
});
