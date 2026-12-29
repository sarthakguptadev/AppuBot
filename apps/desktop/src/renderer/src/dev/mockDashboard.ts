/**
 * Dev-only: the Dashboard in the browser preview (`?main=dashboard`): a board of sample cards of every kind but a
 * picture, one of them with a refresh waiting for its Allow. `&dashboard=empty` starts with no cards, `&dashboard=rich`
 * with the richer kinds (code, a diagram, numbers in a row, a gauge, a heatmap, a timeline, a kanban board, a sound),
 * `&dashboard=charts` with a board of charts, `&dashboard=apps` with interactive cards (a slider-driven chart, a small game, one whose internet access waits for its
 * Allow) and a linked picture waiting for its Allow. An interactive card's page is drawn here as the gateway draws it
 * (`dashboardPageHtml`, framed by mockDocuments.ts).
 */
import { boardText, dashboardSourceKey, planBoard, defaultSize, moveInOrder, nearestSize, sizeFits, type Dashboard, type DashboardCard } from '@appubot/protocol';
import type { Handlers } from './mockHandlers';
import type { MockGateway } from './MockGateway';
import { GatewayError } from '../lib/gateway';
import { IDS, ago } from './mockIds';
import { templateBoard } from './mockTemplates';

type DashboardHandlers = Pick<Handlers, 'dashboard.get' | 'dashboard.move' | 'dashboard.resize' | 'dashboard.remove' | 'dashboard.restore' | 'dashboard.refresh' | 'dashboard.allow' | 'dashboard.deny' | 'dashboard.allowNetwork' | 'dashboard.denyNetwork' | 'agent.dashboard.list' | 'agent.dashboard.set' | 'agent.dashboard.board' | 'agent.dashboard.remove'>;

const MIN = 60_000;
const at = { updatedAt: ago(20 * MIN), botId: IDS.appu };

/** a card as the mocks write it: a place and a size on 12 columns of 64px rows */
type Placed = DashboardCard extends infer C ? (C extends DashboardCard ? Omit<C, 'w' | 'h'> & { x: number; y: number; w: number; h: number } : never) : never;

/** the mocks' cards in reading order, each sized for 4 columns of 136px rows as near as fits */
function onGrid(list: Placed[]): DashboardCard[] {
  return [...list].sort((a, b) => a.y - b.y || a.x - b.x).map(({ x: _x, y: _y, ...c }) => {
    const size = nearestSize(c.kind, c.data, Math.max(1, Math.round(c.w / 3)), Math.max(1, Math.round((c.h * 76) / 144))) ?? defaultSize(c.kind, c.data);
    return { ...c, ...size } as DashboardCard;
  });
}

