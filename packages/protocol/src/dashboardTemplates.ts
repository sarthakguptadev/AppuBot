/**
 * The Dashboard's ready boards: each a whole board of cards from the kinds in `dashboard.ts`, sized to fill the 4
 * columns with no holes, with what goes in every card and where it can come from. A bot puts one up in a single call
 * (`agent.dashboard.board`) and fills it after; the empty Dashboard offers the same list. Only here are they written
 * down. A card with nothing in it yet is a note that says what it waits for (`blankCard`), so every app that draws
 * notes draws it.
 */
import {
  DASHBOARD_COLUMNS, DASHBOARD_ROWS_MAX, nearestSize,
  type DashboardBlank, type DashboardCardKind, type GridSize,
} from './dashboard';

/** the apps the cards name, by their slug in the app directory */
export const TEMPLATE_APPS = {
  asana: 'Asana', better_stack: 'Better Stack', clickup: 'ClickUp', cloudflare: 'Cloudflare', datadog: 'Datadog', exist: 'Exist',
  facebook: 'Facebook', freshbooks: 'FreshBooks', github: 'GitHub', gmail: 'Gmail', google_analytics: 'Google Analytics',
  google_search_console: 'Google Search Console', googlecalendar: 'Google Calendar', googlesheets: 'Google Sheets', googletasks: 'Google Tasks',
  habitica: 'Habitica', hubspot: 'HubSpot', instagram: 'Instagram', jira: 'Jira', linear: 'Linear', linkedin: 'LinkedIn', mixpanel: 'Mixpanel',
  notion: 'Notion', outlook: 'Outlook', paypal: 'PayPal', plaid: 'Plaid', plausible_analytics: 'Plausible', posthog: 'PostHog', quickbooks: 'QuickBooks',
  sentry: 'Sentry', shopify: 'Shopify', splitwise: 'Splitwise', square: 'Square', stripe: 'Stripe', ticktick: 'TickTick', todoist: 'Todoist',
  trello: 'Trello', twitter: 'X', uptimerobot: 'UptimeRobot', vercel: 'Vercel', xero: 'Xero', ynab: 'YNAB', youtube: 'YouTube',
} as const;
export type TemplateApp = keyof typeof TEMPLATE_APPS;

type ChartType = NonNullable<DashboardBlank['chart']>;
export interface TemplateCard extends GridSize {
  id: string;
  title: string;
  kind: DashboardCardKind;
  /** a chart card's type */
  chart?: ChartType;
  /** what data goes in it */
  shows: string;
  /** the apps it can come from, best first */
  apps?: readonly TemplateApp[];
  /** a web address or a command it can come from, or what to ask the person */
  url?: string;
  command?: string;
  ask?: string;
  /** what the card says while it is empty and no app of its is connected; left out: "Connect <its first app> to fill this" */
  empty?: string;
}
export interface DashboardTemplate {
  id: string;
  name: string;
  /** what it is for */
  about: string;
  cards: readonly TemplateCard[];
}

const SALES = ['stripe', 'shopify', 'square', 'paypal'] as const;
const VISITS = ['google_analytics', 'posthog', 'plausible_analytics', 'mixpanel'] as const;
const TASKS = ['linear', 'github', 'jira', 'asana', 'trello', 'clickup', 'notion'] as const;
const TODOS = ['todoist', 'googletasks', 'ticktick', 'notion'] as const;
const BANK = ['ynab', 'plaid', 'googlesheets', 'splitwise'] as const;
const HABITS = ['habitica', 'exist', 'googlesheets', 'notion'] as const;
const UPTIME = ['uptimerobot', 'better_stack', 'datadog'] as const;

