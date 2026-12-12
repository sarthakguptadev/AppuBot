import { describe, expect, it, vi } from 'vitest';
import type { MenuItem, MenuItems } from '../ui/Menu';
import { botMenuItems, groupMenuItems, newMenuItems, threadMenuItems, type BotMenu, type ThreadMenu } from './rowMenus';

const labels = (items: MenuItems) => items.map((i) => (i === 'separator' ? '—' : i.label));
const find = (items: MenuItems, label: string) => items.find((i): i is MenuItem => i !== 'separator' && i.label === label);
const acts = <K extends string>(...keys: K[]) => Object.fromEntries(keys.map((k) => [k, vi.fn()])) as Record<K, ReturnType<typeof vi.fn>>;

const botOn = () => acts('open', 'rename', 'edit', 'pin', 'markRead', 'markUnread', 'makeGroup', 'openWorkspace', 'copyId', 'remove');
const bot = (over: Partial<BotMenu> = {}): BotMenu => ({
  name: 'Ledger', pinned: false, unread: false, canMarkUnread: true, groups: true, workspace: true, on: botOn(), ...over,
});

describe('a bot row’s right-click', () => {
  it('opens, names and edits it, pins it, marks it, then the rest, Delete last', () => {
    expect(labels(botMenuItems(bot()))).toEqual([
      'Open', '—', 'Rename', 'Bot settings', '—', 'Pin to top', 'Mark as unread', '—',
      'Make a group', 'Open workspace folder', 'Copy bot ID', '—', 'Delete bot',
    ]);
    expect(find(botMenuItems(bot()), 'Delete bot')?.danger).toBe(true);
  });

  it('offers Mark as read while a reply waits unseen, Unpin once pinned', () => {
    const rows = labels(botMenuItems(bot({ unread: true, pinned: true })));
    expect(rows).toContain('Mark as read');
    expect(rows).not.toContain('Mark as unread');
    expect(rows).toContain('Unpin');
  });

  it('has no Mark as unread for the chat on screen (it reads itself at once)', () => {
    expect(labels(botMenuItems(bot({ canMarkUnread: false })))).not.toContain('Mark as unread');
  });

  it('has no Move up or Move down (⌥↑ ⌥↓ and dragging move a row)', () => {
    for (const b of [bot(), bot({ pinned: true, unread: true }), bot({ folder: { current: '', names: ['Work'], move: vi.fn(), create: vi.fn() } })]) {
      const rows = labels(botMenuItems(b));
      expect(rows).not.toContain('Move up');
      expect(rows).not.toContain('Move down');
    }
  });

  it('leaves out what its computer can’t do: groups, a folder on another computer', () => {
    const rows = labels(botMenuItems(bot({ groups: false, workspace: false })));
    expect(rows).not.toContain('Make a group');
    expect(rows).not.toContain('Open workspace folder');
    expect(rows).toContain('Copy bot ID');
  });

  it('saves the bot’s file where it can', () => {
    const exportFile = vi.fn();
    const b = bot({ on: { ...botOn(), exportFile } });
    expect(labels(botMenuItems(b))).toEqual([
      'Open', '—', 'Rename', 'Bot settings', '—', 'Pin to top', 'Mark as unread', '—',
      'Make a group', 'Open workspace folder', 'Export', 'Copy bot ID', '—', 'Delete bot',
    ]);
    find(botMenuItems(b), 'Export')!.onSelect();
    expect(exportFile).toHaveBeenCalledOnce();
  });

  it('runs each row’s own action', () => {
    const b = bot();
    for (const [label, key] of [['Open', 'open'], ['Rename', 'rename'], ['Pin to top', 'pin'], ['Copy bot ID', 'copyId'], ['Delete bot', 'remove']] as const) {
      find(botMenuItems(b), label)!.onSelect();
      expect(b.on[key]).toHaveBeenCalledOnce();
    }
  });
});

describe('a group row’s right-click', () => {
  it('opens and edits it, pins it where its computer keeps pins, Delete last', () => {
    expect(labels(groupMenuItems({ pinned: false, pins: true, on: acts('open', 'pin', 'edit', 'remove') }))).toEqual(['Open', '—', 'Edit group', 'Pin to top', '—', 'Delete group']);
    expect(labels(groupMenuItems({ pinned: true, pins: false, on: acts('open', 'pin', 'edit', 'remove') }))).toEqual(['Open', '—', 'Edit group', '—', 'Delete group']);
  });
});

