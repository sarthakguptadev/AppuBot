// The browser preview's Home page (`?main=today&today=demo`): a crew of bots with one of everything the page shows (a
// question, an approval, a sign-in, a failure, replies not read, a routine's result, a long task, things done, bots
// thinking, working and replying, routines due), set into the mock store once it is up. `&today=empty`: nothing today;
// `&today=new`: a new computer, its one bot and nothing else.
import { useEffect } from 'react';
import type { Bot, Message, PermissionRequest, Routine, Thread } from '@appubot/protocol';
import { getState, setState, useStore, type Conversation } from '../lib/store';
import { newThreadFor } from './mockData';

const CREW: [string, string, Bot['shape']][] = [
  ['Juno', '#EC4899', 'cloud'], ['Rivet', '#F97316', 'hex'], ['Quill', '#8B5CF6', 'drop'], ['Tally', '#10B981', 'squircle'],
  ['Nova', '#3B82F6', 'circle'], ['Scout', '#14B8A6', 'egg'], ['Pixel', '#EAB308', 'flower'], ['Echo', '#06B6D4', 'pill'],
];
const MIN = 60_000;

const SCOUT = `Found three places near the venue for the offsite, all with a meeting room for 40:

- **Taj Fort Aguada**: sea view, ₹14,200 a night, room for 40 seated
- **W Goa**: closest to the beach, ₹16,800, a projector and a stage
- **Alila Diwa**: quietest, ₹11,900, breakfast included

All three hold the dates until Monday. Alila is the best value; W has the better room for talks. Want me to book one, or ask each for a group rate first?`;

const NOVA = `**Morning brief, Friday**

- 3 meetings today, the first at 10:00 with Anna (Budget 2027)
- 2 new tasks in Asana: “Logo review” (due Friday) and “Q1 hiring plan”
- Rain from 4 pm: take an umbrella to the 5:30 dinner`;

function convo(messages: Message[]): Conversation {
  return { ids: messages.map((m) => m.id), byId: Object.fromEntries(messages.map((m) => [m.id, m])), loaded: true, loading: false, hasMore: false };
}