export const DASHBOARD_TEMPLATES = [
  {
    id: 'business', name: 'Business', about: 'revenue, customers, orders and invoices',
    cards: [
      { id: 'revenue', title: 'Revenue this month', kind: 'number', w: 1, h: 1, shows: 'money taken since the 1st; caption: the change on the same days last month', apps: SALES },
      { id: 'customers', title: 'New customers', kind: 'number', w: 1, h: 1, shows: 'customers added this month; caption: the total', apps: ['stripe', 'shopify', 'hubspot', 'square'] },
      { id: 'orders', title: 'Orders today', kind: 'number', w: 1, h: 1, shows: 'orders or payments today; caption: yesterday\'s', apps: SALES },
      { id: 'unpaid', title: 'Unpaid invoices', kind: 'number', w: 1, h: 1, shows: 'the money still owed; caption: how many invoices', apps: ['quickbooks', 'xero', 'stripe', 'freshbooks'] },
      { id: 'trend', title: 'Revenue by month', kind: 'chart', chart: 'area', w: 3, h: 2, shows: 'revenue for each of the last 6 to 12 months', apps: ['stripe', 'shopify', 'quickbooks', 'googlesheets'] },
      { id: 'goal', title: 'Monthly goal', kind: 'gauge', w: 1, h: 2, shows: 'this month\'s revenue, with max: the goal', ask: 'their goal for the month', empty: 'Tell your bot this month\'s goal' },
      { id: 'products', title: 'Best sellers', kind: 'table', w: 2, h: 2, shows: 'product or plan, sold and revenue this month', apps: ['stripe', 'shopify', 'square'] },
      { id: 'payments', title: 'Latest payments', kind: 'list', w: 2, h: 2, shows: 'the last 6: who, the amount as meta, tone bad for a failed one', apps: SALES },
    ],
  },
  {
    id: 'website', name: 'Website traffic', about: 'visitors, sources, pages and sign-ups',
    cards: [
      { id: 'week', title: 'Last 7 days', kind: 'kpis', w: 4, h: 1, shows: 'visitors, page views, average visit and bounce rate, each with its change', apps: VISITS },
      { id: 'visitors', title: 'Visitors by day', kind: 'chart', chart: 'area', w: 4, h: 2, shows: 'visitors a day for 30 days', apps: VISITS },
      { id: 'sources', title: 'Where they come from', kind: 'chart', chart: 'bar', w: 2, h: 2, shows: 'visitors by source, horizontal bars, the top 6', apps: VISITS },
      { id: 'pages', title: 'Top pages', kind: 'table', w: 2, h: 2, shows: 'page, views and change, the top 6', apps: VISITS },
      { id: 'searches', title: 'Top searches', kind: 'table', w: 2, h: 2, shows: 'search words, clicks and position', apps: ['google_search_console'] },
      { id: 'funnel', title: 'From visit to sign-up', kind: 'chart', chart: 'funnel', w: 2, h: 2, shows: 'people at each step: visit, sign-up, first use, paid', apps: ['posthog', 'mixpanel', 'google_analytics'] },
    ],
  },
  {
    id: 'social', name: 'Social growth', about: 'followers, posts and what to answer',
    cards: [
      { id: 'followers', title: 'Followers', kind: 'kpis', w: 4, h: 1, shows: 'followers on each network, with the change this week', apps: ['instagram', 'youtube', 'twitter', 'linkedin', 'facebook'] },
      { id: 'growth', title: 'Growth', kind: 'chart', chart: 'line', w: 3, h: 2, shows: 'followers a week, a series for each network', apps: ['instagram', 'youtube', 'twitter', 'linkedin'] },
      { id: 'pace', title: 'Posts this week', kind: 'gauge', w: 1, h: 2, shows: 'posts out this week, with max: how many they want to post', ask: 'how often they want to post', empty: 'Tell your bot how often you want to post' },
      { id: 'top', title: 'Best posts', kind: 'table', w: 2, h: 2, shows: 'post, views and likes over 30 days, the top 5', apps: ['instagram', 'youtube', 'twitter', 'linkedin'] },
      { id: 'replies', title: 'To answer', kind: 'list', w: 2, h: 2, shows: 'comments and messages without an answer, the network as meta', apps: ['instagram', 'youtube', 'facebook', 'twitter'] },
      { id: 'plan', title: 'Content plan', kind: 'kanban', w: 4, h: 2, shows: 'columns Ideas, Writing, Scheduled and Posted', apps: ['notion', 'trello', 'googlesheets'], ask: 'what they plan to post' },
    ],
  },
  {
    id: 'project', name: 'Project', about: 'tasks, a timeline and what is due',
    cards: [
      { id: 'open', title: 'Open tasks', kind: 'number', w: 1, h: 1, shows: 'how many are open; caption: how many are in progress', apps: TASKS },
      { id: 'overdue', title: 'Overdue', kind: 'number', w: 1, h: 1, shows: 'tasks past their date; caption: the oldest one', apps: TASKS },
      { id: 'done', title: 'Done this week', kind: 'number', w: 1, h: 1, shows: 'tasks finished since Monday; caption: last week\'s', apps: TASKS },
      { id: 'left', title: 'Days to go', kind: 'number', w: 1, h: 1, shows: 'days to the deadline; caption: its date', ask: 'the project\'s deadline', empty: 'Tell your bot the deadline' },
      { id: 'tasks', title: 'Tasks', kind: 'kanban', w: 4, h: 2, shows: 'columns To do, Doing, Review and Done, who has each card as meta', apps: TASKS },
      { id: 'timeline', title: 'Timeline', kind: 'chart', chart: 'gantt', w: 2, h: 4, shows: 'the main pieces of work with start and end, grouped by phase', apps: ['linear', 'asana', 'jira', 'clickup'], ask: 'the main steps and their dates' },
      { id: 'milestones', title: 'Milestones', kind: 'progress', w: 2, h: 2, shows: 'how far each milestone is, in percent', apps: ['linear', 'github', 'asana', 'jira'] },
      { id: 'news', title: 'Latest changes', kind: 'timeline', w: 2, h: 2, shows: 'the last 5 things that moved, newest first', apps: ['github', 'linear', 'notion', 'asana'] },
    ],
  },
  {
    id: 'day', name: 'My day', about: 'calendar, to-dos, mail and weather',
    cards: [
      { id: 'calendar', title: 'Today', kind: 'timeline', w: 2, h: 3, shows: 'today\'s events in order: the start as time, where or with whom as detail', apps: ['googlecalendar', 'outlook'] },
      { id: 'todos', title: 'To-dos', kind: 'list', w: 2, h: 2, shows: 'what is due today, done ones ticked', apps: TODOS, ask: 'what they want to get done today' },
      { id: 'weather', title: 'Weather', kind: 'number', w: 1, h: 1, shows: 'the temperature now with unit "°C" or "°F"; caption: their city', url: 'https://api.open-meteo.com/v1/forecast?latitude=LAT&longitude=LON&current=temperature_2m (pick current.temperature_2m, every 30 minutes)', ask: 'their city, unless you know it', empty: 'Tell your bot your city' },
      { id: 'unread', title: 'Unread mail', kind: 'number', w: 1, h: 1, shows: 'unread in the inbox; caption: how many came today', apps: ['gmail', 'outlook'] },
      { id: 'mail', title: 'Mail to answer', kind: 'list', w: 2, h: 2, shows: 'the mails that wait for them: who and about what, the age as meta', apps: ['gmail', 'outlook'] },
      { id: 'next', title: 'Coming up', kind: 'list', w: 2, h: 2, shows: 'the next 3 days\' events and due dates, the day as meta', apps: ['googlecalendar', 'outlook', 'todoist'] },
    ],
  },
  {
    id: 'money', name: 'Money', about: 'spending, budget, bills and savings',
    cards: [
      { id: 'spent', title: 'Spent this month', kind: 'number', w: 1, h: 1, shows: 'spending since the 1st; caption: last month\'s by this day', apps: BANK },
      { id: 'income', title: 'Income', kind: 'number', w: 1, h: 1, shows: 'money in this month; caption: from where', apps: BANK },
      { id: 'saved', title: 'Saved', kind: 'number', w: 1, h: 1, shows: 'income less spending; caption: the share of income', apps: BANK },
      { id: 'subscriptions', title: 'Subscriptions', kind: 'number', w: 1, h: 1, shows: 'what they cost a month together; caption: how many', apps: ['ynab', 'plaid', 'gmail'] },
      { id: 'where', title: 'Where it goes', kind: 'chart', chart: 'pie', w: 2, h: 2, shows: 'this month by category, the top 6', apps: BANK },
      { id: 'budget', title: 'Budget', kind: 'progress', w: 2, h: 2, shows: 'spent of max for each category, tone warn near it and bad over it', apps: ['ynab', 'googlesheets'], ask: 'what they want to spend on each' },
      { id: 'months', title: 'Month by month', kind: 'chart', chart: 'bar', w: 2, h: 2, shows: 'income and spending, two series, 6 months', apps: BANK },
      { id: 'bills', title: 'Bills to pay', kind: 'list', w: 2, h: 2, shows: 'the next bills: name and amount, the due day as meta, tone bad when late', apps: ['ynab', 'gmail', 'googlesheets'], ask: 'which bills they pay and when' },
    ],
  },
  {
    id: 'health', name: 'Habits and health', about: 'habits, sleep, steps and workouts',
    cards: [
      { id: 'days', title: 'Habit days', kind: 'heatmap', w: 2, h: 3, shows: 'habits kept a day, the last 3 months', apps: HABITS, empty: 'Tell your bot which habits you keep' },
      { id: 'habits', title: 'This week', kind: 'progress', w: 2, h: 2, shows: 'days kept of the goal for each habit (value 3, max 5)', apps: HABITS, ask: 'the habits they want to keep and how often', empty: 'Tell your bot which habits you keep' },
      { id: 'sleep', title: 'Sleep', kind: 'number', w: 1, h: 1, shows: 'last night, "7h 20m"; caption: the week\'s average', apps: ['exist', 'googlesheets'], ask: 'how they slept', empty: 'Tell your bot how you slept' },
      { id: 'steps', title: 'Steps', kind: 'number', w: 1, h: 1, shows: 'today\'s steps; caption: the goal', apps: ['exist', 'googlesheets'], ask: 'their steps and goal', empty: 'Tell your bot your steps' },
      { id: 'walked', title: 'Steps by day', kind: 'chart', chart: 'bar', w: 2, h: 2, shows: 'steps a day for 14 days', apps: ['exist', 'googlesheets'], ask: 'their steps each evening', empty: 'Tell your bot your steps each evening' },
      { id: 'workouts', title: 'Workouts', kind: 'list', w: 2, h: 2, shows: 'the last workouts: what, the day as meta', apps: ['exist', 'googlecalendar', 'googlesheets'], ask: 'what they did', empty: 'Tell your bot when you work out' },
    ],
  },
  {
    id: 'status', name: 'Site and server status', about: 'uptime, speed, errors and disk',
    cards: [
      { id: 'uptime', title: 'Uptime', kind: 'number', w: 1, h: 1, shows: 'the last 30 days with unit "%"; caption: the last time it was down', apps: UPTIME, url: 'a status page\'s JSON' },
      { id: 'response', title: 'Response time', kind: 'number', w: 1, h: 1, shows: 'now, unit "ms"', apps: UPTIME, command: "curl -o /dev/null -s -w '%{time_total}' https://SITE | awk '{print int($1*1000)}' (every 5 minutes)", ask: 'the site\'s address, unless you know it', empty: 'Tell your bot the site\'s address' },
      { id: 'errors', title: 'Errors today', kind: 'number', w: 1, h: 1, shows: 'errors since midnight; caption: people affected', apps: ['sentry', 'datadog', 'posthog'] },
      { id: 'deploy', title: 'Last deploy', kind: 'number', w: 1, h: 1, shows: 'when, "2 h ago"; caption: what went out', apps: ['vercel', 'github', 'cloudflare'] },
      { id: 'services', title: 'Services', kind: 'list', w: 2, h: 2, shows: 'each site or service, "Up" or "Down" as meta, tone ok or bad', apps: UPTIME, ask: 'which sites and servers to watch' },
      { id: 'speed', title: 'Response over time', kind: 'chart', chart: 'line', w: 2, h: 2, shows: 'milliseconds an hour, 24 hours', apps: ['datadog', 'better_stack', 'uptimerobot'] },
      { id: 'server', title: 'Server', kind: 'progress', w: 2, h: 2, shows: 'processor, memory and disk used, in percent, tone warn from 80', apps: ['datadog', 'better_stack'], command: 'a command that prints {"items": [{"label": "Disk", "value": 62}, …]}, on a computer you reach', ask: 'how to reach the server' },
      { id: 'incidents', title: 'Incidents', kind: 'timeline', w: 2, h: 2, shows: 'the last 5: when, what broke, how long as detail, tone bad while open', apps: ['uptimerobot', 'better_stack', 'sentry', 'datadog'] },
    ],
  },
] as const satisfies readonly DashboardTemplate[];
export type DashboardTemplateId = (typeof DASHBOARD_TEMPLATES)[number]['id'];
export const DASHBOARD_TEMPLATE_IDS = DASHBOARD_TEMPLATES.map((t) => t.id) as [DashboardTemplateId, ...DashboardTemplateId[]];
export const dashboardTemplate = (id: string): DashboardTemplate | undefined => DASHBOARD_TEMPLATES.find((t) => t.id === id);