function sample(): DashboardCard[] {
  return onGrid([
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
  ]);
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
  return onGrid([
    { ...at, id: 'kpis', title: 'This month', kind: 'kpis', x: 0, y: 0, w: 9, h: 2, data: { items: [{ label: 'MRR', value: '$12.4K', change: '+8.1%', trend: 'up' }, { label: 'Customers', value: 318, change: '+21', trend: 'up' }, { label: 'Churn', value: 1.9, unit: '%', change: '−0.3', trend: 'down' }, { label: 'NPS', value: 61, change: 'flat', trend: 'flat' }] } },
    { ...at, id: 'disk', title: 'Disk', kind: 'gauge', x: 9, y: 0, w: 3, h: 3, data: { value: 72, unit: '%', label: 'of 1 TB used', tone: 'warn' } },
    { ...at, id: 'query', title: 'Slow query', kind: 'code', x: 0, y: 2, w: 5, h: 5, data: { language: 'sql', filename: 'reports/monthly.sql', code: "-- the month's revenue by plan\nSELECT plan,\n       count(*)          AS customers,\n       sum(amount) / 100 AS revenue\nFROM invoices\nWHERE paid_at >= date_trunc('month', now())\nGROUP BY plan\nORDER BY revenue DESC;" } },
    { ...at, id: 'flow', title: 'Invoice flow', kind: 'mermaid', x: 5, y: 2, w: 4, h: 5, data: { source: 'graph TD\n  A[Order] --> B{Paid?}\n  B -- yes --> C[Invoice]\n  B -- no --> D[Reminder]\n  D --> B\n  C --> E[Ledger]' } },
    { ...at, id: 'deploys', title: 'Today', kind: 'timeline', x: 9, y: 3, w: 3, h: 4, data: { items: [{ time: '09:40', title: 'Deployed 1.4', tone: 'ok' }, { time: '11:02', title: 'Error rate up', detail: 'API p95 1.8 s', tone: 'bad' }, { time: '11:20', title: 'Rolled back', tone: 'warn' }, { time: '14:05', title: 'Deployed 1.4.1', tone: 'ok' }] } },
    { ...at, botId: IDS.ledger, id: 'commits', title: 'Commits', kind: 'heatmap', x: 0, y: 7, w: 5, h: 3, data: { unit: 'commits', days: commitDays() } },
    { ...at, id: 'board', title: 'Launch', kind: 'kanban', x: 5, y: 7, w: 7, h: 4, data: { columns: [{ name: 'To do', cards: [{ text: 'Write the release notes', meta: 'Thu' }, { text: 'Record the demo', tone: 'warn' }] }, { name: 'Doing', tone: 'info', cards: [{ text: 'Dashboard cards', meta: '3 of 4' }] }, { name: 'Done', tone: 'ok', cards: [{ text: 'Voice replies' }, { text: 'iMessage' }] }] } },
    { ...at, id: 'readme', title: 'How it works', kind: 'note', x: 0, y: 10, w: 5, h: 5, data: { text: 'Invoices go out on the 1st.\n\n```ts\nconst due = addDays(issued, 14);\n```\n\n```mermaid\ngraph LR\n  A[Issued] --> B[Due] --> C[Paid]\n```' } },
    { ...at, id: 'standup', title: 'Standup', kind: 'media', x: 5, y: 11, w: 4, h: 2, data: { url: '/files/f_6', type: 'audio', name: 'standup-2026-12-10.wav' } },
    { ...at, id: 'funnel', title: 'Sign-up funnel', kind: 'chart', x: 0, y: 15, w: 4, h: 4, data: { type: 'funnel', labels: ['Visits', 'Downloads', 'Sign-ups', 'Paid'], series: [{ name: 'People', values: [4200, 1630, 610, 95] }] } },
    { ...at, id: 'radar', title: 'Agents compared', kind: 'chart', x: 4, y: 15, w: 4, h: 4, data: { type: 'radar', labels: ['Speed', 'Cost', 'Quality', 'Tools', 'Context'], series: [{ name: 'Claude Code', values: [7, 5, 9, 8, 9] }, { name: 'Codex', values: [8, 7, 8, 6, 7] }] } },
    { ...at, id: 'scatter', title: 'Tickets: size and time', kind: 'chart', x: 8, y: 15, w: 4, h: 4, data: { type: 'scatter', labels: [], series: [{ name: 'Bugs', values: [], points: [[1, 2], [2, 3.5], [3, 3], [5, 6], [8, 7.5], [2, 1], [4, 5]] }, { name: 'Features', values: [], points: [[3, 8], [5, 12], [8, 15], [6, 9], [13, 22], [4, 7]] }] } },
  ]);
}

