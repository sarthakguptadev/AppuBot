import { describe, expect, it } from 'vitest';
import { boardText, planBoard, templatesText } from './dashboardBoard';
import { dashboardTemplate } from './dashboardTemplates';
import { DASHBOARD_DATA } from './dashboard';

type Shown = Parameters<typeof planBoard>[1][number];
const none = () => false;
const business = dashboardTemplate('business')!;

describe('a whole board in one call', () => {
  it('puts every card of a template up in its order, empty and saying what it waits for', () => {
    const plan = planBoard({ template: 'business' }, [], none);
    expect(plan.steps.map((s) => s.set.id)).toEqual(business.cards.map((c) => `business-${c.id}`));
    expect(plan.steps.map((s) => [s.set.w, s.set.h])).toEqual(business.cards.map((c) => [c.w, c.h]));
    for (const s of plan.steps) {
      expect(s.set.kind).toBe('note');
      expect(DASHBOARD_DATA.note.safeParse(s.set.data).success).toBe(true);
    }
    expect(plan.steps[0]!.set.data).toEqual({ text: 'Connect Stripe to fill this', blank: { kind: 'number' } });
    expect(planBoard({ template: 'business' }, [], none, ['shopify']).steps[0]!.set.data).toMatchObject({ text: 'Waiting for Shopify' });
  });

  it('takes data, titles and lines the bot already has, by the card\'s short or whole id', () => {
    const plan = planBoard({ template: 'business', leaveOut: ['unpaid'], cards: [
      { id: 'revenue', data: { value: '$90' } }, { id: 'business-trend', title: 'Umsatz', data: { labels: ['Jan'], series: [{ name: 'R', values: [1] }] } },
      { id: 'goal', title: 'Ziel', empty: 'Nenne dein Ziel' }, { id: 'team', title: 'Team', kind: 'list', data: { items: [] }, width: 4, height: 2 },
    ] }, [], none);
    const by = new Map(plan.steps.map((s) => [s.set.id, s.set]));
    expect(by.has('business-unpaid')).toBe(false);
    expect(by.get('business-revenue')).toMatchObject({ kind: 'number', title: 'Revenue this month', data: { value: '$90' } });
    expect(by.get('business-trend')).toMatchObject({ kind: 'chart', title: 'Umsatz', data: { type: 'area' } });
    expect(by.get('business-goal')).toMatchObject({ kind: 'note', title: 'Ziel', data: { text: 'Nenne dein Ziel', blank: { kind: 'gauge' } } });
    expect(by.get('team')).toMatchObject({ kind: 'list', w: 4, h: 2 });
    expect(plan.refused).toEqual([]);
  });

  it('leaves a card that is there alone, and gives its own another id where one it doesn\'t see has it', () => {
    const there: Shown = { id: 'business-revenue', title: 'Mine', kind: 'number', data: { value: 5 }, w: 1, h: 1 };
    const plan = planBoard({ template: 'business' }, [there], (id) => id === 'business-goal');
    expect(plan.kept).toEqual(['business-revenue']);
    expect(plan.steps.map((s) => s.set.id)).not.toContain('business-revenue');
    expect(plan.steps.map((s) => s.set.id)).toContain('business-goal-2');
  });

  it('fills empty cards with only their data, and tells a card that doesn\'t fit without losing the others', () => {
    const board = planBoard({ template: 'day' }, [], none).steps.map((s) => ({ ...s.set, data: s.set.data })) as unknown as Shown[];
    const plan = planBoard({ cards: [
      { id: 'day-unread', data: { value: 3 } }, { id: 'day-todos', data: { items: [{ text: 'Call' }] } }, { id: 'nope', data: { value: 1 } },
      { id: 'day-weather', refresh: { url: 'https://example.com', every_minutes: 30 } },
      { id: 'day-mail', data: { items: [] }, refresh: { command: 'x', every_minutes: 5 } },
    ] }, board, none);
    expect(plan.steps.map((s) => [s.set.id, s.set.kind])).toEqual([['day-unread', 'number'], ['day-todos', 'list'], ['day-mail', 'list']]);
    expect(plan.steps[2]!.set.refresh).toEqual({ command: 'x', everyMinutes: 5 });
    expect(plan.refused.map((r) => r.id)).toEqual(['nope', 'day-weather']);
  });

  it('tells the bot what each empty card takes, and never to make figures up', () => {
    const p = { template: 'business' } as const;
    const plan = planBoard(p, [], none, ['stripe']);
    const after = plan.steps.map((s) => s.set) as unknown as Shown[];
    const text = boardText(p, plan, after.map((c) => ({ id: c.id })), after, ['stripe']);
    expect(text).toContain('8 new card(s)');
    expect(text).toContain('Stripe (stripe, connected)');
    expect(text).toContain('gauge: {value');
    expect(text).toMatch(/never a made-up figure/);
    expect(text.length).toBeLessThan(6500);
    expect(templatesText()).toContain('- status: Site and server status');
  });
});