const thread = (over: Partial<ThreadMenu> = {}): ThreadMenu => ({
  unread: false, onScreen: false, on: acts('open', 'rename', 'markRead', 'markUnread', 'stop', 'retry', 'archive', 'remove'), ...over,
});

describe('a thread row’s right-click', () => {
  it('opens, renames, marks, archives where it may, Delete last', () => {
    expect(labels(threadMenuItems(thread({ archive: 'archive' })))).toEqual(['Open', '—', 'Rename', 'Mark as unread', 'Archive', '—', 'Delete thread']);
  });

  it('on screen: no Open, and no Mark as unread', () => {
    expect(labels(threadMenuItems(thread({ onScreen: true })))).toEqual(['Rename', '—', 'Delete thread']);
  });

  it('unread: Mark as read; archived: Unarchive', () => {
    const rows = labels(threadMenuItems(thread({ unread: true, archive: 'unarchive' })));
    expect(rows).toContain('Mark as read');
    expect(rows).toContain('Unarchive');
  });

  it('a side thread stops while it goes or tries again once it failed, and takes no name', () => {
    expect(labels(threadMenuItems(thread({ side: { live: true, failed: false } })))).toEqual(['Open', '—', 'Stop', 'Mark as unread', '—', 'Delete thread']);
    expect(labels(threadMenuItems(thread({ side: { live: false, failed: true } })))).toContain('Try again');
    expect(labels(threadMenuItems(thread({ side: { live: false, failed: false } })))).not.toContain('Rename');
  });
});

describe('the sidebar’s +', () => {
  it('makes a bot or a group', () => {
    const on = acts('bot', 'group', 'folder');
    const items = newMenuItems({ groups: true, folders: false, on });
    expect(labels(items)).toEqual(['New bot', 'New group']);
    expect(find(items, 'New bot')!.shortcut).toMatch(/E$/);
    find(items, 'New bot')!.onSelect();
    find(items, 'New group')!.onSelect();
    expect(on.bot).toHaveBeenCalledOnce();
    expect(on.group).toHaveBeenCalledOnce();
  });

  it('has no New group where the computer makes none, or has no bots yet', () => {
    expect(labels(newMenuItems({ groups: false, folders: false, on: acts('bot', 'group', 'folder') }))).toEqual(['New bot']);
  });

  it('asks which computer a new bot goes on, when there is a choice', () => {
    const mac = vi.fn();
    const items = newMenuItems({ computers: [{ label: 'Mac', onSelect: mac }, { label: 'Cloud', onSelect: vi.fn() }], groups: true, folders: false, on: acts('bot', 'group', 'folder') });
    const bot = find(items, 'New bot')!;
    expect(bot.items?.map((i) => i.label)).toEqual(['Mac', 'Cloud']);
    bot.items![0]!.onSelect();
    expect(mac).toHaveBeenCalledOnce();
  });
});

describe('folders in the sidebar’s menus', () => {
  it('+ makes a folder where the computer keeps them', () => {
    const on = acts('bot', 'group', 'folder');
    const items = newMenuItems({ groups: true, folders: true, on });
    expect(labels(items)).toEqual(['New bot', 'New group', 'New folder']);
    find(items, 'New folder')!.onSelect();
    expect(on.folder).toHaveBeenCalledOnce();
  });

  it('moves a bot to another folder, a new one, or out of its own', () => {
    const move = vi.fn();
    const create = vi.fn();
    const items = botMenuItems(bot({ folder: { current: 'Work', names: ['Work', 'Home'], move, create } }));
    expect(labels(items).indexOf('Move to folder')).toBe(labels(items).indexOf('Mark as unread') + 1);
    const sub = find(items, 'Move to folder')!.items!;
    expect(sub.map((i) => i.label)).toEqual(['Home', 'New folder…', 'Remove from folder']);
    sub[0]!.onSelect();
    sub[2]!.onSelect();
    sub[1]!.onSelect();
    expect(move.mock.calls).toEqual([['Home'], ['']]);
    expect(create).toHaveBeenCalledOnce();
    expect(labels(botMenuItems(bot()))).not.toContain('Move to folder');
  });

  it('moves a group the same way, with nothing to take it out of while it is in none', () => {
    const items = groupMenuItems({ pinned: false, pins: true, folder: { current: '', names: ['Work'], move: vi.fn(), create: vi.fn() }, on: acts('open', 'pin', 'edit', 'remove') });
    expect(find(items, 'Move to folder')!.items!.map((i) => i.label)).toEqual(['Work', 'New folder…']);
  });
});