const INTEREST = `<style>
  .row{display:flex;align-items:center;gap:10px;margin:0 0 8px;font-size:12px;color:var(--muted)}
  .row b{color:var(--fg);font-weight:600;min-width:64px;text-align:right;font-variant-numeric:tabular-nums}
  input[type=range]{flex:1;-webkit-appearance:none;appearance:none;height:4px;margin:0;border-radius:2px;outline:none;background:linear-gradient(var(--c1),var(--c1)) 0/var(--p,50%) 100% no-repeat,var(--border)}
  input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:14px;height:14px;border-radius:50%;background:var(--c1);cursor:pointer}
  svg{display:block;width:100%;height:120px;margin-top:6px}
  .total{font-size:26px;font-weight:600;letter-spacing:-.03em;margin:2px 0 6px}
</style>
<div class="total" id="total"></div>
<div class="row">Monthly <input type="range" id="m" min="50" max="2000" step="50" value="500"><b id="mv"></b></div>
<div class="row">Return <input type="range" id="r" min="1" max="15" step="0.5" value="7"><b id="rv"></b></div>
<div class="row">Years <input type="range" id="y" min="1" max="40" value="20"><b id="yv"></b></div>
<svg id="chart" viewBox="0 0 300 120" preserveAspectRatio="none"></svg>
<script>
  const $ = (id) => document.getElementById(id);
  const fmt = (n) => '$' + (n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : n.toFixed(0));
  function draw() {
    const m = +$('m').value, r = +$('r').value / 100 / 12, y = +$('y').value;
    for (const s of document.querySelectorAll('input')) s.style.setProperty('--p', (s.value - s.min) / (s.max - s.min) * 100 + '%');
    $('mv').textContent = fmt(m); $('rv').textContent = $('r').value + '%'; $('yv').textContent = y;
    let v = 0, paid = 0; const bars = [];
    for (let i = 1; i <= y * 12; i++) { v = v * (1 + r) + m; paid += m; if (i % 12 === 0) bars.push([v, paid]); }
    $('total').textContent = fmt(v);
    const hi = Math.max(...bars.map((b) => b[0])), w = 300 / bars.length;
    $('chart').innerHTML = bars.map((b, i) => '<rect x="' + (i * w + 1) + '" width="' + Math.max(1, w - 2) + '" y="' + (120 - b[0] / hi * 116) + '" height="' + (b[0] / hi * 116) + '" rx="2" fill="var(--c1)"/>'
      + '<rect x="' + (i * w + 1) + '" width="' + Math.max(1, w - 2) + '" y="' + (120 - b[1] / hi * 116) + '" height="' + (b[1] / hi * 116) + '" rx="2" fill="var(--c2)" opacity=".55"/>').join('');
  }
  for (const id of ['m', 'r', 'y']) $(id).addEventListener('input', draw);
  draw();
</script>`;

const GAME = `<style>
  body{padding:0!important;user-select:none}
  #field{position:relative;height:100vh;cursor:crosshair;overflow:hidden}
  #hud{position:absolute;inset:12px 14px auto;display:flex;justify-content:space-between;font-size:12px;color:var(--muted);pointer-events:none}
  #hud b{color:var(--fg);font-size:18px;font-weight:600;font-variant-numeric:tabular-nums}
  #dot{position:absolute;width:34px;height:34px;border-radius:50%;background:var(--c1);box-shadow:0 0 0 6px color-mix(in srgb,var(--c1) 25%,transparent);transform:translate(-50%,-50%);transition:left .18s,top .18s}
  #go{position:absolute;inset:0;display:grid;place-items:center}
  #go[hidden]{display:none}
  #go button{background:var(--c1);color:#fff;font-weight:600;padding:8px 16px}
</style>
<div id="field"><div id="hud"><span>Score <b id="s">0</b></span><span>Time <b id="t">20</b></span></div><div id="dot" hidden></div><div id="go"><button id="start">Start</button></div></div>
<script>
  const f = document.getElementById('field'), dot = document.getElementById('dot'), go = document.getElementById('go');
  let score = 0, left = 0, timer = 0;
  const jump = () => { dot.style.left = (10 + Math.random() * 80) + '%'; dot.style.top = (25 + Math.random() * 65) + '%'; };
  dot.addEventListener('pointerdown', (e) => { e.stopPropagation(); if (!left) return; score++; document.getElementById('s').textContent = score; jump(); });
  document.getElementById('start').onclick = () => {
    score = 0; left = 20; document.getElementById('s').textContent = 0; document.getElementById('t').textContent = left;
    go.hidden = true; dot.hidden = false; jump();
    clearInterval(timer);
    timer = setInterval(() => { left--; document.getElementById('t').textContent = left; if (left % 2 === 0) jump(); if (!left) { clearInterval(timer); dot.hidden = true; go.hidden = false; document.getElementById('start').textContent = 'Again'; } }, 1000);
  };
</script>`;

