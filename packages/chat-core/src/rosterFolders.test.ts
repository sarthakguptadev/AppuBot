import { describe, expect, it } from 'vitest';
import { cleanFolderName, folderOrder, inFolders, keptFolders, moveFolder, sameFolder } from './rosterFolders';

describe('the roster’s folders', () => {
  it('keep a name on one line, cut to its length', () => {
    expect(cleanFolderName('  Work \n stuff ')).toBe('Work stuff');
    expect(cleanFolderName('x'.repeat(50))).toBe('x'.repeat(40));
    expect(cleanFolderName('   ')).toBe('');
    expect(sameFolder('Work', 'work')).toBe(true);
    expect(sameFolder('Work', 'Home')).toBe(false);
  });

  it('keep each folder once, in its order', () => {
    expect(keptFolders(['Work', ' work ', '', 'Home'])).toEqual(['Work', 'Home']);
    expect(keptFolders(undefined)).toEqual([]);
  });

  it('show the kept folders first, then names only members carry, by name', () => {
    expect(folderOrder(['Work', 'Home'], ['Zoo', undefined, 'home', 'Apps', 'Zoo'])).toEqual(['Work', 'Home', 'Apps', 'Zoo']);
  });

  it('sort the rows into their folders, the rest in none, each in its own order', () => {
    const bots = [{ id: 'a', folder: 'Work' }, { id: 'b' }, { id: 'c', folder: 'work' }, { id: 'd', folder: 'Gone' }];
    const groups = [{ id: 'g', folder: 'Home' }, { id: 'h' }];
    const out = inFolders(bots, groups, ['Work', 'Home'], { bot: (b) => b.folder, group: (g) => g.folder });
    expect(out.folders.map((f) => [f.name, f.bots.map((b) => b.id), f.groups.map((g) => g.id)])).toEqual([['Work', ['a', 'c'], []], ['Home', [], ['g']]]);
    expect(out.bots.map((b) => b.id)).toEqual(['b', 'd']);
    expect(out.groups.map((g) => g.id)).toEqual(['h']);
  });

  it('move a folder to another place', () => {
    expect(moveFolder(['A', 'B', 'C'], 0, 3)).toEqual(['B', 'C', 'A']);
    expect(moveFolder(['A', 'B', 'C'], 2, 0)).toEqual(['C', 'A', 'B']);
    expect(moveFolder(['A', 'B', 'C'], 0, 2)).toEqual(['B', 'A', 'C']);
  });
});
