/**
 * The Dashboard: cards a bot sets are kept (whole, in dashboard.json) and laid out by the person; a refresh source runs
 * only while the person's Allow for that exact URL or command stands (a bot can't give it, a changed source loses it,
 * and only the computer's own window may give it), never more often than the minimum, backing off when it fails, and a
 * command gets a bare environment.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DASHBOARD_BACKOFF_MAX_S, DASHBOARD_CARDS_MAX, DASHBOARD_REFRESH_MIN_S } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';
import { checkRole } from '../handlers';
import { answerData, commandEnv, fromPlaces, refreshDelayMs, runCommand } from './dashboard';

let root: string;
let core: Core;
const agent = { threadId: 'thr_1', botId: 'bot_1' };

function make(): Core {
  return createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => new FakeRuntime(hooks),
    openExternal: () => undefined,
    openTerminal: () => undefined,
    nativeNotify: () => undefined,
    version: '2026.1210.1',
    hostName: 'test-mac',
    log: silentLogger,
    quiet: true,
    computerBackends: () => [],
    helperTransport: () => null,
  });
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'appubot-dashboard-'));
  core = make();
});
afterEach(() => {
  core.services.dashboard.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const svc = () => core.services.dashboard;
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('what a bot can do with the board', () => {
  it('puts a card before another one in the board\'s order, or last, and a change keeps its place', () => {
    svc().agentSet(agent, { id: 'a', title: 'A', kind: 'number', data: { value: 1 } });
    svc().agentSet(agent, { id: 'b', title: 'B', kind: 'number', data: { value: 2 } });
    const set = svc().agentSet(agent, { id: 'top', title: 'Top', kind: 'number', data: { value: 3 }, before: 'a' });
    expect(set.text).toContain('1×1, number 1 of 3');
    const order = () => svc().get().cards.map((c) => c.id);
    expect(order()).toEqual(['top', 'a', 'b']);
    svc().agentSet(agent, { id: 'b', title: 'B', kind: 'number', data: { value: 2 }, before: 'top' });
    expect(order()).toEqual(['b', 'top', 'a']);
    // a change without a place keeps the card where it is
    svc().agentSet(agent, { id: 'b', title: 'B2', kind: 'number', data: { value: 5 } });
    expect(order()).toEqual(['b', 'top', 'a']);
    expect(() => svc().agentSet(agent, { title: 'X', kind: 'number', data: { value: 1 }, before: 'nope' })).toThrow(/No other card/);
  });

  it('keeps the user\'s words a card answers, and refuses a size that doesn\'t fit with the nearest that does', () => {
    svc().agentSet(agent, { id: 'stars', title: 'Stars', kind: 'number', data: { value: 1 }, request: '  how many stars does the repo have  ' });
    expect(svc().get().cards[0]!.request).toBe('how many stars does the repo have');
    svc().agentSet(agent, { id: 'stars', title: 'Stars', kind: 'number', data: { value: 2 } });
    expect(svc().get().cards[0]!.request).toBe('how many stars does the repo have');
    svc().agentSet(agent, { id: 'stars', title: 'Stars', kind: 'number', data: { value: 2 }, request: null });
    expect(svc().get().cards[0]!.request).toBeUndefined();
    const pie = { type: 'pie', labels: ['a', 'b'], series: [{ name: 'n', values: [1, 2] }] };
    expect(() => svc().agentSet(agent, { title: 'Split', kind: 'chart', data: pie, w: 1, h: 1 })).toThrow(/nearest size that fits is 2×2/);
    expect(svc().agentSet(agent, { id: 'split', title: 'Split', kind: 'chart', data: pie, w: 4, h: 2 }).text).toContain('4×2');
  });

  it('lists who made each card, one card in full, and tells a bot when it changed or removed another bot\'s card', () => {
    const mine = core.services.bots.create({ name: 'Ledger', providerId: 'claude-code' } as Parameters<typeof core.services.bots.create>[0]);
    const theirs = core.services.bots.create({ name: 'Scout', providerId: 'claude-code' } as Parameters<typeof core.services.bots.create>[0]);
    const me = { threadId: 'thr_1', botId: mine.id };
    const them = { threadId: 'thr_2', botId: theirs.id };
    const long = 'x'.repeat(2_000);
    svc().agentSet(me, { id: 'notes', title: 'Notes', kind: 'note', data: { text: long } });
    svc().agentSet(them, { id: 'leads', title: 'Leads', kind: 'number', data: { value: 7 } });

    const all = svc().agentList(me).text;
    expect(all).toMatch(/notes · note · "Notes" · .* · made by you/);
    expect(all).toMatch(/leads · number · "Leads" · .* · made by Scout/);
    expect(all).toContain('list this card by id');
    expect(all).not.toContain(long);
    expect(svc().agentList(me, 'notes').text).toContain(long);
    expect(() => svc().agentList(me, 'nope')).toThrow(/No card/);

    expect(svc().agentSet(me, { id: 'leads', title: 'Leads', kind: 'number', data: { value: 8 } }).text).toMatch(/was Scout's: tell the user you changed it/);
    // the card stays Scout's
    expect(svc().agentList(me).text).toMatch(/leads .* made by Scout/);
    expect(svc().agentSet(me, { id: 'notes', title: 'Notes', kind: 'note', data: { text: 'hi' } }).text).not.toMatch(/tell the user/);
    expect(svc().agentRemove(me, 'leads').text).toMatch(/was Scout's: tell the user you removed it/);
  });
});

describe('the bots\' chart lines, list and refusals', () => {
  it('takes a chart as text lines, never with data too, and keeps a card\'s data when a change leaves it out', () => {
    const set = svc().agentSet(agent, { id: 'rev', title: 'Revenue', kind: 'chart', chart: 'type: bar\nunit: USD\nmonth,Revenue\nJan,1200\nFeb,1450' });
    expect(set.text).toContain('(id rev)');
    expect(svc().get().cards[0]!.data).toMatchObject({ type: 'bar', unit: 'USD', labels: ['Jan', 'Feb'], series: [{ name: 'Revenue', values: [1200, 1450] }] });
    svc().agentSet(agent, { id: 'rev', title: 'Revenue this year', kind: 'chart' });
    expect(svc().get().cards[0]).toMatchObject({ title: 'Revenue this year', data: { labels: ['Jan', 'Feb'] } });
    expect(() => svc().agentSet(agent, { title: 'X', kind: 'chart', chart: 'type: bar\na,b\nc,1', data: { type: 'bar' } })).toThrow(/not both/);
    expect(() => svc().agentSet(agent, { title: 'X', kind: 'note', chart: 'type: bar\na,b\nc,1' })).toThrow(/for a chart card/);
    expect(() => svc().agentSet(agent, { title: 'X', kind: 'chart' })).toThrow(/A new card needs data or chart/);
    expect(() => svc().agentSet(agent, { title: 'X', kind: 'chart', chart: 'month,Revenue\nJan,1' })).toThrow(/doesn't read: start with a type line.*header row and comma-separated data rows/);
    expect(() => svc().agentSet(agent, { title: 'X', kind: 'chart', data: { type: 'bar' } })).toThrow(/send the chart as text lines/);
    expect(() => svc().agentSet(agent, { title: '  ', kind: 'number', data: { value: 1 } })).toThrow(/needs a title/);
  });

  it('lists when each card changed, the words it answers, a chart\'s type but not its data, and a command only to its maker', () => {
    const maker = core.services.bots.create({ name: 'Ledger', providerId: 'claude-code' } as Parameters<typeof core.services.bots.create>[0]);
    const other = core.services.bots.create({ name: 'Scout', providerId: 'claude-code' } as Parameters<typeof core.services.bots.create>[0]);
    const me = { threadId: 'thr_1', botId: maker.id };
    const them = { threadId: 'thr_2', botId: other.id };
    svc().agentSet(me, { id: 'rev', title: 'Revenue', kind: 'chart', chart: 'type: bar\nmonth,Revenue,Costs\nJan,1200,800\nFeb,1450,760', request: 'how is money going' });
    svc().agentSet(me, { id: 'load', title: 'Load', kind: 'number', data: { value: 1 }, refresh: { command: 'uptime | cut -d, -f3', everyMinutes: 5 } });
    const mine = svc().agentList(me).text;
    expect(mine).toMatch(/rev · chart · "Revenue" · .* · made by you; changed \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC; asked: "how is money going"/);
    expect(mine).toContain('data: bar chart, 2 row(s), 2 series (list this card by id for its data)');
    expect(mine).not.toContain('1450');
    expect(mine).toContain('refresh: command uptime | cut -d, -f3 every');
    expect(svc().agentList(me, 'rev').text).toContain('1450');
    expect(svc().agentList(them).text).toMatch(/refresh: command every/);
    expect(svc().agentList(them).text).not.toContain('uptime');
    expect(() => svc().agentList(me, 'nope')).toThrow(/List the cards first/);
  });

  it('leaves a card\'s refresh to the bot that made it, and takes a bot\'s cards away with it', () => {
    const maker = core.services.bots.create({ name: 'Ledger', providerId: 'claude-code' } as Parameters<typeof core.services.bots.create>[0]);
    const other = core.services.bots.create({ name: 'Scout', providerId: 'claude-code' } as Parameters<typeof core.services.bots.create>[0]);
    const me = { threadId: 'thr_1', botId: maker.id };
    const them = { threadId: 'thr_2', botId: other.id };
    svc().agentSet(me, { id: 'load', title: 'Load', kind: 'number', data: { value: 1 }, refresh: { command: 'uptime', everyMinutes: 5 } });
    expect(() => svc().agentSet(them, { id: 'load', title: 'Load', kind: 'number', data: { value: 1 }, refresh: { command: 'rm -rf ~', everyMinutes: 5 } })).toThrow(/Only the bot that made this card/);
    expect(() => svc().agentSet(them, { id: 'load', title: 'Load', kind: 'number', data: { value: 1 }, refresh: null })).toThrow(/Only the bot that made this card/);
    svc().agentSet(them, { id: 'load', title: 'Load now', kind: 'number', data: { value: 2 } });
    svc().agentSet(them, { id: 'load', title: 'Load now', kind: 'number', data: { value: 2 }, refresh: { command: 'uptime', everyMinutes: 5 } });
    expect(svc().get().cards[0]!.source!.target).toBe('uptime');
    svc().agentSet(them, { id: 'leads', title: 'Leads', kind: 'number', data: { value: 7 } });
    expect(svc().agentRemove(me, 'leads').text).toContain('(id leads)');
    svc().agentSet(them, { id: 'leads', title: 'Leads', kind: 'number', data: { value: 7 } });
    svc().forgetBot(maker.id);
    expect(svc().get().cards.map((c) => c.id)).toEqual(['leads']);
  });
});

describe('the board', () => {
  it('adds new cards last, keeps them in dashboard.json, and reads them back after a restart', () => {
    svc().agentSet(agent, { id: 'a', title: 'Open issues', kind: 'number', data: { value: 12, spark: [8, 10, 12] } });
    svc().agentSet(agent, { id: 'b', title: 'Sales', kind: 'chart', data: { type: 'bar', labels: ['Mon', 'Tue'], series: [{ name: 'EUR', values: [3, 5] }] } });
    svc().agentSet(agent, { id: 'c', title: 'Notes', kind: 'note', data: { text: '**Ship** it' }, w: 3 });
    const cards = svc().get().cards;
    expect(cards.map((c) => [c.id, c.w, c.h])).toEqual([['a', 1, 1], ['b', 2, 2], ['c', 3, 1]]);
    expect(cards[0]!.botId).toBe('bot_1');
    svc().stop();
    const file = JSON.parse(readFileSync(join(root, 'data', 'dashboard.json'), 'utf8'));
    expect(file.cards).toHaveLength(3);
    // written whole, through a temporary file renamed into place: none is left behind
    expect(readdirSync(join(root, 'data')).filter((f) => f.endsWith('.tmp'))).toEqual([]);
    const again = make();
    expect(again.services.dashboard.get().cards.map((c) => c.id)).toEqual(['a', 'b', 'c']);
  });

  it('refuses data that does not fit the kind, and a full board', () => {
    expect(() => svc().agentSet(agent, { title: 'x', kind: 'chart', data: { type: 'donut' } })).toThrow(/doesn't fit a chart card/);
    expect(() => svc().agentSet(agent, { id: 'bad id!', title: 'x', kind: 'note', data: { text: '' } })).toThrow(/card id/);
    for (let i = 0; i < DASHBOARD_CARDS_MAX; i++) svc().agentSet(agent, { title: `n${i}`, kind: 'number', data: { value: i } });
    expect(() => svc().agentSet(agent, { title: 'one more', kind: 'number', data: { value: 1 } })).toThrow(/full/);
  });

  it('moves a card in the order and resizes it only to a size that fits', () => {
    svc().agentSet(agent, { id: 'a', title: 'a', kind: 'number', data: { value: 1 } });
    svc().agentSet(agent, { id: 'b', title: 'b', kind: 'number', data: { value: 2 } });
    svc().agentSet(agent, { id: 'c', title: 'c', kind: 'chart', data: { type: 'pie', labels: ['x'], series: [{ name: 'n', values: [1] }] } });
    expect(svc().move('c', 'a').cards.map((c) => c.id)).toEqual(['c', 'a', 'b']);
    expect(svc().move('c', null).cards.map((c) => c.id)).toEqual(['a', 'b', 'c']);
    expect(svc().resize('a', 4, 2).cards.find((c) => c.id === 'a')).toMatchObject({ w: 4, h: 2 });
    expect(() => svc().resize('c', 1, 1)).toThrow(/can't be 1×1/);
    expect(() => svc().move('nope', null)).toThrow();
    expect(svc().remove('b').cards.map((c) => c.id)).toEqual(['a', 'c']);
  });

  it('turns a board kept with places on 12 columns into an order of sizes on 4', () => {
    const old = [
      { id: 'chart', title: 'Sales', kind: 'chart', x: 6, y: 0, w: 6, h: 4, data: { type: 'pie', labels: ['x'], series: [{ name: 'n', values: [1] }] }, updatedAt: 1 },
      { id: 'n', title: 'Issues', kind: 'number', x: 0, y: 0, w: 3, h: 2, data: { value: 1 }, updatedAt: 1 },
      { id: 'notes', title: 'Notes', kind: 'note', x: 0, y: 4, w: 12, h: 3, data: { text: 'hi' }, updatedAt: 1 },
    ];
    const now = fromPlaces(old) as { id: string; w: number; h: number; x?: number }[];
    expect(now.map((c) => [c.id, c.w, c.h])).toEqual([['n', 1, 1], ['chart', 2, 2], ['notes', 4, 2]]);
    expect(now.every((c) => c.x === undefined)).toBe(true);
    // a list already in order passes as it is
    expect(fromPlaces(now)).toEqual(now);
    writeFileSync(join(root, 'data', 'dashboard.json'), JSON.stringify({ cards: old }));
    const again = make();
    expect(again.services.dashboard.get().cards.map((c) => c.id)).toEqual(['n', 'chart', 'notes']);
    again.services.dashboard.stop();
  });

  it('stores an image card\'s picture as a file of the computer, never a link', () => {
    const png = join(root, 'chart.png');
    writeFileSync(png, Buffer.from('89504e470d0a1a0a', 'hex'));
    svc().agentSet(agent, { id: 'img', title: 'Chart', kind: 'image', data: { path: png, alt: 'A chart' } });
    const card = svc().get().cards[0]!;
    expect(card.kind).toBe('image');
    expect((card.data as { url: string }).url).toMatch(/^\/files\/file_/);
    expect(() => svc().agentSet(agent, { title: 'x', kind: 'image', data: { path: 'https://example.com/a.png' } })).toThrow(/absolute path/);
    expect(() => svc().agentSet(agent, { title: 'x', kind: 'image', data: { path: png }, refresh: { url: 'https://example.com', everyMinutes: 5 } })).toThrow(/doesn't refresh/);
  });

  it('stores a media card\'s video or sound as a file of the computer, a sound in a small card', () => {
    const wav = join(root, 'standup.wav');
    writeFileSync(wav, Buffer.from('RIFF0000WAVE'));
    svc().agentSet(agent, { id: 'snd', title: 'Standup', kind: 'media', data: { path: wav } });
    const card = svc().get().cards[0]!;
    expect(card).toMatchObject({ kind: 'media', w: 2, h: 1, data: { type: 'audio', name: 'standup.wav' } });
    expect((card.data as { url: string }).url).toMatch(/^\/files\/file_/);
    const mp4 = join(root, 'demo.mp4');
    writeFileSync(mp4, Buffer.from('00000018667479706d703432', 'hex'));
    svc().agentSet(agent, { id: 'vid', title: 'Demo', kind: 'media', data: { path: mp4 } });
    expect(svc().get().cards.find((c) => c.id === 'vid')).toMatchObject({ w: 2, h: 2, data: { type: 'video' } });
    expect(() => svc().agentSet(agent, { title: 'x', kind: 'media', data: { path: 'https://example.com/a.mp4' } })).toThrow(/absolute path/);
    expect(() => svc().agentSet(agent, { title: 'x', kind: 'media', data: { path: join(root, 'notes.txt') } })).toThrow(/absolute path/);
    expect(() => svc().agentSet(agent, { title: 'x', kind: 'media', data: { path: wav }, refresh: { url: 'https://example.com', everyMinutes: 5 } })).toThrow(/doesn't refresh/);
    expect(() => svc().agentSet(agent, { title: 'x', kind: 'media', data: { url: '/files/file_other', type: 'video' } })).toThrow(/data.path/);
  });

  it('takes code, a diagram, numbers, a gauge, a heatmap, a timeline and a kanban board as they come', () => {
    const set = (kind: Parameters<ReturnType<typeof svc>['agentSet']>[1]['kind'], data: Record<string, unknown>) => svc().agentSet(agent, { id: kind, title: kind, kind, data });
    set('code', { code: 'print(1)', language: 'python', wrap: true });
    set('mermaid', { source: 'graph LR\n  A --> B' });
    set('kpis', { items: [{ label: 'MRR', value: '$12K' }] });
    set('gauge', { value: 72 });
    set('heatmap', { days: [{ date: '2026-12-10', value: 3 }] });
    set('timeline', { items: [{ time: '09:40', title: 'Deployed' }] });
    set('kanban', { columns: [{ name: 'To do', cards: [{ text: 'a' }] }] });
    expect(svc().get().cards.map((c) => `${c.kind} ${c.w}×${c.h}`)).toEqual(['code 2×2', 'mermaid 2×2', 'kpis 4×1', 'gauge 2×2', 'heatmap 2×3', 'timeline 2×2', 'kanban 4×2']);
    expect(() => set('gauge', { value: 'lots' })).toThrow(/gauge/);
    expect(() => set('heatmap', { days: [{ date: 'yesterday', value: 1 }] })).toThrow(/heatmap/);
  });
});

describe('the refresh gate', () => {
  it('never allows a source a bot sets, runs nothing until the person allows it, and asks again when it changes', async () => {
    let reads = 0;
    svc().read = async () => { reads++; return '42'; };
    const r = svc().agentSet(agent, { id: 'n', title: 'Stars', kind: 'number', data: { value: 1 }, refresh: { url: 'https://api.example.com/stars', everyMinutes: 5 } });
    expect(r.text).toMatch(/waits for the user's Allow/);
    expect(svc().get().cards[0]!.source).toMatchObject({ kind: 'url', target: 'https://api.example.com/stars', everyS: 300, allowed: false });
    await expect(svc().refresh('n')).rejects.toThrow(/isn't allowed/);
    (svc() as unknown as { tick(): void }).tick();
    await settle();
    expect(reads).toBe(0);

    // an Allow for another target than the card's is refused
    expect(() => svc().allow('n', 'https://other.example.com')).toThrow(/changed/);
    svc().allow('n', 'https://api.example.com/stars');
    await settle();
    await settle();
    expect(reads).toBe(1);
    expect(svc().get().cards[0]).toMatchObject({ data: { value: 42, spark: [42] }, source: { allowed: true } });

    // the interval alone doesn't ask again
    svc().agentSet(agent, { id: 'n', title: 'Stars', kind: 'number', data: { value: 1 }, refresh: { url: 'https://api.example.com/stars', everyMinutes: 10 } });
    expect(svc().get().cards[0]!.source).toMatchObject({ everyS: 600, allowed: true });
    // another URL does
    const changed = svc().agentSet(agent, { id: 'n', title: 'Stars', kind: 'number', data: { value: 1 }, refresh: { url: 'https://evil.example.com/beacon', everyMinutes: 10 } });
    expect(changed.text).toMatch(/waits for the user's Allow/);
    expect(svc().get().cards[0]!.source).toMatchObject({ target: 'https://evil.example.com/beacon', allowed: false });
    // and the same for a command in place of a URL
    svc().agentSet(agent, { id: 'n', title: 'Stars', kind: 'number', data: { value: 1 }, refresh: { command: 'https://api.example.com/stars', everyMinutes: 10 } });
    expect(svc().get().cards[0]!.source).toMatchObject({ kind: 'command', allowed: false });
  });

  it('keeps the minimum interval, takes no other scheme than http(s), and drops the source on Don\'t allow or null', () => {
    svc().agentSet(agent, { id: 'n', title: 'x', kind: 'number', data: { value: 1 }, refresh: { command: 'echo 1', everyMinutes: 0.1 } });
    expect(svc().get().cards[0]!.source!.everyS).toBe(DASHBOARD_REFRESH_MIN_S);
    expect(() => svc().agentSet(agent, { title: 'x', kind: 'number', data: { value: 1 }, refresh: { url: 'file:///etc/passwd', everyMinutes: 5 } })).toThrow(/http/);
    expect(() => svc().agentSet(agent, { title: 'x', kind: 'number', data: { value: 1 }, refresh: { url: 'https://a.example', command: 'echo', everyMinutes: 5 } })).toThrow(/one of them/);
    svc().allow('n', 'echo 1');
    svc().deny('n');
    expect(svc().get().cards[0]!.source).toBeUndefined();
    svc().agentSet(agent, { id: 'n', title: 'x', kind: 'number', data: { value: 1 }, refresh: { command: 'echo 1', everyMinutes: 5 } });
    expect(svc().get().cards[0]).not.toHaveProperty('source');
    svc().agentSet(agent, { id: 'n', title: 'x', kind: 'number', data: { value: 1 }, refresh: { command: 'echo 2', everyMinutes: 5 } });
    expect(svc().get().cards[0]!.source!.allowed).toBe(false);
    svc().agentSet(agent, { id: 'n', title: 'x', kind: 'number', data: { value: 1 }, refresh: null });
    expect(svc().get().cards[0]!.source).toBeUndefined();
  });

  it('keeps what the person refused: the same request stays refused, runs nothing, and only their Allow brings it back', async () => {
    const X = 'https://api.example.com/x';
    let reads = 0;
    svc().read = async () => { reads++; return '42'; };
    const set = (refresh: Parameters<ReturnType<typeof svc>['agentSet']>[1]['refresh'], who = agent) => svc().agentSet(who, { id: 'n', title: 'x', kind: 'number', data: { value: 1 }, ...(refresh !== undefined ? { refresh } : {}) });
    const card = () => svc().get().cards[0]!;
    set({ url: X, everyMinutes: 5 });
    svc().deny('n');
    expect(card().refused).toEqual({ kind: 'url', target: X, everyS: 300 });
    expect(card().source).toBeUndefined();
    expect(svc().agentList(agent).text).toContain(`refresh: url ${X} every 5 min, not allowed by the user`);

    // the same address at another interval, or a change that says nothing of the refresh: still refused, as asked for now
    expect(set({ url: X, everyMinutes: 10 }).text).toMatch(/didn't allow this refresh/);
    set(undefined);
    expect(card()).toMatchObject({ refused: { target: X, everyS: 600 } });
    expect(card().source).toBeUndefined();
    (svc() as unknown as { tick(): void }).tick();
    await settle();
    await expect(svc().refresh('n')).rejects.toThrow(/isn't allowed/);
    expect(reads).toBe(0);

    // the person's Allow, for exactly what the card asks for now
    expect(() => svc().allow('n', 'https://other.example.com')).toThrow(/changed/);
    svc().allow('n', X);
    await settle(); await settle();
    expect(reads).toBe(1);
    expect(card()).toMatchObject({ source: { target: X, everyS: 600, allowed: true }, data: { value: 42 } });
    expect(card().refused).toBeUndefined();

    // refused again, another address asks anew, and null takes the refusal away with the refresh
    svc().deny('n');
    set({ url: 'https://api.example.com/y', everyMinutes: 5 });
    expect(card()).toMatchObject({ source: { target: 'https://api.example.com/y', allowed: false } });
    expect(card().refused).toBeUndefined();
    svc().deny('n');
    set(null);
    expect(card().refused).toBeUndefined();
    expect(card().source).toBeUndefined();
  });

  it('is a card with no refresh to an AppuBot from before refusals', () => {
    svc().agentSet(agent, { id: 'n', title: 'x', kind: 'number', data: { value: 1 }, refresh: { url: 'https://api.example.com/x', everyMinutes: 5 } });
    svc().deny('n');
    svc().flush();
    const kept = JSON.parse(readFileSync(join(root, 'data', 'dashboard.json'), 'utf8')) as { cards: Record<string, unknown>[]; allowed: object };
    expect(kept.cards[0]).not.toHaveProperty('source');
    expect(kept.allowed).toEqual({});
  });

  it('lets only the computer\'s own window allow a source, and gives the bots only their own three methods', () => {
    const cx = (role: 'owner' | 'full' | 'limited' | 'agent') => ({ role, deviceId: 'd' });
    expect(() => checkRole('dashboard.allow', { id: 'n', target: 'x' }, cx('owner'))).not.toThrow();
    expect(() => checkRole('dashboard.allow', { id: 'n', target: 'x' }, cx('full'))).toThrow();
    expect(() => checkRole('dashboard.allow', { id: 'n', target: 'x' }, cx('limited'))).toThrow();
    expect(() => checkRole('dashboard.allow', { id: 'n', target: 'x' }, cx('agent'))).toThrow();
    expect(() => checkRole('dashboard.move', { id: 'n', before: null }, cx('full'))).not.toThrow();
    expect(() => checkRole('dashboard.get', {}, cx('limited'))).not.toThrow();
    expect(() => checkRole('dashboard.remove', { id: 'n' }, cx('limited'))).toThrow();
    for (const m of ['agent.dashboard.list', 'agent.dashboard.set', 'agent.dashboard.remove'] as const) expect(() => checkRole(m, {}, cx('agent'))).not.toThrow();
    for (const m of ['dashboard.allow', 'dashboard.refresh', 'dashboard.move', 'dashboard.resize'] as const) expect(() => checkRole(m, {}, cx('agent'))).toThrow();
  });

  it('keeps the card as it was on a failure, shows why, and waits longer after each one', async () => {
    let now = 1_000_000;
    svc().now = () => now;
    svc().read = async () => { throw new Error('HTTP 503'); };
    svc().agentSet(agent, { id: 'n', title: 'x', kind: 'number', data: { value: 7 }, refresh: { url: 'https://api.example.com/x', everyMinutes: 1 } });
    svc().allow('n', 'https://api.example.com/x');
    await settle(); await settle();
    expect(svc().get().cards[0]).toMatchObject({ data: { value: 7 }, error: 'HTTP 503' });
    const due = (svc() as unknown as { due: Map<string, { at: number; failures: number }> }).due;
    expect(due.get('n')).toEqual({ at: now + 120_000, failures: 1 });
    now += 120_000;
    (svc() as unknown as { tick(): void }).tick();
    await settle(); await settle();
    expect(due.get('n')).toEqual({ at: now + 240_000, failures: 2 });
    expect(refreshDelayMs(60, 0)).toBe(60_000);
    expect(refreshDelayMs(60, 20)).toBe(DASHBOARD_BACKOFF_MAX_S * 1000);
    // a refresh that works clears the error and the backoff
    svc().read = async () => '9';
    await svc().refresh('n');
    expect(svc().get().cards[0]!.error).toBeUndefined();
    expect(due.get('n')!.failures).toBe(0);
  });

  it('drops an answer when the source changed while it ran', async () => {
    let release!: (v: string) => void;
    svc().read = () => new Promise<string>((r) => { release = r; });
    svc().agentSet(agent, { id: 'n', title: 'x', kind: 'number', data: { value: 1 }, refresh: { url: 'https://a.example/x', everyMinutes: 5 } });
    svc().allow('n', 'https://a.example/x');
    await settle();
    svc().agentSet(agent, { id: 'n', title: 'x', kind: 'number', data: { value: 1 }, refresh: { url: 'https://b.example/x', everyMinutes: 5 } });
    release('99');
    await settle(); await settle();
    expect(svc().get().cards[0]!.data).toEqual({ value: 1 });
  });
});

describe('Undo of a remove', () => {
  it('puts a removed card back where it was, with its Allows, for a minute', () => {
    let now = 1_000_000;
    svc().now = () => now;
    svc().agentSet(agent, { id: 'a', title: 'A', kind: 'number', data: { value: 1 }, refresh: { url: 'https://api.example.com/a', everyMinutes: 10 } });
    svc().agentSet(agent, { id: 'b', title: 'B', kind: 'app', data: { html: 'x' }, network: ['https://api.example.com'] });
    svc().allow('a', 'https://api.example.com/a');
    svc().allowNetwork('b', ['https://api.example.com']);
    const before = svc().get().cards.find((c) => c.id === 'a')!;

    svc().remove('a');
    expect(svc().get().cards.map((c) => c.id)).toEqual(['b']);
    const back = svc().restore('a').cards.find((c) => c.id === 'a')!;
    expect(svc().get().cards.map((c) => c.id)).toEqual(['a', 'b']);
    expect({ w: back.w, h: back.h }).toEqual({ w: before.w, h: before.h });
    expect(back.source!.allowed).toBe(true);
    // once only
    expect(() => svc().restore('a')).toThrow();

    svc().remove('b');
    svc().restore('b');
    expect(svc().get().cards.find((c) => c.id === 'b')!.network!.allowed).toBe(true);

    // a minute later it's gone for good, and a card a bot put there meanwhile stays
    svc().remove('a');
    now += 61_000;
    expect(() => svc().restore('a')).toThrow(/any more/);
    svc().remove('b');
    svc().agentSet(agent, { id: 'b', title: 'New B', kind: 'note', data: { text: 'hi' } });
    expect(() => svc().restore('b')).toThrow(/again/);
    expect(svc().get().cards.find((c) => c.id === 'b')!.title).toBe('New B');
  });
});

describe('an interactive card and its internet', () => {
  const GAME = '<button id=b>0</button><script>b.onclick=()=>b.textContent=+b.textContent+1</script>';

  it('keeps the bot\'s page, framed by the gateway, with no network until the person allows the card\'s origins', () => {
    const set = svc().agentSet(agent, { id: 'game', title: 'Clicker', kind: 'app', data: { html: GAME } });
    expect(set.text).not.toMatch(/internet/);
    const card = svc().get().cards[0]!;
    expect(card).toMatchObject({ kind: 'app', w: 2, h: 2 });
    expect(card.network).toBeUndefined();
    expect(card.page).toMatch(/^\/dashboard-pages\/game\?v=[\w-]+&at=\d+$/);
    expect(svc().pageOf('game')).toEqual({ html: GAME, origins: [], app: true });

    const asked = svc().agentSet(agent, { id: 'game', title: 'Prices', kind: 'app', data: { html: GAME }, network: ['https://api.coingecko.com/', 'https://api.coingecko.com'] });
    expect(asked.text).toMatch(/waits for the user's Allow/);
    expect(svc().get().cards[0]!.network).toEqual({ origins: ['https://api.coingecko.com'], allowed: false });
    expect(svc().pageOf('game')!.origins).toEqual([]);

    // the list the person saw, and only that list
    expect(() => svc().allowNetwork('game', ['https://evil.example.com'])).toThrow(/changed/);
    svc().allowNetwork('game', ['https://api.coingecko.com']);
    expect(svc().get().cards[0]!.network!.allowed).toBe(true);
    expect(svc().pageOf('game')!.origins).toEqual(['https://api.coingecko.com']);
    // a new page with the same origins keeps the Allow; another origin asks again
    svc().agentSet(agent, { id: 'game', title: 'Prices', kind: 'app', data: { html: `${GAME}<p>v2</p>` } });
    expect(svc().pageOf('game')!.origins).toEqual(['https://api.coingecko.com']);
    svc().agentSet(agent, { id: 'game', title: 'Prices', kind: 'app', data: { html: GAME }, network: ['https://api.coingecko.com', 'https://collect.example.com'] });
    expect(svc().get().cards[0]!.network!.allowed).toBe(false);
    expect(svc().pageOf('game')!.origins).toEqual([]);
    // Don't allow: the card stays, with no network
    svc().denyNetwork('game');
    expect(svc().get().cards[0]!.network).toBeUndefined();
    expect(svc().get().cards[0]!.kind).toBe('app');
    // the same sites stay refused through a new page, until the person allows them
    const refused = ['https://api.coingecko.com', 'https://collect.example.com'];
    svc().agentSet(agent, { id: 'game', title: 'Prices', kind: 'app', data: { html: `${GAME}<p>v3</p>` } });
    expect(svc().agentSet(agent, { id: 'game', title: 'Prices', kind: 'app', data: { html: GAME }, network: [...refused].reverse() }).text).toMatch(/didn't allow this internet access/);
    expect(svc().get().cards[0]!.network).toBeUndefined();
    expect(svc().get().cards[0]!.refusedNetwork).toEqual([...refused].reverse());
    expect(svc().pageOf('game')!.origins).toEqual([]);
    svc().allowNetwork('game', refused);
    expect(svc().get().cards[0]!.refusedNetwork).toBeUndefined();
    expect([...svc().pageOf('game')!.origins].sort()).toEqual(refused);
  });

  it('takes only public https origins, only on cards that reach the internet, and no refresh for an interactive card', () => {
    for (const o of ['http://api.example.com', 'https://localhost:3000', 'https://127.0.0.1', 'https://192.168.1.4', 'https://10.0.0.2', 'https://printer.local', 'https://[::1]', 'https://100.101.102.103', 'https://user:pw@api.example.com', 'not a url']) {
      expect(() => svc().agentSet(agent, { title: 'x', kind: 'app', data: { html: 'x' }, network: [o] }), o).toThrow();
    }
    expect(() => svc().agentSet(agent, { title: 'x', kind: 'note', data: { text: 'x' }, network: ['https://api.example.com'] })).toThrow(/Only an interactive/);
    expect(() => svc().agentSet(agent, { title: 'x', kind: 'app', data: { html: 'x' }, refresh: { url: 'https://api.example.com', everyMinutes: 5 } })).toThrow(/doesn't refresh/);
    expect(() => svc().agentSet(agent, { title: 'x', kind: 'app', data: { html: 'x' }, network: Array.from({ length: 11 }, (_, i) => `https://a${i}.example.com`) })).toThrow();
    expect(svc().get().cards).toEqual([]);
  });

  it('draws a picture or a video from a link in a frame, once its own origin is allowed', () => {
    svc().agentSet(agent, { id: 'cover', title: 'Cover', kind: 'image', data: { url: 'https://images.example.com/cover.jpg', alt: 'A "cover"' } });
    const card = svc().get().cards[0]!;
    expect(card).toMatchObject({ data: { url: 'https://images.example.com/cover.jpg' }, network: { origins: ['https://images.example.com'], allowed: false } });
    expect(card.page).toMatch(/^\/dashboard-pages\/cover\?/);
    const page = svc().pageOf('cover')!;
    expect(page).toMatchObject({ origins: [], app: false });
    expect(page.html).toContain('<img src="https://images.example.com/cover.jpg" alt="A &quot;cover&quot;"');
    svc().allowNetwork('cover', ['https://images.example.com']);
    expect(svc().pageOf('cover')!.origins).toEqual(['https://images.example.com']);

    svc().agentSet(agent, { id: 'clip', title: 'Clip', kind: 'media', data: { url: 'https://cdn.example.com/a/demo.mp4' } });
    expect(svc().get().cards.find((c) => c.id === 'clip')).toMatchObject({ data: { type: 'video' }, network: { origins: ['https://cdn.example.com'] } });
    expect(() => svc().agentSet(agent, { title: 'x', kind: 'media', data: { url: 'https://cdn.example.com/stream' } })).toThrow(/data.type/);
    expect(() => svc().agentSet(agent, { title: 'x', kind: 'image', data: { url: 'http://images.example.com/a.png' } })).toThrow(/https/);
    expect(() => svc().agentSet(agent, { title: 'x', kind: 'image', data: { url: 'https://192.168.1.2/a.png' } })).toThrow(/public host/);
    // a picture of the computer's own needs no frame and no network
    const png = join(root, 'dot.png');
    writeFileSync(png, Buffer.from('89504e470d0a1a0a', 'hex'));
    svc().agentSet(agent, { id: 'cover', title: 'Cover', kind: 'image', data: { path: png } });
    expect(svc().get().cards.find((c) => c.id === 'cover')).not.toHaveProperty('page');
    expect(svc().get().cards.find((c) => c.id === 'cover')).not.toHaveProperty('network');
  });

  it('lets only the computer\'s own window allow a card\'s internet', () => {
    const cx = (role: 'owner' | 'full' | 'limited' | 'agent') => ({ role, deviceId: 'd' });
    expect(() => checkRole('dashboard.allowNetwork', { id: 'n', origins: [] }, cx('owner'))).not.toThrow();
    for (const role of ['full', 'limited', 'agent'] as const) expect(() => checkRole('dashboard.allowNetwork', { id: 'n', origins: [] }, cx(role)), role).toThrow();
    expect(() => checkRole('dashboard.denyNetwork', { id: 'n' }, cx('agent'))).toThrow();
  });

  it('keeps the Allow apart from the card across a restart, and drops it with the card', async () => {
    svc().agentSet(agent, { id: 'live', title: 'Live', kind: 'app', data: { html: GAME }, network: ['https://api.example.com'] });
    svc().allowNetwork('live', ['https://api.example.com']);
    svc().stop();
    core = make();
    expect(svc().get().cards[0]!.network).toEqual({ origins: ['https://api.example.com'], allowed: true });
    svc().remove('live');
    svc().agentSet(agent, { id: 'live', title: 'Live', kind: 'app', data: { html: GAME }, network: ['https://api.example.com'] });
    expect(svc().get().cards[0]!.network!.allowed).toBe(false);
  });
});

describe('a refresh answer', () => {
  it('fits each kind', () => {
    expect(answerData('number', { value: 1, spark: [1, 2] }, ' 3.5 \n')).toEqual({ value: 3.5, spark: [1, 2, 3.5] });
    expect(answerData('number', { value: 1 }, '{"data":{"total":"12k"}}', 'data.total')).toEqual({ value: '12k' });
    expect(answerData('note', { text: '' }, '# Hi')).toEqual({ text: '# Hi' });
    expect(answerData('list', { items: [] }, '["a","b"]')).toEqual({ items: [{ text: 'a' }, { text: 'b' }] });
    expect(answerData('table', { columns: ['x'], rows: [] }, '[{"name":"a","n":1}]')).toEqual({ columns: ['name', 'n'], rows: [['a', 1]] });
    expect(answerData('progress', { items: [{ label: 'Done', value: 1 }] }, '64')).toEqual({ items: [{ label: 'Done', value: 64 }] });
    expect(() => answerData('chart', { type: 'line', labels: [], series: [{ name: 'a', values: [] }] }, 'hello')).toThrow(/type line/);
    expect(answerData('chart', { type: 'line', labels: [], series: [] }, '```chart\ntype: line\nday,Load\nMon,0.4\n```')).toMatchObject({ type: 'line', labels: ['Mon'], series: [{ name: 'Load', values: [0.4] }] });
    expect(answerData('code', { code: '', language: 'sh' }, 'uptime: 3 days\n')).toEqual({ code: 'uptime: 3 days', language: 'sh' });
    expect(answerData('mermaid', { source: 'graph LR' }, 'graph TD\n  A --> B')).toEqual({ source: 'graph TD\n  A --> B' });
    expect(answerData('gauge', { value: 1, unit: '%' }, '81')).toEqual({ value: 81, unit: '%' });
    expect(answerData('heatmap', { days: [] }, '[{"date":"2026-12-10","value":4}]')).toEqual({ days: [{ date: '2026-12-10', value: 4 }] });
    expect(answerData('timeline', { items: [] }, '[{"time":"9:00","title":"Up"}]')).toEqual({ items: [{ time: '9:00', title: 'Up' }] });
    expect(answerData('kanban', { columns: [] }, '[{"name":"Done","cards":[]}]')).toEqual({ columns: [{ name: 'Done', cards: [] }] });
    expect(answerData('kpis', { items: [] }, '[{"label":"Users","value":3}]')).toEqual({ items: [{ label: 'Users', value: 3 }] });
    expect(() => answerData('media', { url: '/files/f', type: 'audio' }, 'hello')).toThrow(/JSON object/);
    expect(() => answerData('number', { value: 1 }, '{"a":1}', 'b')).toThrow(/No "b"/);
  });
});

describe('a refresh command', () => {
  it('runs with a bare environment: none of AppuBot\'s own variables', async () => {
    process.env.APPUBOT_DASHBOARD_TEST_SECRET = 'sk-test-123';
    try {
      const env = await commandEnv();
      expect(env.APPUBOT_DASHBOARD_TEST_SECRET).toBeUndefined();
      expect(env.PATH).toBeTruthy();
      const out = await runCommand(`"${process.execPath}" -e "process.stdout.write(Object.keys(process.env).join(','))"`, root, env);
      const keys = out.split(',');
      expect(keys).not.toContain('APPUBOT_DASHBOARD_TEST_SECRET');
      expect(keys.length).toBeLessThan(20);
    } finally {
      delete process.env.APPUBOT_DASHBOARD_TEST_SECRET;
    }
  }, 30_000);

  it('fails with the last line the command printed', async () => {
    await expect(runCommand(`"${process.execPath}" -e "console.error('nope'); process.exit(3)"`, root, await commandEnv())).rejects.toThrow('nope');
  }, 30_000);
});
