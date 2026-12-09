/** Shows editMenuRows' menu on a window's right-click, where the page didn't open its own. */
import { Menu, clipboard, shell, type MenuItemConstructorOptions, type WebContents } from 'electron';
import { t } from '@appubot/chat-core';
import { editMenuRows, type EditRow } from './editMenuRows';

function item(wc: WebContents, row: EditRow): MenuItemConstructorOptions {
  switch (row.kind) {
    case 'separator': return { type: 'separator' };
    case 'role': return { role: row.role, label: row.label, accelerator: row.accelerator, registerAccelerator: false, enabled: row.enabled };
    case 'replace': return { label: row.word, click: () => wc.replaceMisspelling(row.word) };
    case 'learn': return { label: row.label, click: () => wc.session.addWordToSpellCheckerDictionary(row.word) };
    case 'openLink': return { label: row.label, click: () => void shell.openExternal(row.url) };
    case 'copyLink': return { label: row.label, click: () => clipboard.writeText(row.url) };
  }
}

export function attachEditMenu(wc: WebContents): void {
  wc.on('context-menu', (_e, params) => {
    const rows = editMenuRows(params, (key) => t(key));
    if (!rows.length) return;
    Menu.buildFromTemplate(rows.map((r) => item(wc, r))).popup();
  });
}
