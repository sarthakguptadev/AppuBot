// What the drawing tools put down next: the draw tool's pen, marker or eraser and its ink, a new note's tone, a new
// shape and its fill. Shared by the tool bar (where it's picked) and the board (where it's used); kept while the app runs.
import { useSyncExternalStore } from 'react';
import type { WorkflowInk, WorkflowShapeKind, WorkflowTone } from '@appubot/protocol';
import { TOOL_KEYS, type DrawMode } from './annotations';
import type { Tool } from './Board';

export interface ToolStyle { draw: DrawMode; ink: WorkflowInk; note: WorkflowTone; shape: WorkflowShapeKind; fill: WorkflowInk }

let style: ToolStyle = { draw: 'pen', ink: 'ink', note: 'yellow', shape: 'rect', fill: 'ink' };
const subs = new Set<() => void>();
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const getToolStyle = (): ToolStyle => style;
export function setToolStyle(p: Partial<ToolStyle>): void {
  style = { ...style, ...p };
  for (const f of subs) f();
}
export const useToolStyle = (): ToolStyle => useSyncExternalStore(subscribe, getToolStyle, getToolStyle);

/** the tool a plain key picks (P, M and E also pick what the draw tool draws with), or null */
export function toolForKey(key: string): Tool | null {
  const k = TOOL_KEYS[key];
  if (!k) return null;
  if (k === 'pen' || k === 'marker' || k === 'eraser') { setToolStyle({ draw: k }); return 'draw'; }
  return k;
}
