import { describe, expect, it } from 'vitest';
import { FolderRefusal, NO_FOLDERS, applyFolderAction, folderOf, prunedFolders } from './workflowFolders';

const all = new Set(['w1', 'w2', 'w3']);
const refused = (fn: () => unknown) => { try { fn(); } catch (e) { return e instanceof FolderRefusal ? e.reason : 'other'; } return 'none'; };

describe('workflow folders', () => {
  it('a new folder takes the workflows named, with its name trimmed', () => {
    const f = applyFolderAction(NO_FOLDERS, { type: 'create', id: 'f1', name: '  Sales ', workflowIds: ['w1'] }, all);
    expect(f.folders).toEqual([{ id: 'f1', name: 'Sales' }]);
    expect(folderOf(f, 'w1')).toBe('f1');
    expect(folderOf(f, 'w2')).toBeNull();
  });

  it('renames, moves in and out, and a deleted folder sends its workflows back to none', () => {
    let f = applyFolderAction(NO_FOLDERS, { type: 'create', id: 'f1', name: 'A' }, all);
    f = applyFolderAction(f, { type: 'rename', folderId: 'f1', name: 'B' }, all);
    expect(f.folders[0]!.name).toBe('B');
    f = applyFolderAction(f, { type: 'place', workflowIds: ['w2', 'w3'], folderId: 'f1' }, all);
    expect(f.placement).toEqual({ w2: 'f1', w3: 'f1' });
    f = applyFolderAction(f, { type: 'place', workflowIds: ['w2'], folderId: null }, all);
    expect(f.placement).toEqual({ w3: 'f1' });
    f = applyFolderAction(f, { type: 'delete', folderId: 'f1' }, all);
    expect(f).toEqual(NO_FOLDERS);
  });

  it('a change that changes nothing gives back the same folders', () => {
    const f = applyFolderAction(NO_FOLDERS, { type: 'create', id: 'f1', name: 'A', workflowIds: ['w1'] }, all);
    expect(applyFolderAction(f, { type: 'rename', folderId: 'f1', name: 'A' }, all)).toBe(f);
    expect(applyFolderAction(f, { type: 'place', workflowIds: ['w1'], folderId: 'f1' }, all)).toBe(f);
  });

  it('refuses a blank name, an unknown folder or workflow, and a taken id', () => {
    const f = applyFolderAction(NO_FOLDERS, { type: 'create', id: 'f1', name: 'A' }, all);
    expect(refused(() => applyFolderAction(f, { type: 'rename', folderId: 'f1', name: '   ' }, all))).toBe('name');
    expect(refused(() => applyFolderAction(f, { type: 'delete', folderId: 'nope' }, all))).toBe('unknown-folder');
    expect(refused(() => applyFolderAction(f, { type: 'place', workflowIds: ['gone'], folderId: 'f1' }, all))).toBe('unknown-workflow');
    expect(refused(() => applyFolderAction(f, { type: 'create', id: 'f1', name: 'B' }, all))).toBe('taken-id');
  });

  it('drops placements of deleted workflows and folders', () => {
    const f = { folders: [{ id: 'f1', name: 'A' }], placement: { w1: 'f1', gone: 'f1', w2: 'old' } };
    expect(prunedFolders(f, all).placement).toEqual({ w1: 'f1' });
    const clean = { folders: [{ id: 'f1', name: 'A' }], placement: { w1: 'f1' } };
    expect(prunedFolders(clean, all)).toBe(clean);
  });
});