/** plain controls with no style of their own: what a card's page starts from */
const PLAIN = `<h3>Split the bill</h3><p><label>Total <input id="t" type="number" value="84" style="width:96px"></label> <label>People <select id="n"><option>2<option selected>3<option>4</select></label></p>
<label>Tip <input id="p" type="range" min="0" max="25" value="10"></label><p><label><input id="r" type="checkbox" checked>Round up</label></p>
<table><tr><th>Each pays</th><th>Tip</th></tr><tr><td><b id="e"></b></td><td id="q"></td></tr></table><p style="margin-top:12px"><button>Copy</button> <button disabled>Send</button></p>
<script>const g=(i)=>document.getElementById(i),f=()=>{const k=g('t').value*g('p').value/100,e=(+g('t').value+k)/g('n').value;g('e').textContent='$'+(g('r').checked?Math.ceil(e):e.toFixed(2));g('q').textContent='$'+k.toFixed(2)};document.addEventListener('input',f);f()</script>`;

const PRICES = `<div style="font-size:12px;color:var(--muted)">BTC</div><div id="p" style="font-size:26px;font-weight:600">…</div>
<script>fetch('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd').then((r) => r.json()).then((d) => { document.getElementById('p').textContent = '$' + d.bitcoin.usd.toLocaleString(); }).catch(() => { document.getElementById('p').textContent = 'Offline'; });</script>`;

/** numbers and notes the way a person's board fills up: two figures, each with a line under it, a note, a table, a list and a self-refreshing note */
function words(): DashboardCard[] {
  const ledger = { ...at, botId: IDS.ledger };
  return [
    { ...at, id: 'runs', title: 'Runs this week', kind: 'number', w: 1, h: 1, data: { value: 318, caption: 'Up 12% on last week' } },
    { ...at, id: 'spend', title: 'Spend this month', kind: 'number', w: 1, h: 1, request: 'what did we spend on agents this month', data: { value: '$61.40', caption: 'Of a $100 budget' } },
    { ...ledger, id: 'replies', title: 'Replies today', kind: 'note', w: 2, h: 1, request: 'Keep an eye on new replies', data: { text: 'Four leads answered today. Two want a demo next week, and one asked about pricing.' } },
    { ...at, id: 'week', title: 'This week', kind: 'note', w: 4, h: 2, request: 'Lay out my meetings for the week', data: { text: '| Time | Monday | Tuesday | Wednesday |\n| --- | --- | --- | --- |\n| 09:30 | Standup | | **Design review** |\n| 12:00 | **Lunch with Priya** | Invoices | |\n| 16:00 | | Read the [draft](https://example.com/draft) | Gym |' } },
    { ...ledger, id: 'todo', title: 'Open tasks', kind: 'note', w: 2, h: 1, request: 'Keep my open tasks here', data: { text: '- **Ship the release notes** \u2013 [PR 41](https://example.com/pr/41)\n- **Answer the GST notice** \u2013 [letter](https://example.com/letter)\n- Renew the domain' } },
    { ...ledger, id: 'disk', title: 'Disk use', kind: 'note', w: 2, h: 1, data: { text: 'Filesystem   Size  Used  Free\n/dev/sda1    145G  129G   16G\n/dev/sdb1    500G  212G  288G\nbackup ok 03:10' }, source: { kind: 'command', target: 'df -h /dev/sda1 /dev/sdb1', everyS: 900, allowed: true }, refreshedAt: ago(4 * MIN) },
  ];
}

