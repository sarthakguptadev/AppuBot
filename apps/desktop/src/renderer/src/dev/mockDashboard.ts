/**
 * Dev-only: the Dashboard in the browser preview (`?main=dashboard`): a board of sample cards of every kind but a
 * picture, one of them with a refresh waiting for its Allow. `&dashboard=empty` starts with no cards, `&dashboard=rich`
 * with the richer kinds (code, a diagram, numbers in a row, a gauge, a heatmap, a timeline, a kanban board, a sound).
 */
import { DASHBOARD_SIZES, clampBox, dashboardSourceKey, freeSpot, settleBoxes, type Dashboard, type DashboardCard } from '@appubot/protocol';
import type { Handlers } from './mockHandlers';
import type { MockGateway } from './MockGateway';
import { GatewayError } from '../lib/gateway';
import { IDS, ago } from './mockIds';

type DashboardHandlers = Pick<Handlers, 'dashboard.get' | 'dashboard.layout' | 'dashboard.remove' | 'dashboard.refresh' | 'dashboard.allow' | 'dashboard.deny' | 'agent.dashboard.list' | 'agent.dashboard.set' | 'agent.dashboard.remove'>;

const MIN = 60_000;
const at = { updatedAt: ago(20 * MIN), botId: IDS.appu };

function sample(): DashboardCard[] {
  return [
    { ...at, id: 'revenue', title: 'Revenue this month', kind: 'number', x: 0, y: 0, w: 3, h: 2, data: { value: '$12.4K', change: '+8.1%', trend: 'up', spark: [6.1, 6.8, 7.2, 7.0, 8.4, 9.1, 9.6, 10.2, 11.0, 11.4, 12.4] } },
    { ...at, id: 'users', title: 'Active users', kind: 'number', x: 3, y: 0, w: 3, h: 2, data: { value: 1284, change: '+6%', trend: 'up', spark: [910, 980, 1010, 1002, 1090, 1150, 1170, 1230, 1284] } },
    { ...at, id: 'issues', title: 'Open issues', kind: 'number', x: 6, y: 0, w: 3, h: 2, data: { value: 23, change: '−4 today', trend: 'down', spark: [31, 30, 29, 30, 28, 27, 27, 23] } },
    { ...at, id: 'uptime', title: 'Uptime', kind: 'number', x: 9, y: 0, w: 3, h: 2, data: { value: '99.98', unit: '%', change: '30 days', trend: 'flat' }, source: { kind: 'url', target: 'https://status.appu.bot/api/uptime.json', everyS: 300, pick: 'month', allowed: true }, refreshedAt: ago(2 * MIN) },
    { ...at, id: 'signups', title: 'Signups', kind: 'chart', x: 0, y: 2, w: 6, h: 4, data: { type: 'area', stacked: true, labels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], series: [{ name: 'Desktop', values: [42, 51, 48, 63, 70, 38, 35] }, { name: 'Phone', values: [18, 22, 25, 24, 31, 27, 22] }] } },
    { ...at, botId: IDS.ledger, id: 'agents', title: 'Tokens by agent', kind: 'chart', x: 6, y: 2, w: 3, h: 4, data: { type: 'pie', labels: ['Claude Code', 'Codex', 'OpenCode'], series: [{ name: 'Tokens', values: [612_000, 288_000, 94_000] }] } },
    { ...at, id: 'goals', title: 'This week', kind: 'progress', x: 9, y: 2, w: 3, h: 4, data: { items: [{ label: 'Release 1210', value: 72 }, { label: 'Docs', value: 40 }, { label: 'Invoices sent', value: 9, max: 12, tone: 'ok' }, { label: 'Support inbox', value: 85, tone: 'warn' }] } },
    { ...at, id: 'today', title: 'Today', kind: 'list', x: 0, y: 6, w: 4, h: 4, data: { items: [{ text: 'File October GST return', done: true, meta: '09:40' }, { text: 'Review Acme invoice', tone: 'warn', meta: 'Due 5 pm' }, { text: 'Reply to Anna about Budget 2027', tone: 'info' }, { text: 'Renew the domain', tone: 'bad', meta: '2 days' }, { text: 'Back up the photo library', done: true, meta: '07:12' }] } },
    { ...at, botId: IDS.ledger, id: 'pages', title: 'Top pages', kind: 'table', x: 4, y: 6, w: 5, h: 4, data: { columns: ['Page', 'Views', 'Change'], rows: [['/download', 4210, '+12%'], ['/agents', 2980, '+4%'], ['/compare', 1764, '−2%'], ['/pricing', 1302, '+9%'], ['/releases', 866, '+1%']] } },
    { ...at, id: 'prs', title: 'Open pull requests', kind: 'list', x: 9, y: 6, w: 3, h: 4, data: { items: [{ text: 'Dashboard page' }, { text: 'Voice: faster first word' }] }, source: { kind: 'command', target: "gh pr list --repo sarthakguptadev/AppuBot --json title -q '[.[].title]'", everyS: 900, allowed: false } },
    { ...at, id: 'notes', title: 'Release notes', kind: 'note', x: 0, y: 10, w: 6, h: 3, data: { text: '**2026.1210** goes out Thursday.\n\n- Dashboard page\n- Faster voice replies\n- iMessage through Photon' } },
  ];
}

