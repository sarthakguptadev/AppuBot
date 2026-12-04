// What the windows over other apps share (push to talk, the bots at the top of the screen, the dock; main's
// `electron/floating.ts›): a see-through page that reports its content's size so the window fits it, lets clicks
// through around it, and reads which bots are working or need you.
import { useCallback, useEffect, useRef } from 'react';
import { buildRoster, type RosterRow } from '@appubot/chat-core';
import type { Bot, Message, PermissionRequest, Thread } from '@appubot/protocol';
import { native } from '../../lib/native';
import './floating.css';

/**
 * The page of a floating window: marks the document (its see-through background), lets clicks through wherever the
 * pointer isn't over something marked `data-float-hit› or a menu, and returns the ref for its stage, whose size is reported
 * whenever it changes (a page that swaps its stage element keeps reporting the new one).
 */
export function useFloatingWindow(view: 'talk' | 'glance' | 'dock'): (el: HTMLElement | null) => void {
  useEffect(() => { document.documentElement.dataset.view = view; }, [view]);
  const observer = useRef<ResizeObserver | null>(null);
  const stage = useCallback((el: HTMLElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!el) return;
    const report = () => native().floatSize({ width: el.offsetWidth, height: el.offsetHeight });
    report();
    observer.current = new ResizeObserver(report);
    observer.current.observe(el);
  }, []);
  useEffect(() => () => observer.current?.disconnect(), []);
  useEffect(() => {
    let ignoring: boolean | null = null;
    const onMove = (e: MouseEvent) => {
      const hit = e.target instanceof Element && !!e.target.closest('[data-float-hit], [role="menu"]');
      if (ignoring === !hit) return;
      ignoring = !hit;
      native().floatIgnore(!hit);
    };
    document.addEventListener('mousemove', onMove);
    return () => document.removeEventListener('mousemove', onMove);
  }, []);
  return stage;
}

const RANK = { 'needs-you': 0, working: 1 } as const;

/** Every bot with what it is doing: those that need you first, then those working, then the rest as they were. */
export function botActivity(bots: readonly Bot[], threads: readonly Thread[], pending: readonly PermissionRequest[]): RosterRow[] {
  const rows = buildRoster(bots, threads, { unread: {}, waiting: new Set(pending.map((p) => p.threadId)) });
  return rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => (a.r.presence ? RANK[a.r.presence] : 2) - (b.r.presence ? RANK[b.r.presence] : 2) || a.i - b.i)
    .map(({ r }) => r);
}

/** What a message says, its text parts joined (tool calls, pictures and the rest left out). */
export function messageText(m: Pick<Message, 'parts'>): string {
  return m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n\n').trim();
}