/** charts the way a person's board fills up: figures, a line of three series by week, a budget gauge, bars lying sideways, a donut, a funnel and an area */
function charts(): DashboardCard[] {
  const ledger = { ...at, botId: IDS.ledger };
  const weeks = Array.from({ length: 11 }, (_, i) => new Date(Date.UTC(2026, 8, 20 + i * 7)).toISOString().slice(0, 10));
  const plus = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
  const days14 = Array.from({ length: 14 }, (_, i) => plus(i - 13));
  const candles = () => {
    let p = 96_400;
    return days14.map((_, i) => {
      const open = p;
      const close = Math.round(open * (1 + Math.sin(i * 1.7) * 0.018 + 0.004));
      p = close;
      return { open, close, high: Math.round(Math.max(open, close) * 1.009), low: Math.round(Math.min(open, close) * 0.99), volume: 18_000 + ((i * 7919) % 11) * 1_400 };
    });
  };
  const wave = (base: number, rise: number, wob: number) => weeks.map((_, i) => Math.round(base + rise * (i / 10) ** 2 + wob * Math.sin(i * 0.9)));
  return [
    { ...at, id: 'runs', title: 'Runs this week', kind: 'number', w: 1, h: 1, data: { value: 318, caption: 'Up 12% on last week' } },
    { ...at, id: 'spend', title: 'Spend this month', kind: 'number', w: 1, h: 1, request: 'what did we spend on agents this month', data: { value: '$61.40', caption: 'Of a $100 budget' } },
    { ...ledger, id: 'replies', title: 'Replies today', kind: 'note', w: 2, h: 1, request: 'Keep an eye on new replies', data: { text: 'Four leads answered today. Two want a demo next week, and one asked about pricing.' } },
    { ...at, id: 'weekly', title: 'Runs by bot', kind: 'chart', w: 3, h: 2, request: 'Chart how much each bot runs', data: { type: 'line', labels: weeks, series: [{ name: 'Appu', values: wave(64, 30, 3) }, { name: 'Ledger', values: wave(42, 56, 2) }, { name: 'Scout', values: wave(28, 2, 2) }] } },
    { ...ledger, id: 'budget', title: 'Budget this month', kind: 'gauge', w: 1, h: 2, data: { value: 61.4, max: 100, unit: 'USD', label: 'Spent' } },
    { ...ledger, id: 'tokens', title: 'Tokens by agent', kind: 'chart', w: 2, h: 2, request: 'Compare token use by agent', data: { type: 'bar', horizontal: true, labels: ['Claude Code', 'Codex', 'OpenCode', 'Grok'], series: [{ name: 'Tokens', values: [3_920_000, 2_610_000, 880_000, 350_000] }] } },
    { ...at, id: 'share', title: 'Token share', kind: 'chart', w: 2, h: 2, data: { type: 'pie', labels: ['Claude Code', 'Codex', 'OpenCode', 'Grok'], series: [{ name: 'Tokens', values: [3_920_000, 2_610_000, 880_000, 350_000] }] } },
    { ...ledger, id: 'leads', title: 'Lead funnel', kind: 'chart', w: 2, h: 2, request: 'Track the lead funnel', data: { type: 'funnel', labels: ['Sent', 'Opened', 'Replied', 'Booked', 'Won'], series: [{ name: 'Leads', values: [980, 640, 288, 74, 22] }] } },
    { ...at, id: 'weekspend', title: 'Spend per week', kind: 'chart', w: 2, h: 2, data: { type: 'area', unit: 'USD', labels: weeks, series: [{ name: 'Spend', values: wave(14, 12, 1.2) }] } },
    { ...ledger, id: 'money', title: 'Where the money went', kind: 'chart', w: 2, h: 3, data: { type: 'sankey', unit: 'USD', labels: [], series: [], links: [
      { source: 'Revenue', target: 'Salaries', value: 5200 }, { source: 'Revenue', target: 'Software', value: 1400 }, { source: 'Revenue', target: 'Hosting', value: 900 }, { source: 'Revenue', target: 'Saved', value: 2500 },
      { source: 'Software', target: 'Design tools', value: 820 }, { source: 'Software', target: 'Analytics', value: 580 },
    ] } },
    { ...at, id: 'signups', title: 'Sign-ups', kind: 'note', w: 2, h: 3, data: { text: 'Sign-ups held up after the price change.\n\n```chart\ntype: bar\nweek,Sign-ups\nW1,42\nW2,51\nW3,47\nW4,63\nW5,70\n```' } },
    { ...at, id: 'btc', title: 'BTC this fortnight', kind: 'chart', w: 2, h: 3, data: { type: 'candlestick', unit: 'USD', labels: days14, series: [], candles: candles() } },
    { ...at, id: 'launch', title: 'Launch plan', kind: 'chart', w: 4, h: 4, request: 'Plan the launch', data: { type: 'gantt', labels: [], series: [], tasks: [
      { name: 'Write the brief', start: plus(-6), end: plus(-2), group: 'Content' }, { name: 'Record the film', start: plus(-1), end: plus(4), group: 'Content' },
      { name: 'Site update', start: plus(1), end: plus(6), group: 'Build' }, { name: 'Release build', start: plus(5), end: plus(8), group: 'Build' },
      { name: 'Announce', start: plus(9), end: plus(9), group: 'Content' }, { name: 'Follow-ups', start: plus(10), end: plus(15), group: 'Sales' },
    ] } },
  ];
}

