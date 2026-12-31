/**
 * Dev-only: the ready boards (protocol dashboardTemplates.ts) with made-up figures, to look at them as boards in use
 * (`?main=dashboard&dashboard=template-business`), and as a bot first puts them up (`&dashboard=blank-business`, the
 * odd app connected). No figure here ever reaches a bot or a person's board.
 */
import { blankCard, dashboardTemplate, emptyLine, templateCards, type DashboardCard } from '@appubot/protocol';
import { IDS, ago } from './mockIds';

const day = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
const back = (n: number, step = 1) => Array.from({ length: n }, (_, i) => day((i - n + 1) * step));
const wave = (n: number, base: number, rise: number, wob: number, f = 0.9) => Array.from({ length: n }, (_, i) => Math.round(base + (rise * i) / n + wob * Math.sin(i * f) + wob * 0.6 * Math.sin(i * 2.3)));
const MONTHS = ['Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const SAMPLE: Record<string, Record<string, unknown>> = {
  business: {
    revenue: { value: '$18,240', caption: 'Up 12% on last month' }, customers: { value: 46, caption: '612 in all' }, orders: { value: 23, caption: '19 yesterday' }, unpaid: { value: '$3,150', caption: '4 invoices' },
    trend: { type: 'area', unit: 'USD', labels: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', ...MONTHS], series: [{ name: 'Revenue', values: [8200, 8900, 9400, 9100, 10800, 11900, 12400, 13900, 13600, 15200, 16300, 18240] }] },
    goal: { value: 18240, max: 24000, unit: 'USD', label: 'of $24,000' },
    products: { columns: ['Product', 'Sold', 'Revenue'], rows: [['Pro, monthly', 214, '$6,206'], ['Pro, yearly', 18, '$5,220'], ['Team', 31, '$3,689'], ['Starter', 187, '$1,683'], ['Setup call', 12, '$1,442']] },
    payments: { items: [{ text: 'Northwind Studio', meta: '$290', tone: 'ok' }, { text: 'Mira Patel', meta: '$29', tone: 'ok' }, { text: 'Oak & Pine', meta: '$119', tone: 'bad' }, { text: 'Hanna Berg', meta: '$29', tone: 'ok' }, { text: 'Lumen Labs', meta: '$290', tone: 'ok' }, { text: 'Joao Reis', meta: '$29', tone: 'ok' }] },
  },
  website: {
    week: { items: [{ label: 'Visitors', value: 12840, change: '9%', trend: 'up' }, { label: 'Page views', value: 31200, change: '6%', trend: 'up' }, { label: 'Average visit', value: '2m 14s', change: '4%', trend: 'up' }, { label: 'Bounce rate', value: 41, unit: '%', change: '2%', trend: 'down' }] },
    visitors: { type: 'area', labels: back(30), series: [{ name: 'Visitors', values: wave(30, 1300, 620, 190) }] },
    sources: { type: 'bar', horizontal: true, labels: ['Google', 'Direct', 'X', 'Newsletter', 'GitHub'], series: [{ name: 'Visitors', values: [5210, 3180, 1940, 1260, 880] }] },
    pages: { columns: ['Page', 'Views', 'Change'], rows: [['/', 9840, '+8%'], ['/pricing', 4210, '+14%'], ['/docs/start', 2980, '+3%'], ['/blog/launch', 1764, '−6%'], ['/download', 1302, '+9%']] },
    searches: { columns: ['Search', 'Clicks', 'Position'], rows: [['invoice app', 412, 3.2], ['send invoice free', 288, 4.1], ['invoice reminder', 196, 2.7], ['late fee template', 141, 6.4], ['quote to invoice', 97, 5.0]] },
    funnel: { type: 'funnel', labels: ['Visits', 'Sign-ups', 'First invoice', 'Paid'], series: [{ name: 'People', values: [4200, 1630, 610, 214] }] },
  },
  social: {
    followers: { items: [{ label: 'Instagram', value: 24300, change: '320', trend: 'up' }, { label: 'YouTube', value: 8120, change: '96', trend: 'up' }, { label: 'X', value: 5470, change: '41', trend: 'up' }, { label: 'LinkedIn', value: 3050, change: '12', trend: 'down' }] },
    growth: { type: 'line', labels: back(12, 7), series: [{ name: 'Instagram', values: wave(12, 19800, 4600, 120) }, { name: 'YouTube', values: wave(12, 6100, 2100, 80) }, { name: 'X', values: wave(12, 4500, 1000, 60) }] },
    pace: { value: 4, max: 5, label: 'of 5 posts' },
    top: { columns: ['Post', 'Views', 'Likes'], rows: [['Desk tour, winter', 48200, 3110], ['Three tools I dropped', 31900, 2040], ['Q&A: pricing', 18400, 960], ['Behind the shoot', 15100, 1220], ['Sketchbook 12', 9800, 870]] },
    replies: { items: [{ text: 'lena.makes: which lens is this?', meta: 'Instagram', tone: 'info' }, { text: 'Tom R: could you cover audio?', meta: 'YouTube', tone: 'info' }, { text: 'Collab request from Fieldnotes', meta: 'Instagram', tone: 'warn' }, { text: 'Where is the template linked?', meta: 'YouTube', tone: 'info' }, { text: 'Thanks from Studio Ono', meta: 'X', done: true }] },
    plan: { columns: [{ name: 'Ideas', cards: [{ text: 'A year of notebooks' }, { text: 'Reader setups' }] }, { name: 'Writing', tone: 'warn', cards: [{ text: 'How I plan a week', meta: 'YouTube' }] }, { name: 'Scheduled', tone: 'info', cards: [{ text: 'New year sale', meta: 'Tue 09:00' }, { text: 'Desk tour, part 2', meta: 'Thu 18:00' }] }, { name: 'Posted', tone: 'ok', cards: [{ text: 'Sketchbook 12', meta: '9.8K views' }] }] },
  },
  project: {
    open: { value: 34, caption: '7 in progress' }, overdue: { value: 3, caption: 'Oldest: Contracts, 5 days' }, done: { value: 12, caption: '9 last week' }, left: { value: 26, caption: 'Launch on 22 January' },
    tasks: { columns: [{ name: 'To do', cards: [{ text: 'Write the help pages', meta: 'Ana' }, { text: 'Price list', meta: 'Ravi' }] }, { name: 'Doing', tone: 'info', cards: [{ text: 'Checkout page', meta: 'Mei' }, { text: 'Move the data over', meta: 'Jonas' }] }, { name: 'Review', tone: 'warn', cards: [{ text: 'New logo', meta: 'Ana' }] }, { name: 'Done', tone: 'ok', cards: [{ text: 'Sign-in', meta: 'Mei' }, { text: 'Hosting set up', meta: 'Jonas' }] }] },
    timeline: { type: 'gantt', labels: [], series: [], tasks: [{ name: 'Research', start: day(-30), end: day(-18), group: 'Plan' }, { name: 'Design', start: day(-20), end: day(-4), group: 'Plan' }, { name: 'Build', start: day(-10), end: day(12), group: 'Make' }, { name: 'Move data', start: day(-2), end: day(8), group: 'Make' }, { name: 'Testing', start: day(8), end: day(20), group: 'Make' }, { name: 'Launch', start: day(20), end: day(26), group: 'Ship' }] },
    milestones: { items: [{ label: 'Design signed off', value: 100, tone: 'ok' }, { label: 'First version', value: 68 }, { label: 'Data moved', value: 35 }, { label: 'Help pages', value: 10, tone: 'warn' }] },
    news: { items: [{ time: '11:20', title: 'Checkout page ready to look at', tone: 'info' }, { time: '10:05', title: 'Sign-in done', tone: 'ok' }, { time: 'Fri', title: 'Contracts are late', detail: 'Waiting for the signed copy', tone: 'bad' }, { time: 'Thu', title: 'Hosting set up', tone: 'ok' }] },
  },
  day: {
    calendar: { items: [{ time: '09:30', title: 'Stand-up', detail: 'Video call with the team' }, { time: '11:00', title: 'Design review', detail: 'Mei, Ana', tone: 'info' }, { time: '13:00', title: 'Lunch with Jonas', detail: 'Cafe Ulm', tone: 'ok' }, { time: '15:30', title: 'Dentist', detail: 'Leave by 15:05', tone: 'warn' }, { time: '18:00', title: 'Yoga', detail: 'Studio 2' }] },
    todos: { items: [{ text: 'Send the quote to Oak & Pine', tone: 'warn', meta: 'Today' }, { text: 'Book the train to Leipzig', meta: 'Today' }, { text: 'Read Ana’s draft', meta: 'Today' }, { text: 'Water the plants', done: true }, { text: 'Pay the phone bill', done: true }] },
    weather: { value: 7, unit: '°C', caption: 'Berlin, dry until evening' }, unread: { value: 14, caption: '9 came today' },
    mail: { items: [{ text: 'Mira Patel: the contract', meta: '2 days', tone: 'warn' }, { text: 'Landlord: heating check', meta: '1 day' }, { text: 'Lumen Labs: a call next week?', meta: '5 h' }, { text: 'School: trip form', meta: '3 h' }] },
    next: { items: [{ text: 'Rent', meta: 'Mon', tone: 'warn' }, { text: 'Call with Lumen Labs', meta: 'Mon' }, { text: 'Dad’s birthday', meta: 'Tue', tone: 'info' }, { text: 'Tax papers to Hanna', meta: 'Wed' }] },
  },
  money: {
    spent: { value: '$2,314', caption: '$2,480 last month' }, income: { value: '$4,850', caption: 'Salary and one invoice' }, saved: { value: '$1,120', caption: '23% of income' }, subscriptions: { value: '$96', caption: '8 of them' },
    where: { type: 'pie', unit: 'USD', labels: ['Rent', 'Food', 'Transport', 'Fun', 'Health', 'Other'], series: [{ name: 'Spent', values: [1150, 468, 212, 190, 124, 170] }] },
    budget: { items: [{ label: 'Food', value: 468, max: 550 }, { label: 'Transport', value: 212, max: 220, tone: 'warn' }, { label: 'Fun', value: 190, max: 150, tone: 'bad' }, { label: 'Clothes', value: 40, max: 120 }] },
    months: { type: 'bar', unit: 'USD', labels: MONTHS, series: [{ name: 'Income', values: [4600, 4600, 5100, 4600, 4900, 4850] }, { name: 'Spending', values: [3900, 4100, 3700, 3650, 4200, 2314] }] },
    bills: { items: [{ text: 'Electricity, $84', meta: '2 days late', tone: 'bad' }, { text: 'Rent, $1,150', meta: 'Mon', tone: 'warn' }, { text: 'Internet, $35', meta: '4 Jan' }, { text: 'Car insurance, $61', meta: '9 Jan' }, { text: 'Gym, $29', done: true }] },
  },
  health: {
    days: { unit: 'habits', days: back(91).map((date, i) => ({ date, value: i % 17 === 0 ? 0 : Math.round(1.6 + 1.6 * Math.sin(i * 1.3) + (i / 91) * 1.6) })) },
    habits: { items: [{ label: 'Read 20 minutes', value: 5, max: 7, tone: 'ok' }, { label: 'Walk', value: 4, max: 5 }, { label: 'No phone in bed', value: 2, max: 7, tone: 'warn' }, { label: 'Stretch', value: 3, max: 4 }] },
    sleep: { value: '7h 20m', caption: '6h 55m on average' }, steps: { value: 8420, caption: 'Goal 10,000' },
    walked: { type: 'bar', labels: back(14), series: [{ name: 'Steps', values: [7200, 9100, 10400, 6800, 8800, 11200, 5400, 7900, 9700, 10100, 8300, 12050, 6100, 8420] }] },
    workouts: { items: [{ text: 'Run, 5.2 km', meta: 'Today', tone: 'ok' }, { text: 'Strength, 40 min', meta: 'Fri', tone: 'ok' }, { text: 'Yoga', meta: 'Wed', tone: 'ok' }, { text: 'Run, 4.8 km', meta: 'Tue', tone: 'ok' }] },
  },
  status: {
    uptime: { value: 99.97, unit: '%', caption: 'Last down 11 days ago' }, response: { value: 184, unit: 'ms', caption: 'Usually about 190' }, errors: { value: 6, caption: '4 people affected' }, deploy: { value: '2 h ago', caption: 'Faster search' },
    services: { items: [{ text: 'Website', meta: 'Up', tone: 'ok' }, { text: 'API', meta: 'Up', tone: 'ok' }, { text: 'Database', meta: 'Up', tone: 'ok' }, { text: 'Mail', meta: 'Slow', tone: 'warn' }, { text: 'Old admin', meta: 'Down', tone: 'bad' }] },
    speed: { type: 'line', labels: Array.from({ length: 24 }, (_, i) => `${String(i).padStart(2, '0')}:00`), series: [{ name: 'Milliseconds', values: wave(24, 172, 14, 18) }] },
    server: { items: [{ label: 'Processor', value: 34 }, { label: 'Memory', value: 61 }, { label: 'Disk', value: 84, tone: 'warn' }] },
    incidents: { items: [{ time: '08:12', title: 'Old admin is down', detail: 'Since 08:12', tone: 'bad' }, { time: 'Thu', title: 'Mail was slow', detail: '40 minutes', tone: 'warn' }, { time: '16 Dec', title: 'API restarted', detail: '2 minutes', tone: 'ok' }] },
  },
};

/** the board `template-<id>` (in use) or `blank-<id>` (just put up) asks for */
export function templateBoard(mode: string | null): DashboardCard[] | null {
  const m = /^(template|blank)-(\w+)$/.exec(mode ?? '');
  const board = m && dashboardTemplate(m[2]!);
  if (!m || !board) return null;
  return templateCards(board).map((c) => {
    const base = { id: `${board.id}-${c.id}`, title: c.title, w: c.w, h: c.h, botId: IDS.appu, updatedAt: ago(60_000) };
    return (m[1] === 'blank' ? { ...base, ...blankCard(c, emptyLine(c, ['googlecalendar', 'github'])) } : { ...base, kind: c.kind, data: SAMPLE[board.id]![c.id] }) as DashboardCard;
  });
}
