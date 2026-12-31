import { describe, expect, it, vi } from 'vitest';
import type { MenuItem, MenuItems } from '../../components/ui/Menu';
import { SHOW_IN_FOLDER } from '../../lib/platform';
import { failureMenuItems, fileMenuItems, headerMenuItems, linkMenuItems, pictureMenuItems, replyMenuItems, sentMenuItems } from './chatMenus';

const labels = (items: MenuItems) => items.map((i) => (i === 'separator' ? '—' : i.label));
const find = (items: MenuItems, label: string) => items.find((i): i is MenuItem => i !== 'separator' && i.label === label);
const noop = () => {};

describe('a link’s right-click', () => {
  it('opens a web or mail link and copies it; any other only copies', () => {
    expect(labels(linkMenuItems('https://appu.bot', { open: noop, copy: noop }))).toEqual(['Open link', 'Copy link']);
    expect(labels(linkMenuItems('mailto:a@b.co', { open: noop, copy: noop }))).toEqual(['Open link', 'Copy link']);
    expect(labels(linkMenuItems('file:///etc', { open: noop, copy: noop }))).toEqual(['Copy link']);
  });
});

describe('a reply’s right-click', () => {
  const on = { copy: noop, copyMarkdown: noop, quote: noop, react: vi.fn() };
  it('copies it as text or as Markdown, then React', () => {
    expect(labels(replyMenuItems({ text: true, quote: false, reacted: null, on }))).toEqual(['Copy reply', 'Copy as Markdown', '—', 'React']);
  });
  it('quotes a selection inside it', () => {
    expect(labels(replyMenuItems({ text: true, quote: true, reacted: null, on }))).toContain('Quote');
  });
  it('deletes it last, set apart, where its computer deletes messages', () => {
    const remove = vi.fn();
    const rows = replyMenuItems({ text: true, quote: false, reacted: null, on: { ...on, remove } });
    expect(labels(rows)).toEqual(['Copy reply', 'Copy as Markdown', '—', 'React', '—', 'Delete']);
    expect(find(rows, 'Delete')?.danger).toBe(true);
    find(rows, 'Delete')!.onSelect();
    expect(remove).toHaveBeenCalledOnce();
  });
  it('a reply with no words (a picture alone) only reacts', () => {
    expect(labels(replyMenuItems({ text: false, quote: false, reacted: null, on }))).toEqual(['React']);
  });
  it('checks your reaction; picking it again or Remove reaction takes it back', () => {
    const react = find(replyMenuItems({ text: true, quote: false, reacted: '👍', on }), 'React')!;
    expect(react.items!.find((i) => i.label === '👍')?.checked).toBe(true);
    react.items!.find((i) => i.label === '👍')!.onSelect();
    expect(on.react).toHaveBeenLastCalledWith(null);
    react.items!.find((i) => i.label === '🎉')!.onSelect();
    expect(on.react).toHaveBeenLastCalledWith('🎉');
    expect(react.items!.map((i) => i.label)).toContain('Remove reaction');
  });
});

describe('your message’s right-click', () => {
  const on = { copy: noop, retry: noop, edit: noop, discard: noop };
  it('copies it', () => {
    expect(labels(sentMenuItems({ text: true, failed: false, on }))).toEqual(['Copy message']);
  });
  it('one the computer has: Delete last, where its computer deletes messages', () => {
    const remove = vi.fn();
    const rows = sentMenuItems({ text: true, failed: false, on: { ...on, remove } });
    expect(labels(rows)).toEqual(['Copy message', '—', 'Delete']);
    find(rows, 'Delete')!.onSelect();
    expect(remove).toHaveBeenCalledOnce();
  });
  it('one that didn’t go: Try again and Edit first, Delete last', () => {
    const rows = sentMenuItems({ text: true, failed: true, on });
    expect(labels(rows)).toEqual(['Try again', 'Edit', '—', 'Copy message', '—', 'Delete']);
    expect(find(rows, 'Delete')?.danger).toBe(true);
  });
});

describe('a picture’s and a file’s right-click', () => {
  const on = { view: noop, open: noop, copy: noop, reveal: noop, download: noop, copyPath: noop };
  it('a picture on this computer: view, open, copy, show in its folder', () => {
    expect(labels(pictureMenuItems({ view: true, open: true, save: 'reveal', on }))).toEqual(['Open image', 'Open in its app', 'Copy image', '—', SHOW_IN_FOLDER]);
  });
  it('a picture on another computer downloads instead', () => {
    expect(labels(pictureMenuItems({ view: true, open: true, save: 'download', on }))).toEqual(['Open image', 'Open in its app', 'Copy image', '—', 'Download']);
  });
  it('a picture whose bytes can’t be read has no Copy image', () => {
    expect(labels(pictureMenuItems({ view: true, sealed: true, open: false, save: null, on }))).toEqual(['Open image']);
  });
  it('a picture still loading has nothing to view or copy yet', () => {
    expect(labels(pictureMenuItems({ view: false, open: false, save: null, on }))).toEqual([]);
  });
  it('a file opens, shows in its folder and copies its path', () => {
    expect(labels(fileMenuItems({ save: 'reveal', path: '/tmp/a.pdf', on }))).toEqual(['Open', SHOW_IN_FOLDER, '—', 'Copy path']);
    expect(labels(fileMenuItems({ save: 'download', on }))).toEqual(['Open', 'Download']);
  });
});

describe('the rest of the chat', () => {
  it('a failed turn’s card tries again and copies its error', () => {
    expect(labels(failureMenuItems({ retry: true, detail: true, on: { retry: noop, copy: noop } }))).toEqual(['Try again', 'Copy error']);
    expect(labels(failureMenuItems({ retry: false, detail: false, on: { retry: noop, copy: noop } }))).toEqual([]);
  });
  it('the header’s bot: its panel, its name and pin, find, its ID', () => {
    const on = { settings: noop, rename: noop, pin: noop, find: noop, copyId: noop };
    expect(labels(headerMenuItems({ pinned: true, on }))).toEqual(['Bot settings', '—', 'Rename', 'Unpin', '—', 'Find in chat', 'Copy bot ID']);
    expect(labels(headerMenuItems({ pinned: true, on: { ...on, removeChat: noop } })).slice(-3)).toEqual(['Copy bot ID', '—', 'Delete chat']);
  });
});