function apps(): DashboardCard[] {
  return onGrid([
    { ...at, id: 'interest', title: 'Savings', kind: 'app', x: 0, y: 0, w: 5, h: 5, data: { html: INTEREST } },
    { ...at, id: 'game', title: 'Catch the dot', kind: 'app', x: 5, y: 0, w: 4, h: 5, data: { html: GAME } },
    { ...at, id: 'btc', title: 'Bitcoin', kind: 'app', x: 9, y: 0, w: 3, h: 3, data: { html: PRICES }, network: { origins: ['https://api.coingecko.com'], allowed: false } },
    { ...at, id: 'weather', title: 'Weather', kind: 'number', x: 9, y: 6, w: 3, h: 2, data: { value: '–', unit: '°C', caption: 'Pune' }, source: { kind: 'url', target: 'https://api.open-meteo.com/v1/forecast?latitude=18.52&longitude=73.86&current=temperature_2m', everyS: 1800, pick: 'current.temperature_2m', allowed: false } },
    { ...at, id: 'split', title: 'Dinner', kind: 'app', x: 0, y: 5, w: 5, h: 5, data: { html: PLAIN } },
    { ...at, id: 'cover', title: 'Cover art', kind: 'image', x: 9, y: 3, w: 3, h: 3, data: { url: 'https://images.example.com/cover.jpg' }, network: { origins: ['https://images.example.com'], allowed: false } },
  ]);
}

/** the cards as the mock has them now, for their pages (`dashboardPageHtml`) */
let current: DashboardCard[] = [];

/** an interactive card's page as the gateway draws it (core dashboard.ts `pageOf`); null for any other card */
export function dashboardPageHtml(id: string): string | null {
  const c = current.find((x) => x.id === id);
  return c?.kind === 'app' ? c.data.html : null;
}

/** where the window frames a card: an interactive card's page, as the gateway names it */
const withPage = (c: DashboardCard): DashboardCard => (c.kind === 'app' ? { ...c, page: `/dashboard-pages/${c.id}?at=${c.updatedAt}` } : c);

