import { describe, expect, it } from 'vitest';
import type { LibraryFolder } from '@appubot/protocol';
import { batches, canNest, childrenOf, depthOf, freeName, pathOf, subtreeOf, tilesFor, treeOf, type FolderInfo } from './folders';

const f = (id: string, parentId: string | null, name: string, botId = 'bot_a', latest = 0): FolderInfo => ({ id, botId, parentId, name, createdAt: 0, count: 0, latest, peek: [] });
const folders = [f('r', null, 'Reports', 'bot_a', 5), f('y', 'r', '2026'), f('q', 'y', 'Q4'), f('a', null, 'Archive', 'bot_a', 9), f('m', null, 'Mixes', 'bot_b', 7)];
const byId = new Map<string, LibraryFolder>(folders.map((x) => [x.id, x]));

describe("the Library's folders", () => {
  it('lists a level in its order, and walks a path from the top', () => {
    expect(childrenOf(folders, 'bot_a', null).map((x) => x.name)).toEqual(['Reports', 'Archive']);
    expect(pathOf(byId, 'q').map((x) => x.name)).toEqual(['Reports', '2026', 'Q4']);
    expect(depthOf(byId, 'q')).toBe(3);
    expect([...subtreeOf(folders, 'r')].sort()).toEqual(['q', 'r', 'y']);
  });

  it('nests five deep at most', () => {
    const deep = [f('1', null, '1'), f('2', '1', '2'), f('3', '2', '3'), f('4', '3', '4'), f('5', '4', '5')];
    const m = new Map<string, LibraryFolder>(deep.map((x) => [x.id, x]));
    expect(canNest(deep, m, '4')).toBe(true);
    expect(canNest(deep, m, '5')).toBe(false);
    expect(canNest(deep, m, null)).toBe(true);
  });

  it("lays out a bot's tree for a move menu", () => {
    expect(treeOf(folders, 'bot_a').map((x) => `${x.level}:${x.folder.name}`)).toEqual(['0:Reports', '1:2026', '2:Q4', '0:Archive']);
  });

  it("shows a place's folders as tiles: a bot's top, a folder's own, every bot's newest on the everything place", () => {
    expect(tilesFor(folders, { kind: 'bot', botId: 'bot_a' }).map((x) => x.id)).toEqual(['r', 'a']);
    expect(tilesFor(folders, { kind: 'folder', botId: 'bot_a', folderId: 'r' }).map((x) => x.id)).toEqual(['y']);
    expect(tilesFor(folders, { kind: 'all' }).map((x) => x.id)).toEqual(['a', 'm', 'r']);
    expect(tilesFor(folders, { kind: 'all' }, 'arch').map((x) => x.id)).toEqual(['a']);
    expect(tilesFor(folders, { kind: 'recent' })).toEqual([]);
    const many = Array.from({ length: 14 }, (_, n) => f(`t${n}`, null, `T${n}`, 'bot_a', 100 - n));
    expect(tilesFor(many, { kind: 'all' })).toHaveLength(12);
    expect(tilesFor(many, { kind: 'all' }, 'zzz', 't13').map((x) => x.id)).toEqual(['t13']);
    expect(tilesFor(many, { kind: 'all' }, '', 't13').at(-1)?.id).toBe('t13');
  });

  it('finds a free name and splits big moves', () => {
    expect(freeName([{ name: 'New folder' }, { name: 'new folder 2' }], 'New folder')).toBe('New folder 3');
    expect(freeName([], 'New folder')).toBe('New folder');
    expect(batches(Array.from({ length: 4500 }, (_, n) => n)).map((b) => b.length)).toEqual([2000, 2000, 500]);
  });
});
