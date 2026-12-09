/**
 * The platform's own right-click menu, where the window doesn't open one of its own (components/ui/ContextMenu.tsx):
 * in a field you type in, its spelling fixes, then Undo, Redo, Cut, Copy, Paste and Select All, each enabled as the
 * field allows; on selected text elsewhere, Copy; on a link no surface took, Open Link and Copy Link. Nothing
 * anywhere else. Electron-free, so it reads in tests; editMenu.ts shows it.
 */

/** what Electron's `context-menu` event says about the right-click (the parts read here) */
export interface EditMenuParams {
  isEditable: boolean;
  selectionText: string;
  linkURL: string;
  misspelledWord: string;
  dictionarySuggestions: string[];
  editFlags: { canUndo: boolean; canRedo: boolean; canCut: boolean; canCopy: boolean; canPaste: boolean; canSelectAll: boolean };
}

export type EditRole = 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll';

export type EditRow =
  | { kind: 'separator' }
  | { kind: 'role'; role: EditRole; label: string; accelerator: string; enabled: boolean }
  | { kind: 'replace'; word: string }
  | { kind: 'learn'; word: string; label: string }
  | { kind: 'openLink' | 'copyLink'; url: string; label: string };

/** spelling fixes offered at most */
const SUGGESTIONS = 5;

const ROLE: Record<EditRole, { key: string; accelerator: string; flag: keyof EditMenuParams['editFlags'] }> = {
  undo: { key: 'menu.undo', accelerator: 'CommandOrControl+Z', flag: 'canUndo' },
  redo: { key: 'menu.redo', accelerator: 'Shift+CommandOrControl+Z', flag: 'canRedo' },
  cut: { key: 'menu.cut', accelerator: 'CommandOrControl+X', flag: 'canCut' },
  copy: { key: 'menu.copy', accelerator: 'CommandOrControl+C', flag: 'canCopy' },
  paste: { key: 'menu.paste', accelerator: 'CommandOrControl+V', flag: 'canPaste' },
  selectAll: { key: 'menu.selectAll', accelerator: 'CommandOrControl+A', flag: 'canSelectAll' },
};

export function editMenuRows(p: EditMenuParams, t: (key: string) => string): EditRow[] {
  const role = (r: EditRole): EditRow => ({ kind: 'role', role: r, label: t(ROLE[r].key), accelerator: ROLE[r].accelerator, enabled: p.editFlags[ROLE[r].flag] });
  if (p.isEditable) {
    const spelling: EditRow[] = p.misspelledWord
      ? [
        ...p.dictionarySuggestions.slice(0, SUGGESTIONS).map((word): EditRow => ({ kind: 'replace', word })),
        { kind: 'learn', word: p.misspelledWord, label: t('menu.addToDictionary') },
        { kind: 'separator' },
      ]
      : [];
    return [...spelling, role('undo'), role('redo'), { kind: 'separator' }, role('cut'), role('copy'), role('paste'), { kind: 'separator' }, role('selectAll')];
  }
  const link: EditRow[] = /^(https?:|mailto:)/.test(p.linkURL)
    ? [{ kind: 'openLink', url: p.linkURL, label: t('menu.openLink') }, { kind: 'copyLink', url: p.linkURL, label: t('menu.copyLink') }]
    : [];
  const copy: EditRow[] = p.selectionText.trim() ? [role('copy')] : [];
  return [...copy, ...(copy.length && link.length ? [{ kind: 'separator' } as const] : []), ...link];
}
