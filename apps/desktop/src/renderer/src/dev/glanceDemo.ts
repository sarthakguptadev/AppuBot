// The browser preview's states of the bots at the top of the screen (`?view=glance&notch=<state>`): a crew of bots and
// what waits on the person, set into the mock store once it is up. `&glance=open` opens the panel, `&answer=typing`
// opens the first question's answer field, `&answer=sent` shows it answered.
import { useEffect, useMemo, useState } from 'react';
import type { Bot, Message, PermissionRequest, Thread } from '@appubot/protocol';
import { getState, setState, useStore, type Conversation } from '../lib/store';
import { newThreadFor } from './mockData';

export type GlanceDemoState = 'none' | 'rest' | 'question' | 'approval' | 'signin' | 'failed' | 'finished' | 'routine' | 'many' | 'clear';

export interface GlanceDemo {
  state: GlanceDemoState;
  open: boolean;
  answer: 'typing' | 'sent' | null;
  /** the bot the all-clear smile shows */
  clearBot: string | null;
  /** the ask \`answer\` acts on, and the words typed into it */
  askKey: string;
  draft: string;
  seed: { runs: Record<string, number> };
}

const CREW: [string, string, Bot['shape']][] = [
  ['Juno', '#EC4899', 'cloud'], ['Rivet', '#F97316', 'hex'], ['Quill', '#8B5CF6', 'drop'], ['Tally', '#10B981', 'squircle'],
  ['Nova', '#3B82F6', 'circle'], ['Scout', '#14B8A6', 'egg'], ['Pixel', '#EAB308', 'flower'],
];
const MIN = 60_000;

function convoOf(messages: Message[]): Conversation {
  return { ids: messages.map((m) => m.id), byId: Object.fromEntries(messages.map((m) => [m.id, m])), loaded: true, loading: false, hasMore: false };
}

function apply(state: GlanceDemoState): void {
  const s = getState();
  const template = s.bots[0];
  if (!template) return;
  const now = Date.now();
  const bots: Bot[] = state === 'none' ? [] : [
    ...s.bots.slice(0, 1),
    ...CREW.map(([name, color, shape], i) => ({ ...template, id: `demo_${name.toLowerCase()}`, slug: name.toLowerCase(), name, color, shape, characterId: undefined, chief: false, pinned: false, createdAt: now - (i + 2) * 86_400_000 })),
  ];
  const id = (name: string) => `demo_${name.toLowerCase()}`;
  const threads: Thread[] = bots.map((b, i) => newThreadFor(b, `t_${b.id}`, 'Chat', { status: 'idle', lastActiveAt: now - (i * 47 + 4) * MIN, updatedAt: now - (i * 47 + 4) * MIN }));
  const patch = (name: string, extra: Partial<Thread>) => { const t = threads.find((x) => x.botId === id(name))!; Object.assign(t, extra); return t; };
  const convo: Record<string, Conversation> = {};
  const unread: Record<string, true> = {};
  const pending: PermissionRequest[] = [];
  if (state === 'none') { setState({ bots, threads, convo: {}, unread: {}, pendingPermissions: [] }); return; }
  patch('Nova', { status: 'running', lastActiveAt: now - 3 * MIN });
  const question = () => {
    const t = patch('Juno', { status: 'waiting' });
    convo[t.id] = convoOf([{ id: 'm_q', threadId: t.id, role: 'agent', status: 'streaming', via: 'desktop', createdAt: now - 40_000, updatedAt: now - 40_000,
      parts: [{ type: 'question', questionId: 'q_seat', question: 'Aisle or window for the flight home?', options: ['Aisle', 'Window'] }] } as Message]);
  };
  const approval = () => {
    const t = patch('Rivet', { status: 'running' });
    pending.push({ id: 'p_demo', threadId: t.id, botId: id('Rivet'), title: 'Run `npm run deploy`', kind: 'execute', content: [], rawInput: { command: 'npm run deploy' },
      options: [{ optionId: 'allow', name: 'Allow once', kind: 'allow_once' }, { optionId: 'reject', name: 'Reject', kind: 'reject_once' }], createdAt: now - 20_000 });
  };
  const failed = () => { const t = patch('Tally', { status: 'error', updatedAt: now - 60_000 }); unread[t.id] = true; };
  if (state === 'question') question();
  if (state === 'approval') approval();
  const signin = () => {
    const t = patch('Quill', { status: 'waiting' });
    convo[t.id] = convoOf([{ id: 'm_v', threadId: t.id, role: 'agent', status: 'streaming', via: 'desktop', createdAt: now - 30_000, updatedAt: now - 30_000,
      parts: [{ type: 'question', questionId: 'q_vault', question: 'Sign in to the airline', options: [], form: { kind: 'vault', fields: [], vault: { kind: 'login', saved: [] } } }] } as Message]);
  };
  if (state === 'signin') signin();
  if (state === 'failed') failed();
  if (state === 'finished') { const t = patch('Scout', { updatedAt: now - 30_000 }); unread[t.id] = true; }
  if (state === 'routine') { const t = patch('Pixel', { source: 'routine', updatedAt: now - 30_000 }); unread[t.id] = true; }
  if (state === 'many') { question(); approval(); signin(); failed(); }
  // a fresh reply that never woke it (a quick one): the panel shows it as Replied
  unread[patch('Quill', {}).id] ??= true;
  if (state === 'signin' || state === 'many') delete unread[patch('Quill', {}).id];
  setState({ bots, threads, convo, unread, pendingPermissions: pending });
}

/** The preview's state from the address, set into the store once it is up; null outside the preview. */
export function useGlanceDemo(): GlanceDemo | null {
  const demo = useMemo<GlanceDemo | null>(() => {
    if (import.meta.env.VITE_APPUBOT_MOCK !== '1') return null;
    const q = new URLSearchParams(location.search);
    const state = q.get('notch') as GlanceDemoState | null;
    if (!state) return null;
    const answer = q.get('answer');
    return {
      state,
      open: q.get('glance') === 'open',
      answer: answer === 'typing' || answer === 'sent' ? answer : null,
      clearBot: state === 'clear' ? 'demo_juno' : null,
      askKey: 'q:q_seat',
      draft: 'Window, please',
      seed: { runs: { t_demo_scout: 6 * MIN } },
    };
  }, []);
  const hydrated = useStore((s) => s.hydrated);
  const [, setDone] = useState(false);
  useEffect(() => {
    if (!demo || !hydrated) return;
    // after the mock's own first events have landed
    const t = setTimeout(() => { apply(demo.state); setDone(true); }, 300);
    return () => clearTimeout(t);
  }, [demo, hydrated]);
  return demo;
}