/* ---------- where the cards land ---------- */

/** each card's first cell when they are packed densely in order, as the board's grid does it, and how many rows that takes */
export function packBoard(cards: readonly GridSize[]): { at: { x: number; y: number }[]; rows: number; holes: number } {
  const taken: boolean[][] = [];
  const free = (x: number, y: number, s: GridSize): boolean => {
    if (x + s.w > DASHBOARD_COLUMNS) return false;
    for (let r = y; r < y + s.h; r++) for (let c = x; c < x + s.w; c++) if (taken[r]?.[c]) return false;
    return true;
  };
  const at = cards.map((s) => {
    for (let y = 0; ; y++) {
      for (let x = 0; x < DASHBOARD_COLUMNS; x++) {
        if (!free(x, y, s)) continue;
        for (let r = y; r < y + s.h; r++) { taken[r] ??= []; for (let c = x; c < x + s.w; c++) taken[r]![c] = true; }
        return { x, y };
      }
    }
  });
  const rows = taken.length;
  return { at, rows, holes: rows * DASHBOARD_COLUMNS - cards.reduce((n, s) => n + s.w * s.h, 0) };
}

/** the cards with a few of them a column or a row bigger, the fewest steps that leave no hole (as they are when three don't) */
export function closeHoles<T extends GridSize>(cards: readonly T[]): T[] {
  let tries: T[][] = [[...cards]];
  for (let step = 0; step <= 3; step++) {
    const full = tries.find((t) => packBoard(t).holes === 0);
    if (full) return full;
    if (step < 3) tries = tries.flatMap((t) => t.flatMap((c, i) => [{ ...c, w: c.w + 1 }, { ...c, h: c.h + 1 }]
      .filter((g) => g.w <= DASHBOARD_COLUMNS && g.h <= DASHBOARD_ROWS_MAX).map((g) => t.map((x, j) => (j === i ? g : x)))));
  }
  return [...cards];
}

