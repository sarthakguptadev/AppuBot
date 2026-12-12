import { describe, expect, it } from 'vitest';
import { editMenuRows, type EditMenuParams } from './editMenuRows';

const flags = { canUndo: true, canRedo: false, canCut: true, canCopy: true, canPaste: true, canSelectAll: true };
const base: EditMenuParams = { isEditable: false, selectionText: '', linkURL: '', misspelledWord: '', dictionarySuggestions: [], editFlags: flags };
const tr = (k: string) => k;
const shown = (p: Partial<EditMenuParams>) => editMenuRows({ ...base, ...p }, tr).map((r) => (r.kind === 'separator' ? '—' : r.kind === 'role' ? `${r.role}${r.enabled ? '' : ' (off)'}` : r.kind === 'replace' ? `fix:${r.word}` : r.kind));

describe('the platform’s right-click menu', () => {
  it('in a field: Undo, Redo, Cut, Copy, Paste and Select All, each as the field allows', () => {
    expect(shown({ isEditable: true })).toEqual(['undo', 'redo (off)', '—', 'cut', 'copy', 'paste', '—', 'selectAll']);
  });

  it('puts spelling fixes first for a misspelled word, five at most, then Add to Dictionary', () => {
    const rows = shown({ isEditable: true, misspelledWord: 'teh', dictionarySuggestions: ['the', 'ten', 'tea', 'tech', 'tel', 'tee'] });
    expect(rows.slice(0, 7)).toEqual(['fix:the', 'fix:ten', 'fix:tea', 'fix:tech', 'fix:tel', 'learn', '—']);
  });

  it('on selected text elsewhere: Copy alone', () => {
    expect(shown({ selectionText: 'hello' })).toEqual(['copy']);
  });

  it('on a web link no surface took: Open Link and Copy Link', () => {
    expect(shown({ linkURL: 'https://appu.bot' })).toEqual(['openLink', 'copyLink']);
    expect(shown({ linkURL: 'javascript:alert(1)' })).toEqual([]);
  });

  it('shows nothing anywhere else', () => {
    expect(shown({})).toEqual([]);
  });
});