/** a year of commits, quieter at weekends, a few days off */
function commitDays(): { date: string; value: number }[] {
  const out: { date: string; value: number }[] = [];
  const end = Date.UTC(2026, 11, 10);
  for (let i = 181; i >= 0; i--) {
    const t = end - i * 86_400_000;
    const wd = new Date(t).getUTCDay();
    const v = Math.round(((Math.sin(i * 1.7) + 1) * 3 + (i % 5)) * (wd === 0 || wd === 6 ? 0.25 : 1));
    out.push({ date: new Date(t).toISOString().slice(0, 10), value: i % 23 === 0 ? 0 : v });
  }
  return out;
}

function rich(): DashboardCard[] {
  return [
    { ...at, id: 'kpis', title: 'This month', kind: 'kpis', x: 0, y: 0, w: 9, h: 2, data: { items: [{ label: 'MRR', value: '$12.4K', change: '+8.1%', trend: 'up' }, { label: 'Customers', value: 318, change: '+21', trend: 'up' }, { label: 'Churn', value: 1.9, unit: '%', change: '−0.3', trend: 'down' }, { label: 'NPS', value: 61, change: 'flat', trend: 'flat' }] } },
    { ...at, id: 'disk', title: 'Disk', kind: 'gauge', x: 9, y: 0, w: 3, h: 3, data: { value: 72, unit: '%', label: 'of 1 TB used', tone: 'warn' } },
    { ...at, id: 'query', title: 'Slow query', kind: 'code', x: 0, y: 2, w: 5, h: 5, data: { language: 'sql', filename: 'reports/monthly.sql', code: "-- the month's revenue by plan\nSELECT plan,\n       count(*)          AS customers,\n       sum(amount) / 100 AS revenue\nFROM invoices\nWHERE paid_at >= date_trunc('month', now())\nGROUP BY plan\nORDER BY revenue DESC;" } },
    { ...at, id: 'flow', title: 'Invoice flow', kind: 'mermaid', x: 5, y: 2, w: 4, h: 5, data: { source: 'graph TD\n  A[Order] --> B{Paid?}\n  B -- yes --> C[Invoice]\n  B -- no --> D[Reminder]\n  D --> B\n  C --> E[Ledger]' } },
    { ...at, id: 'deploys', title: 'Today', kind: 'timeline', x: 9, y: 3, w: 3, h: 4, data: { items: [{ time: '09:40', title: 'Deployed 1.4', tone: 'ok' }, { time: '11:02', title: 'Error rate up', detail: 'API p95 1.8 s', tone: 'bad' }, { time: '11:20', title: 'Rolled back', tone: 'warn' }, { time: '14:05', title: 'Deployed 1.4.1', tone: 'ok' }] } },
    { ...at, botId: IDS.ledger, id: 'commits', title: 'Commits', kind: 'heatmap', x: 0, y: 7, w: 5, h: 3, data: { unit: 'commits', days: commitDays() } },
    { ...at, id: 'board', title: 'Launch', kind: 'kanban', x: 5, y: 7, w: 7, h: 4, data: { columns: [{ name: 'To do', cards: [{ text: 'Write the release notes', meta: 'Thu' }, { text: 'Record the demo', tone: 'warn' }] }, { name: 'Doing', tone: 'info', cards: [{ text: 'Dashboard cards', meta: '3 of 4' }] }, { name: 'Done', tone: 'ok', cards: [{ text: 'Voice replies' }, { text: 'iMessage' }] }] } },
    { ...at, id: 'readme', title: 'How it works', kind: 'note', x: 0, y: 10, w: 5, h: 5, data: { text: 'Invoices go out on the 1st.\n\n```ts\nconst due = addDays(issued, 14);\n```\n\n```mermaid\ngraph LR\n  A[Issued] --> B[Due] --> C[Paid]\n```' } },
    { ...at, id: 'standup', title: 'Standup', kind: 'media', x: 5, y: 11, w: 4, h: 2, data: { url: '/files/f_6', type: 'audio', name: 'standup-2026-12-10.wav' } },
  ];
}