/** a template's cards without the ones left out, still with no holes */
export function templateCards(t: DashboardTemplate, leaveOut: readonly string[] = []): TemplateCard[] {
  const kept = t.cards.filter((c) => !leaveOut.includes(c.id));
  return kept.length === t.cards.length ? [...kept] : closeHoles(kept);
}

/** what an empty card says: which app fills it (one that is connected, else the first to connect), or what to tell the bot */
export function emptyLine(c: TemplateCard, connected: readonly string[] = []): string {
  const has = c.apps?.find((a) => connected.includes(a));
  if (has) return `Waiting for ${TEMPLATE_APPS[has]}`;
  if (c.empty) return c.empty;
  return c.apps?.length ? `Connect ${TEMPLATE_APPS[c.apps[0]!]} to fill this` : 'Nothing here yet';
}
/** a card with nothing in it yet: a note with its line, and the kind it will be, which newer apps draw faintly behind it */
export const blankCard = (c: Pick<TemplateCard, 'kind' | 'chart'>, line: string): { kind: 'note'; data: { text: string; blank: DashboardBlank } } =>
  ({ kind: 'note', data: { text: line, blank: { kind: c.kind, ...(c.chart ? { chart: c.chart } : {}) } } });

/** whether a template's card may be the size it is given (a chart by its type) */
export const templateSizeFits = (c: TemplateCard): boolean => {
  const s = nearestSize(c.kind, c.chart ? { type: c.chart } : {}, c.w, c.h);
  return s?.w === c.w && s.h === c.h;
};
