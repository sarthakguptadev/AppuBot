/**
 * What each screen tool (`computerTools`) asks of the computer: one action, or a batch's steps. The bridge sends it to
 * its own computer's gateway; whoever offers these tools for a computer elsewhere sends the same there.
 */
import type { z } from 'zod';
import type { ComputerAction } from '@appubot/protocol';
import type { BatchStep, computerTools } from './tools';

type Tools = typeof computerTools;
type Input<K extends keyof Tools> = z.infer<Tools[K]['input']>;
export type ScreenCall =
  /** `picture`: the answer's picture is the bot's to see */
  | { action: ComputerAction; look?: 'picture' | 'changes' | 'elements' | 'none'; picture: boolean }
  | { steps: ComputerAction[]; look: Input<'computer_batch'>['look'] };

/** what a step waits for (wait_for, computer_wait with a label or text), as the gateway takes it in the action's detail */
const until = (a: { label?: string; text?: string; gone?: boolean }): { label?: string; text?: string; gone?: boolean } | undefined =>
  (a.label !== undefined || a.text !== undefined ? { ...(a.label !== undefined ? { label: a.label } : { text: a.text }), ...(a.gone ? { gone: true } : {}) } : undefined);

/** a step of computer_batch as the gateway's action */
export function stepAction(st: BatchStep, pid: number | undefined, windowId: number | undefined): ComputerAction {
  const at = { pid, windowId, x: st.x, y: st.y, element: st.element, label: st.label, front: st.front };
  switch (st.do) {
    case 'click': return { type: st.count === 2 ? 'double_click' : 'click', ...at, detail: st.modifiers?.length || st.count === 3 ? JSON.stringify({ ...(st.count === 3 ? { count: 3 } : {}), ...(st.modifiers?.length ? { modifiers: st.modifiers } : {}) }) : undefined };
    case 'double_click': return { type: 'double_click', ...at };
    case 'right_click': return { type: 'right_click', ...at };
    case 'type': return { type: 'type', text: st.text ?? '', pid, windowId, element: st.element, label: st.label, front: st.front };
    // modifiers given beside the key (as computer_key takes them) are held too, not dropped
    case 'key': return { type: 'key', key: [...(st.modifiers ?? []).filter((m) => !(st.key ?? '').toLowerCase().split('+').includes(m)), st.key ?? ''].join('+'), pid, windowId, front: st.front };
    case 'scroll': return { type: 'scroll', ...at, detail: JSON.stringify({ direction: st.direction ?? 'down', amount: st.amount ?? 5 }) };
    case 'drag': return { type: 'drag', pid, windowId, x: st.x, y: st.y, toX: st.to_x, toY: st.to_y };
    case 'wait': return { type: 'wait', pid, windowId, detail: String(st.ms ?? 1000) };
    case 'wait_for': return { type: 'wait', pid, windowId, detail: JSON.stringify({ ms: st.ms ?? 5000, until: until(st) ?? {} }) };
    case 'scroll_to': return { type: 'scroll', pid, windowId, x: st.x, y: st.y, front: st.front, detail: JSON.stringify({ ...(st.direction ? { direction: st.direction } : {}), until: { label: st.label ?? st.text ?? '' } }) };
    case 'open_app': return { type: 'open_app', app: st.app, detail: JSON.stringify({}) };
  }
}

// pointer tools: a label, an element of the latest snapshot or a point of the window picture (where the bot's cursor is drawn)
const target = (a: { pid: number; window_id: number; x?: number; y?: number; element?: string; label?: string }) => ({ pid: a.pid, windowId: a.window_id, x: a.x, y: a.y, element: a.element, label: a.label });

export const computerCalls: { [K in keyof Tools]: (a: Input<K>) => ScreenCall } = {
  computer_batch: (a) => {
    const steps = a.steps.map((st) => stepAction(st, st.do === 'open_app' ? undefined : a.pid, st.do === 'open_app' ? undefined : a.window_id));
    // a window named instead of given: the first step finds it, the later ones stay in it
    const first = steps[0];
    if (a.app && a.pid === undefined && a.window_id === undefined && first && first.type !== 'open_app') first.app = a.app;
    return { steps, look: a.look };
  },
  computer_open_app: (a) => ({ action: { type: 'open_app', app: a.name ?? a.bundle_id, detail: JSON.stringify({ bundle_id: a.bundle_id, url: a.url }) }, picture: true }),
  computer_window: (a) => ({ action: { type: 'window', pid: a.pid, windowId: a.window_id, ...(a.app && a.pid === undefined ? { app: a.app } : {}), detail: JSON.stringify({ max_elements: a.max_elements, ...(a.changes ? { changes: true } : {}) }) }, picture: true }),
  computer_click: (a) => ({ action: { type: a.count === 2 ? 'double_click' : a.button === 'right' ? 'right_click' : 'click', ...target(a), front: a.front, detail: JSON.stringify({ button: a.button, count: a.count, modifiers: a.modifiers }) }, look: a.look, picture: true }),
  computer_type: (a) => ({ action: { type: 'type', text: a.text, pid: a.pid, windowId: a.window_id, element: a.element, label: a.label, front: a.front }, look: a.look, picture: true }),
  computer_key: (a) => ({ action: { type: 'key', key: [...a.modifiers, a.key].join('+'), pid: a.pid, windowId: a.window_id, front: a.front }, look: a.look, picture: true }),
  computer_scroll: (a) => ({ action: { type: 'scroll', ...target(a), front: a.front, detail: JSON.stringify({ direction: a.direction, amount: a.amount }) }, look: a.look, picture: true }),
  computer_drag: (a) => ({ action: { type: 'drag', pid: a.pid, windowId: a.window_id, x: a.from_x, y: a.from_y, toX: a.to_x, toY: a.to_y, detail: String(a.duration_ms) }, picture: true }),
  computer_wait: (a) => ({ action: { type: 'wait', pid: a.pid, windowId: a.window_id, detail: until(a) ? JSON.stringify({ ms: a.ms ?? 5000, until: until(a) }) : String(a.ms ?? 1000) }, picture: true }),
  computer_screenshot: (a) => ({ action: { type: 'screenshot', detail: a.max_width ? String(a.max_width) : undefined }, picture: true }),
  computer_list_windows: (a) => ({ action: { type: 'other', detail: JSON.stringify({ cmd: 'list_windows', pid: a.pid }) }, picture: false }),
  computer_list_apps: (a) => ({ action: { type: 'other', detail: JSON.stringify({ cmd: 'list_apps', running_only: a.running_only }) }, picture: false }),
  computer_clipboard_read: () => ({ action: { type: 'clipboard', detail: JSON.stringify({ op: 'read' }) }, picture: false }),
  computer_clipboard_write: (a) => ({ action: { type: 'clipboard', text: a.text, detail: JSON.stringify({ op: 'write' }) }, picture: false }),
};