export function createDashboardHandlers(g: MockGateway): DashboardHandlers {
  const mode = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('dashboard') : null;
  let cards: DashboardCard[] = templateBoard(mode) ?? (mode === 'empty' ? [] : mode === 'rich' ? rich() : mode === 'apps' ? apps() : mode === 'words' ? words() : mode === 'charts' ? charts() : sample());
  current = cards;
  const board = (): Dashboard => ({ cards: cards.map(withPage) });
  const set = (next: DashboardCard[]): Dashboard => { cards = next; current = next; g.emit('dashboard.updated', board()); return board(); };
  const gone = new Map<string, { card: DashboardCard; index: number }>();
  const find = (id: string): DashboardCard => {
    const c = cards.find((x) => x.id === id);
    if (!c) throw new GatewayError('not_found', `No card "${id}" on the Dashboard`);
    return c;
  };
  return {
    'dashboard.get': () => { if (mode === 'fail') throw new GatewayError('internal', 'The Dashboard file can\'t be read'); return board(); },
    'dashboard.move': (p) => { find(p.id); const byId = new Map(cards.map((c) => [c.id, c])); return set(moveInOrder(cards.map((c) => c.id), p.id, p.before).map((x) => byId.get(x)!)); },
    'dashboard.resize': (p) => {
      const c = find(p.id);
      if (!sizeFits(c.kind, c.data, p.w, p.h)) throw new GatewayError('invalid_params', `A ${c.kind} card can't be ${p.w}×${p.h}.`);
      return set(cards.map((x) => (x.id === p.id ? { ...x, w: p.w, h: p.h } : x)));
    },
    'dashboard.remove': (p) => { gone.set(p.id, { card: find(p.id), index: cards.findIndex((c) => c.id === p.id) }); return set(cards.filter((c) => c.id !== p.id)); },
    'dashboard.restore': (p) => { const g0 = gone.get(p.id); if (!g0) throw new GatewayError('not_found', 'gone'); gone.delete(p.id); return set([...cards.slice(0, g0.index), g0.card, ...cards.slice(g0.index)]); },
    'dashboard.refresh': async (p) => {
      await new Promise((r) => setTimeout(r, 400));
      return set(cards.map((c) => (c.id === p.id ? { ...c, refreshedAt: Date.now() } : c)));
    },
    'dashboard.allow': (p) => {
      const c = find(p.id);
      if (!c.source || c.source.target !== p.target) throw new GatewayError('conflict', 'This card\'s refresh changed. Look at it again.');
      return set(cards.map((x) => (x.id === p.id && x.source ? { ...x, source: { ...x.source, allowed: true }, refreshedAt: Date.now() } : x)));
    },
    'dashboard.allowNetwork': (p) => set(cards.map((x) => (x.id === p.id && x.network ? { ...x, network: { ...x.network, allowed: true } } : x))),
    'dashboard.denyNetwork': (p) => set(cards.map((x) => { if (x.id !== p.id) return x; const { network: _n, ...rest } = x; return rest as DashboardCard; })),
    'dashboard.deny': (p) => set(cards.map((x) => { if (x.id !== p.id) return x; const { source: _s, ...rest } = x; return rest as DashboardCard; })),
    'agent.dashboard.list': () => ({ text: cards.map((c) => `- ${c.id} · ${c.kind} · "${c.title}"`).join('\n') || 'The Dashboard has no cards.' }),
    'agent.dashboard.set': (p) => {
      const id = p.id ?? `card_${Date.now().toString(36)}`;
      const old = cards.find((c) => c.id === id);
      const size = p.w || p.h ? nearestSize(p.kind, p.data, p.w ?? 1, p.h ?? 1) ?? defaultSize(p.kind, p.data) : old ? { w: old.w, h: old.h } : defaultSize(p.kind, p.data);
      const box = { id, ...size };
      const source = p.refresh ? { kind: p.refresh.url ? 'url' as const : 'command' as const, target: (p.refresh.url ?? p.refresh.command)!, everyS: Math.max(60, Math.round(p.refresh.everyMinutes * 60)) } : undefined;
      const allowed = !!source && !!old?.source && old.source.allowed && dashboardSourceKey(old.source) === dashboardSourceKey(source);
      const card = { ...box, title: p.title, kind: p.kind, data: p.data, updatedAt: Date.now(), ...(source ? { source: { ...source, allowed } } : {}) } as DashboardCard;
      set(old ? cards.map((c) => (c.id === id ? card : c)) : [...cards, card]);
      return { id, text: `Card "${p.title}" (id ${id}) is on the Dashboard.` };
    },
    'agent.dashboard.board': (p) => {
      const plan = planBoard(p, cards, () => false);
      const now = Date.now();
      const next = new Map(cards.map((c) => [c.id, c]));
      for (const { set: { id, title, kind, data, w, h } } of plan.steps) next.set(id!, { ...next.get(id!), id, title, kind, data, updatedAt: now, ...(w && h ? { w, h } : {}) } as DashboardCard);
      set([...next.values()]);
      return { text: boardText(p, plan, plan.steps.map((s) => ({ id: s.set.id! })), cards) };
    },
    'agent.dashboard.remove': (p) => { find(p.id); set(cards.filter((c) => c.id !== p.id)); return { text: 'Removed.' }; },
  };
}
