import { describe, expect, it } from 'vitest';
import type { LibraryFolder, LibraryItem } from '@appubot/protocol';
import { botOfFiles, dragScroll, land, zoneOf } from './drag';
import { ANY_BOT } from '@appubot/protocol';

const f = (id: string, parentId: string | null, botId = 'bot_a'): LibraryFolder => ({ id, botId, parentId, name: id, createdAt: 0 });
const folders = [f('r', null), f('y', 'r'), f('q', 'y'), f('a', null), f('b', null), f('m', null, 'bot_b')];
const file = (key: string, botId = 'bot_a', folderId?: string): LibraryItem => ({ key, botId, threadId: 't', messageId: 'm', part: 0, from: 'bot', kind: 'file', createdAt: 0, ...(folderId ? { folderId } : {}) });

describe('dragging in the Library', () => {
  it('splits a folder row into before, into and after', () => {
    expect(zoneOf(102, 100, 30, true)).toBe('before');
    expect(zoneOf(115, 100, 30, true)).toBe('into');
    expect(zoneOf(128, 100, 30, true)).toBe('after');
    expect(zoneOf(102, 100, 30, false)).toBe('into');
  });

  it("puts files only in the folders of the bot they came from, and names why not", () => {
    const one = { kind: 'files' as const, files: [file('1'), file('2', 'bot_a', 'a')] };
    expect(land(one, { kind: 'folder', folderId: 'r' }, folders)).toEqual({ ok: true, zone: 'into', into: 'r' });
    expect(land(one, { kind: 'bot', botId: 'bot_a' }, folders)).toEqual({ ok: true, zone: 'into', into: null });
    expect(land(one, { kind: 'folder', folderId: 'm' }, folders)).toEqual({ ok: false, why: 'otherBot' });
    expect(land({ kind: 'files', files: [file('1'), file('3', 'bot_b')] }, { kind: 'folder', folderId: 'r' }, folders)).toEqual({ ok: false, why: 'mixed' });
    expect(land({ kind: 'files', files: [file('2', 'bot_a', 'a')] }, { kind: 'folder', folderId: 'a' }, folders)).toBeNull();
    expect(botOfFiles(one.files)).toBe('bot_a');
  });

  it("lets a workflow's outputs into any bot's folders, and with a bot's files only into that bot's", () => {
    const out = (key: string, folderId?: string): LibraryItem => ({ ...file(key, 'bot_a', folderId), workflow: { id: 'wf', name: 'Brief' } });
    expect(botOfFiles([out('w1'), out('w2')])).toBe(ANY_BOT);
    expect(land({ kind: 'files', files: [out('w1')] }, { kind: 'folder', folderId: 'm' }, folders)).toEqual({ ok: true, zone: 'into', into: 'm' });
    expect(botOfFiles([out('w1'), file('1', 'bot_b')])).toBe('bot_b');
    expect(land({ kind: 'files', files: [out('w1'), file('1', 'bot_b')] }, { kind: 'folder', folderId: 'r' }, folders)).toEqual({ ok: false, why: 'otherBot' });
    expect(land({ kind: 'files', files: [out('w1', 'm')] }, { kind: 'folder', folderId: 'm' }, folders)).toBeNull();
  });

  it('takes files out on Not in a folder only when one is in a folder, and makes a folder on the new-folder tile', () => {
    expect(land({ kind: 'files', files: [file('1')] }, { kind: 'unsorted' }, folders)).toBeNull();
    expect(land({ kind: 'files', files: [file('1'), file('2', 'bot_b', 'm')] }, { kind: 'unsorted' }, folders)?.ok).toBe(true);
    expect(land({ kind: 'files', files: [file('1')] }, { kind: 'ghost', botId: 'bot_a', parentId: 'r' }, folders)).toEqual({ ok: true, zone: 'into', into: 'r' });
  });

  it('moves a folder into another, to its bot\'s top, or between siblings', () => {
    const d = { kind: 'folder' as const, folder: f('a', null) };
    expect(land(d, { kind: 'folder', folderId: 'r', lines: true }, folders, 'into')).toEqual({ ok: true, zone: 'into', into: 'r' });
    expect(land(d, { kind: 'folder', folderId: 'r', lines: true }, folders, 'before')).toEqual({ ok: true, zone: 'before', into: null, before: 'r' });
    expect(land(d, { kind: 'folder', folderId: 'b', lines: true }, folders, 'after')).toEqual({ ok: true, zone: 'after', into: null, before: null });
    expect(land(d, { kind: 'folder', folderId: 'r', lines: true }, folders, 'after')).toBeNull();
    expect(land(d, { kind: 'bot', botId: 'bot_a' }, folders)).toBeNull();
    expect(land({ kind: 'folder', folder: f('y', 'r') }, { kind: 'bot', botId: 'bot_a' }, folders)).toEqual({ ok: true, zone: 'into', into: null });
    expect(land(d, { kind: 'folder', folderId: 'm' }, folders)).toEqual({ ok: false, why: 'otherBot' });
  });

  it('never moves a folder into its own branch, where it is, or too deep', () => {
    expect(land({ kind: 'folder', folder: f('r', null) }, { kind: 'folder', folderId: 'q' }, folders)).toBeNull();
    expect(land({ kind: 'folder', folder: f('y', 'r') }, { kind: 'folder', folderId: 'r' }, folders)).toBeNull();
    const deep = [f('1', null), f('2', '1'), f('3', '2'), f('4', '3'), f('x', null), f('x2', 'x')];
    expect(land({ kind: 'folder', folder: f('x', null) }, { kind: 'folder', folderId: '4' }, deep)).toBeNull();
    expect(land({ kind: 'folder', folder: f('x2', 'x') }, { kind: 'folder', folderId: '4' }, deep)?.ok).toBe(true);
  });

  it('scrolls a list near its edges, 14px a frame at most', () => {
    expect(dragScroll(300, 0, 600)).toBe(0);
    expect(dragScroll(0, 0, 600)).toBe(-14);
    expect(dragScroll(590, 0, 600)).toBeGreaterThan(0);
    expect(dragScroll(700, 0, 600)).toBe(14);
  });
});