export function createDashboardHandlers(g: MockGateway): DashboardHandlers {
  const mode = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('dashboard') : null;
  let cards: DashboardCard[] = mode === 'empty' ? [] : mode === 'rich' ? rich() : sample();
  const board = (): Dashboard => ({ cards });
  const set = (next: DashboardCard[]): Dashboard => { cards = next; g.emit('dashboard.updated', board()); return board(); };
  const find = (id: string): DashboardCard => {
    const c = cards.find((x) => x.id === id);
    if (!c) throw new GatewayError('not_found', `No card "${id}" on the Dashboard`);
    return c;
  };
  return {
    'dashboard.get': () => board(),
    'dashboard.layout': (p) => {
      const given = new Map(p.cards.map((c) => [c.id, c]));
      return set(settleBoxes(cards.map((c) => { const b = given.get(c.id); return b ? { ...c, x: b.x, y: b.y, w: b.w, h: b.h } : c; }), p.moved));
    },
    'dashboard.remove': (p) => { find(p.id); return set(settleBoxes(cards.filter((c) => c.id !== p.id))); },
    'dashboard.refresh': async (p) => {
      await new Promise((r) => setTimeout(r, 400));
      return set(cards.map((c) => (c.id === p.id ? { ...c, refreshedAt: Date.now() } : c)));
    },
    'dashboard.allow': (p) => {
      const c = find(p.id);
      if (!c.source || c.source.target !== p.target) throw new GatewayError('conflict', 'This card\'s refresh changed. Look at it again.');
      return set(cards.map((x) => (x.id === p.id && x.source ? { ...x, source: { ...x.source, allowed: true }, refreshedAt: Date.now() } : x)));
    },
    'dashboard.deny': (p) => set(cards.map((x) => { if (x.id !== p.id) return x; const { source: _s, ...rest } = x; return rest as DashboardCard; })),
    'agent.dashboard.list': () => ({ text: cards.map((c) => `- ${c.id} · ${c.kind} · "${c.title}"`).join('\n') || 'The Dashboard has no cards.' }),
    'agent.dashboard.set': (p) => {
      const id = p.id ?? `card_${Date.now().toString(36)}`;
      const old = cards.find((c) => c.id === id);
      const size = { w: p.w ?? DASHBOARD_SIZES[p.kind].w, h: p.h ?? DASHBOARD_SIZES[p.kind].h };
      const box = old ? clampBox({ id, x: old.x, y: old.y, ...size }) : clampBox({ id, ...freeSpot(cards, size.w, size.h), ...size });
      const source = p.refresh ? { kind: p.refresh.url ? 'url' as const : 'command' as const, target: (p.refresh.url ?? p.refresh.command)!, everyS: Math.max(60, Math.round(p.refresh.everyMinutes * 60)) } : undefined;
      const allowed = !!source && !!old?.source && old.source.allowed && dashboardSourceKey(old.source) === dashboardSourceKey(source);
      const card = { ...box, title: p.title, kind: p.kind, data: p.data, updatedAt: Date.now(), ...(source ? { source: { ...source, allowed } } : {}) } as DashboardCard;
      set(old ? cards.map((c) => (c.id === id ? card : c)) : [...cards, card]);
      return { id, text: `Card "${p.title}" (id ${id}) is on the Dashboard.` };
    },
    'agent.dashboard.remove': (p) => { find(p.id); set(cards.filter((c) => c.id !== p.id)); return { text: 'Removed.' }; },
  };
}
