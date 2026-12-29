import { describe, expect, it } from 'vitest';
import { DASHBOARD_TEMPLATES, TEMPLATE_APPS, blankCard, emptyLine, packBoard, templateCards, templateSizeFits } from './dashboardTemplates';
import { DashboardNoteSchema } from './dashboard';

describe('the ready boards', () => {
  it('each fill the 4 columns with 5 to 8 cards, at sizes their kinds may be', () => {
    for (const t of DASHBOARD_TEMPLATES) {
      expect([t.id, t.cards.length >= 5 && t.cards.length <= 8, packBoard(t.cards).holes]).toEqual([t.id, true, 0]);
      expect(new Set(t.cards.map((c) => c.id)).size).toBe(t.cards.length);
      expect([t.id, t.cards.filter((c) => !templateSizeFits(c)).map((c) => c.id)]).toEqual([t.id, []]);
    }
  });

  it('close up when any one card is left out', () => {
    const open = DASHBOARD_TEMPLATES.flatMap((t) => t.cards.filter((c) => {
      const left = templateCards(t, [c.id]);
      return packBoard(left).holes > 0 || left.length !== t.cards.length - 1 || left.some((x) => !templateSizeFits(x));
    }).map((c) => `${t.id}/${c.id}`));
    expect(open).toEqual([]);
  });

  it('say for every card what fills it', () => {
    for (const t of DASHBOARD_TEMPLATES) for (const c of templateCards(t)) {
      expect([c.id, !!(c.apps?.length || c.url || c.command || c.ask)]).toEqual([c.id, true]);
      expect(emptyLine(c)).not.toBe('Nothing here yet');
      expect(emptyLine(c).length).toBeLessThanOrEqual(46);
      const app = c.apps?.[0];
      if (app) expect(emptyLine(c, [app])).toBe(`Waiting for ${TEMPLATE_APPS[app]}`);
      expect(DashboardNoteSchema.safeParse(blankCard(c, emptyLine(c)).data).success).toBe(true);
    }
  });
});
