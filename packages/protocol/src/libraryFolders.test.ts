import { describe, expect, it } from 'vitest';
import { ANY_BOT, FolderChangeRefused, changeFolders, tidyFolders, type FolderBook, type FolderRules } from './libraryFolders';
import type { LibraryFolder } from './library';

const f = (id: string, parentId: string | null = null, botId = 'bot_a', name = id): LibraryFolder => ({ id, botId, parentId, name, createdAt: 0 });
const rules: FolderRules = { bots: new Set(['bot_a', 'bot_b']), botOf: (k) => (k.startsWith('a:') ? 'bot_a' : k.startsWith('b:') ? 'bot_b' : undefined) };
const why = (fn: () => unknown) => { try { fn(); } catch (e) { return e instanceof FolderChangeRefused ? e.why : String(e); } return 'applied'; };

describe('changing the Library folders', () => {
  const book: FolderBook = { folders: [f('r'), f('y', 'r'), f('m', null, 'bot_b')], placed: { 'a:1': 'y' } };

  it('makes a folder with files in it, at the end of the list', () => {
    const next = changeFolders(book, { type: 'create', folder: f('n', 'r', 'bot_a', '  Notes '), keys: ['a:2'] }, rules);
    expect(next.folders.map((x) => x.id)).toEqual(['r', 'y', 'm', 'n']);
    expect(next.folders.at(-1)?.name).toBe('Notes');
    expect(next.placed).toEqual({ 'a:1': 'y', 'a:2': 'n' });
    expect(why(() => changeFolders(book, { type: 'create', folder: f('n', 'm', 'bot_a') }, rules))).toBe('otherBot');
    expect(why(() => changeFolders(book, { type: 'create', folder: f('r') }, rules))).toBe('taken');
    expect(why(() => changeFolders(book, { type: 'create', folder: f('n', null, 'bot_x') }, rules))).toBe('bot');
    expect(why(() => changeFolders(book, { type: 'create', folder: f('n', null, 'bot_a', ' ') }, rules))).toBe('name');
  });

  it('puts files only in the folders of the bot they came from, and changes nothing when they are there already', () => {
    expect(why(() => changeFolders(book, { type: 'place', keys: ['b:1'], folderId: 'r' }, rules))).toBe('otherBot');
    expect(why(() => changeFolders(book, { type: 'place', keys: ['x:1'], folderId: 'r' }, rules))).toBe('file');
    expect(changeFolders(book, { type: 'place', keys: ['a:1'], folderId: 'y' }, rules)).toBe(book);
    expect(changeFolders(book, { type: 'place', keys: ['a:1'], folderId: null }, rules).placed).toEqual({});
  });

  it("puts a workflow's output in any bot's folders, and puts one back there", () => {
    const any: FolderRules = { ...rules, botOf: (k) => (k.startsWith('w:') ? ANY_BOT : rules.botOf!(k)) };
    expect(changeFolders(book, { type: 'place', keys: ['w:1'], folderId: 'm' }, any).placed).toEqual({ 'a:1': 'y', 'w:1': 'm' });
    expect(changeFolders(book, { type: 'place', keys: ['w:1', 'a:2'], folderId: 'r' }, any).placed).toEqual({ 'a:1': 'y', 'w:1': 'r', 'a:2': 'r' });
    expect(why(() => changeFolders(book, { type: 'place', keys: ['w:1', 'a:2'], folderId: 'm' }, any))).toBe('otherBot');
    expect(changeFolders(book, { type: 'restore', folders: [{ folder: f('z', null, 'bot_b'), at: 3 }], placed: [{ key: 'w:2', folderId: 'z' }] }, any).placed).toMatchObject({ 'w:2': 'z' });
  });

  it('moves a folder before a sibling or last, never into itself or too deep', () => {
    const three = { folders: [f('a'), f('b'), f('c')] };
    expect(changeFolders(three, { type: 'move', id: 'c', parentId: null, before: 'a' }, rules).folders.map((x) => x.id)).toEqual(['c', 'a', 'b']);
    expect(changeFolders(three, { type: 'move', id: 'a', parentId: 'b' }, rules).folders.find((x) => x.id === 'a')?.parentId).toBe('b');
    expect(changeFolders(three, { type: 'move', id: 'c', parentId: null }, rules)).toBe(three);
    expect(why(() => changeFolders(book, { type: 'move', id: 'r', parentId: 'y' }, rules))).toBe('loop');
    const deep = { folders: [f('1'), f('2', '1'), f('3', '2'), f('4', '3'), f('x'), f('x2', 'x')] };
    expect(why(() => changeFolders(deep, { type: 'move', id: 'x', parentId: '4' }, rules))).toBe('depth');
  });

  it('deletes a branch and puts it back where it was, with its files', () => {
    const gone = changeFolders(book, { type: 'delete', id: 'r' }, rules);
    expect(gone.folders.map((x) => x.id)).toEqual(['m']);
    expect(gone.placed).toEqual({});
    const back = changeFolders(gone, { type: 'restore', folders: [{ folder: f('r'), at: 0 }, { folder: f('y', 'r'), at: 1 }], placed: [{ key: 'a:1', folderId: 'y' }] }, rules);
    expect(back).toEqual(book);
  });

  it('tidies what is read: duplicates, lost parents, another bot\'s parent, too deep', () => {
    const chain = Array.from({ length: 7 }, (_, n) => f(`c${n}`, n ? `c${n - 1}` : null));
    const read = tidyFolders({ folders: [f('a'), f('a'), f('b', 'gone'), f('c', 'm'), f('m', null, 'bot_b'), f('z', null, 'bot_x'), ...chain], placed: { k: 'z', j: 'a' } }, rules.bots);
    expect(read.folders.filter((x) => x.id === 'a')).toHaveLength(1);
    expect(read.folders.find((x) => x.id === 'b')?.parentId).toBeNull();
    expect(read.folders.find((x) => x.id === 'c')?.parentId).toBeNull();
    expect(read.folders.some((x) => x.id === 'z')).toBe(false);
    expect(read.placed).toEqual({ j: 'a' });
    const level = (id: string) => { let n = 0; for (let x = read.folders.find((y) => y.id === id); x; x = read.folders.find((y) => y.id === x!.parentId)) n++; return n; };
    expect(Math.max(...chain.map((c) => level(c.id)))).toBe(5);
  });
});