function apply(empty: boolean): void {
  const s = getState();
  const template = s.bots[0];
  if (!template) return;
  const now = Date.now();
  const bots: Bot[] = CREW.map(([name, color, shape], i) => ({ ...template, id: `demo_${name.toLowerCase()}`, slug: name.toLowerCase(), workspace: `/Users/sarthak/AppuBot/${name.toLowerCase()}`, name, color, shape, characterId: undefined, chief: false, pinned: false, createdAt: now - (i + 2) * 86_400_000 }));
  const bot = (name: string) => bots.find((b) => b.name === name)!;
  const threads: Thread[] = [];
  const convos: Record<string, Conversation> = {};
  const unread: Record<string, true> = {};
  const pending: PermissionRequest[] = [];
  const add = (name: string, id: string, title: string, extra: Partial<Thread>, messages: Omit<Message, 'threadId' | 'via' | 'updatedAt'>[] = []) => {
    const t = newThreadFor(bot(name), id, title, { createdAt: now - 3 * 60 * MIN, ...extra });
    threads.push(t);
    convos[id] = convo(messages.map((m) => ({ ...m, threadId: id, via: 'desktop', updatedAt: m.createdAt }) as Message));
    return t;
  };
  if (empty) { setState({ bots, threads: [], convo: {}, unread: {}, pendingPermissions: [], routines: [] }); return; }

  add('Juno', 't_juno', 'Flights home for Diwali', { status: 'waiting', lastActiveAt: now - 9 * MIN, updatedAt: now - 2 * MIN, lastMessagePreview: 'Aisle or window for the flight home?' }, [
    { id: 'm_juno_q', role: 'agent', status: 'streaming', createdAt: now - 2 * MIN, parts: [{ type: 'question', questionId: 'q_seat', question: 'Aisle or window for the flight home?', options: ['Aisle', 'Window', 'No preference'] }] },
  ]);
  add('Rivet', 't_rivet', 'Ship the pricing page', { status: 'running', lastActiveAt: now - 14 * MIN, updatedAt: now - 4 * MIN, lastMessagePreview: 'Ready to deploy.' });
  pending.push({ id: 'p_deploy', threadId: 't_rivet', botId: 'demo_rivet', title: 'Run `npm run deploy`', kind: 'execute', content: [], rawInput: { command: 'npm run deploy -- --prod' },
    options: [{ optionId: 'allow', name: 'Allow once', kind: 'allow_once' }, { optionId: 'always', name: 'Always allow', kind: 'allow_always' }, { optionId: 'reject', name: 'Reject', kind: 'reject_once' }], createdAt: now - 4 * MIN });
  add('Quill', 't_quill', 'Check in for Saturday', { status: 'waiting', lastActiveAt: now - 30 * MIN, updatedAt: now - 12 * MIN, lastMessagePreview: 'Sign in to IndiGo' }, [
    { id: 'm_quill_v', role: 'agent', status: 'streaming', createdAt: now - 12 * MIN, parts: [{ type: 'question', questionId: 'q_vault', question: 'Sign in to IndiGo', options: [], form: { kind: 'vault', fields: [], vault: { kind: 'login', saved: [] } } }] },
  ]);
  add('Tally', 't_tally', 'November invoices', { status: 'error', lastActiveAt: now - 40 * MIN, updatedAt: now - 38 * MIN, lastMessagePreview: 'Reconcile the November invoices with the bank statement' }, [
    { id: 'm_tally_u', role: 'user', status: 'complete', createdAt: now - 40 * MIN, parts: [{ type: 'text', text: 'Reconcile the November invoices with the bank statement' }] },
    { id: 'm_tally_a', role: 'agent', status: 'error', error: 'API Error: 529 {"type":"overloaded_error","message":"Overloaded"}', createdAt: now - 38 * MIN, parts: [] },
  ]);
  const scout = add('Scout', 't_scout', 'Offsite hotels in Goa', { lastActiveAt: now - 50 * MIN, updatedAt: now - 6 * MIN, lastMessagePreview: 'Found three places near the venue for the offsite, all with a meeting room for 40' }, [
    { id: 'm_scout', role: 'agent', status: 'complete', createdAt: now - 6 * MIN, parts: [{ type: 'text', text: SCOUT }] },
  ]);
  unread[scout.id] = true;
  const pixel = add('Pixel', 't_pixel', 'Logo for the launch', { lastActiveAt: now - 70 * MIN, updatedAt: now - 22 * MIN, lastMessagePreview: 'Three versions are in Files: the round one works best small.' }, [
    { id: 'm_pixel', role: 'agent', status: 'complete', createdAt: now - 22 * MIN, parts: [{ type: 'text', text: 'Three versions are in Files: the round one works best small.' }] },
  ]);
  unread[pixel.id] = true;
  add('Nova', 't_nova', 'Morning brief', { source: 'routine', lastActiveAt: now - 3 * 60 * MIN, updatedAt: now - 95 * MIN, lastMessagePreview: 'Morning brief, Friday' }, [
    { id: 'm_nova', role: 'agent', status: 'complete', createdAt: now - 95 * MIN, parts: [{ type: 'text', text: NOVA }] },
  ]);
  add('Quill', 't_quill_deck', 'Board deck from the Q3 numbers', { lastActiveAt: now - 2 * 60 * MIN, updatedAt: now - 104 * MIN, lastMessagePreview: 'The deck is ready: 14 slides, in Files as Q3-board.pptx.' }, [
    { id: 'm_deck', role: 'agent', status: 'complete', createdAt: now - 104 * MIN, parts: [{ type: 'text', text: 'The deck is ready: 14 slides, in Files as **Q3-board.pptx**. The revenue chart is on slide 4 and the hiring plan on slide 11.' }] },
  ]);
  add('Rivet', 't_rivet_fix', 'Fix the signup typo', { lastActiveAt: now - 4 * 60 * MIN, updatedAt: now - 4 * 60 * MIN + 40_000, lastMessagePreview: 'Fixed and pushed.' });
  add('Juno', 't_juno_cab', 'Cab to the airport', { lastActiveAt: now - 6 * 60 * MIN, updatedAt: now - 6 * 60 * MIN + 30_000, lastMessagePreview: 'Booked for 6:15 am, pickup at home.' });
  // the Home page's bots at work: thinking, at a step, replying
  add('Nova', 't_nova_week', 'Plan next week', { status: 'running', lastActiveAt: now - 3 * MIN, updatedAt: now - 10_000, lastMessagePreview: 'Plan next week around the board meeting' }, [
    { id: 'm_nova_wu', role: 'user', status: 'complete', createdAt: now - 3 * MIN, parts: [{ type: 'text', text: 'Plan next week around the board meeting' }] },
    { id: 'm_nova_wa', role: 'agent', status: 'streaming', createdAt: now - 3 * MIN + 2000, parts: [{ type: 'thought', text: 'The board meeting is on Wednesday…' }] },
  ]);
  add('Pixel', 't_pixel_banners', 'Banners for the launch', { status: 'running', lastActiveAt: now - 18 * MIN, updatedAt: now - 5_000, lastMessagePreview: 'Make the launch banners in three sizes' }, [
    { id: 'm_pixel_bu', role: 'user', status: 'complete', createdAt: now - 18 * MIN, parts: [{ type: 'text', text: 'Make the launch banners in three sizes' }] },
    { id: 'm_pixel_ba', role: 'agent', status: 'streaming', createdAt: now - 18 * MIN + 2000, parts: [{ type: 'tool_call', toolCallId: 'tc_banner', title: 'Edit banner-wide.svg', kind: 'edit', status: 'in_progress', content: [], locations: [{ path: '/Users/me/Launch/banner-wide.svg' }] }] },
  ]);
  add('Scout', 't_scout_visa', 'Visa checklist for Japan', { status: 'running', lastActiveAt: now - 6 * MIN, updatedAt: now - 2_000, lastMessagePreview: 'What do I need for a Japan visa?' }, [
    { id: 'm_scout_vu', role: 'user', status: 'complete', createdAt: now - 6 * MIN, parts: [{ type: 'text', text: 'What do I need for a Japan visa?' }] },
    { id: 'm_scout_va', role: 'agent', status: 'streaming', createdAt: now - 6 * MIN + 2000, parts: [{ type: 'tool_call', toolCallId: 'tc_visa', title: 'Search', kind: 'fetch', status: 'completed', content: [], locations: [], rawInput: { query: 'Japan tourist visa India' } }, { type: 'text', text: 'You need five things for the tourist visa:' }] },
  ]);
  const routine = (name: string, botName: string, extra: Partial<Routine>): Routine =>
    ({ id: `r_${name.toLowerCase().replace(/\W+/g, '_')}`, botId: bot(botName).id, name, prompt: name, schedule: '0 8 * * *', enabled: true, deliverTo: 'thread', createdAt: now - 9 * 86_400_000, updatedAt: now - 86_400_000, ...extra });
  const at = (h: number, m = 0, days = 0) => { const d = new Date(now); d.setDate(d.getDate() + days); d.setHours(h, m, 0, 0); return d.getTime(); };
  const routines: Routine[] = [
    routine('Morning brief', 'Nova', { lastRunAt: now - 95 * MIN, lastThreadId: 't_nova', nextRunAt: at(8, 0, 1) }),
    routine('Flight prices', 'Juno', { lastRunAt: now - 4 * 60 * MIN, nextRunAt: now + 25 * MIN }),
    routine('Inbox sweep', 'Scout', { lastRunAt: now - 2 * 60 * MIN, nextRunAt: now + 2 * 60 * MIN }),
    routine('Invoices due', 'Tally', { lastRunAt: now - 7 * 60 * MIN, nextRunAt: now + 5 * 60 * MIN }),
    routine('Design digest', 'Pixel', { nextRunAt: at(10, 0, 3) }),
  ];
  setState({ bots, threads, convo: convos, unread, pendingPermissions: pending, routines });
  // the mock computer holds them too, so answers, approvals and replies sent from the page go through
  void import('./MockGateway').then(({ mockGateway }) => {
    const g = mockGateway();
    if (!g) return;
    g.db.bots.push(...bots);
    g.db.threads.push(...threads);
    g.db.pendingPermissions.push(...pending);
    for (const [id, c] of Object.entries(convos)) g.messages[id] = c.ids.map((m) => structuredClone(c.byId[m]!));
  });
}

/** The preview's Today page from the address, set into the store once it is up; nothing outside the preview. */
export function useTodayDemo(): void {
  const hydrated = useStore((s) => s.hydrated);
  useEffect(() => {
    if (import.meta.env.VITE_APPUBOT_MOCK !== '1' || !hydrated) return;
    const state = new URLSearchParams(location.search).get('today');
    if (state !== 'demo' && state !== 'empty' && state !== 'new') return;
    // after the mock's own first events have landed; `new`: a new computer, its one bot and nothing else
    const t = setTimeout(() => (state === 'new' ? setState({ bots: getState().bots.slice(0, 1), threads: [], convo: {}, unread: {}, pendingPermissions: [], routines: [] }) : apply(state === 'empty')), 300);
    return () => clearTimeout(t);
  }, [hydrated]);
}
