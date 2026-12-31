import { describe, expect, it } from 'vitest';
import { ComputerActionSchema } from '@appubot/protocol';
import { computerCalls } from './computerCalls';
import { computerTools } from './tools';

const win = { pid: 7, window_id: 9 };
/** a tool's call as the bot makes it: its input read by the tool's own schema first */
const of = (name: keyof typeof computerTools, input: unknown) => (computerCalls[name] as (a: unknown) => { action?: { detail?: string }; steps?: unknown[] })(computerTools[name].input.parse(input));
const detail = (c: ReturnType<typeof of>) => JSON.parse(c.action!.detail!) as unknown;

describe('a screen tool’s call', () => {
  it('has one for every tool, each an action the computer takes', () => {
    const inputs: Record<keyof typeof computerTools, unknown> = {
      computer_batch: { steps: [{ do: 'click', label: 'Save' }] }, computer_open_app: { name: 'Files' }, computer_window: win, computer_click: win, computer_type: { text: 'a' }, computer_key: { key: 'enter' },
      computer_scroll: win, computer_drag: { ...win, from_x: 1, from_y: 2, to_x: 3, to_y: 4 }, computer_wait: {}, computer_screenshot: {}, computer_list_windows: {}, computer_list_apps: {}, computer_clipboard_read: {}, computer_clipboard_write: { text: 'a' },
    };
    expect(Object.keys(computerCalls)).toEqual(Object.keys(computerTools));
    for (const [name, input] of Object.entries(inputs)) {
      const c = of(name as keyof typeof computerTools, input);
      for (const a of c.steps ?? [c.action]) expect(ComputerActionSchema.safeParse(a).success, name).toBe(true);
    }
  });

  it('aims a click and holds its keys, and says how often', () => {
    expect(of('computer_click', { ...win, label: 'Save' })).toMatchObject({ action: { type: 'click', pid: 7, windowId: 9, label: 'Save' }, picture: true });
    expect(of('computer_click', { ...win, x: 1, y: 2, count: 2 })).toMatchObject({ action: { type: 'double_click', x: 1, y: 2 } });
    const right = of('computer_click', { ...win, element: '3', button: 'right', modifiers: ['ctrl'], look: 'none' });
    expect(right).toMatchObject({ action: { type: 'right_click', element: '3' }, look: 'none' });
    expect(detail(right)).toEqual({ button: 'right', count: 1, modifiers: ['ctrl'] });
    expect(of('computer_key', { key: 's', modifiers: ['ctrl', 'shift'] })).toMatchObject({ action: { type: 'key', key: 'ctrl+shift+s' } });
  });

  it('gives no picture with a list or the clipboard', () => {
    for (const [name, input] of [['computer_list_windows', { pid: 7 }], ['computer_list_apps', {}], ['computer_clipboard_read', {}], ['computer_clipboard_write', { text: 'a' }]] as const) expect(of(name, input)).toMatchObject({ picture: false });
    expect(detail(of('computer_list_windows', { pid: 7 }))).toEqual({ cmd: 'list_windows', pid: 7 });
  });

  it('keeps a batch’s steps in the window given or named, but for an app it opens', () => {
    expect(of('computer_batch', { ...win, steps: [{ do: 'open_app', app: 'Files' }, { do: 'type', label: 'Name', text: 'a' }, { do: 'key', key: 'ctrl+a', modifiers: ['ctrl', 'shift'] }], look: 'changes' })).toEqual({
      steps: [{ type: 'open_app', app: 'Files', detail: '{}' }, { type: 'type', text: 'a', pid: 7, windowId: 9, label: 'Name' }, { type: 'key', key: 'shift+ctrl+a', pid: 7, windowId: 9 }], look: 'changes',
    });
    expect(of('computer_batch', { app: 'Chrome', steps: [{ do: 'click', label: 'Go' }, { do: 'wait_for', text: 'Saved' }] })).toMatchObject({
      steps: [{ type: 'click', app: 'Chrome', label: 'Go' }, { type: 'wait', detail: JSON.stringify({ ms: 5000, until: { text: 'Saved' } }) }], look: 'auto',
    });
  });

  it('waits a fixed time, or until something shows or goes', () => {
    expect(of('computer_wait', {}).action!.detail).toBe('1000');
    expect(detail(of('computer_wait', { label: 'Done', gone: true }))).toEqual({ ms: 5000, until: { label: 'Done', gone: true } });
  });
});
