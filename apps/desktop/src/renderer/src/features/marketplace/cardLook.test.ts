import { describe, expect, it } from 'vitest';
import { bundledDirectoryIndex, bundledSkillsIndex } from '@appubot/protocol';
import { appLook, artVars, botLooks, interleave, skillLooks } from './cardLook';
import looks from './appLooks.json';

describe("the Marketplace cards' pictures", () => {
  it("gives each bot the gradient its card has on appu.bot, spread over the whole list", () => {
    const all = botLooks(bundledDirectoryIndex().bots);
    expect(all.size).toBe(bundledDirectoryIndex().bots.length);
    expect(all.get('bill-reminder')?.colors).toEqual(['2bfa3f', '2feebb', 'b7eb8e']);
    expect(all.get('deal-watcher')?.colors).toEqual(['2be6fa', '2fee87', '8eb1eb']);
    expect(all.get('expenses-sorter')?.colors).toEqual(['3f2bfa', '2f96ee', 'c98eeb']);
    // the same whatever order the list comes in
    expect(botLooks([...bundledDirectoryIndex().bots].reverse())).toEqual(all);
  });

  it("gives each skill a gradient white type reads on, the same as on appu.bot", () => {
    const all = skillLooks(bundledSkillsIndex().skills);
    expect(all.get('grill-me')?.colors).toEqual(['e61e41', 'd812b3', 'ba5921']);
    expect(all.get('caveman')?.colors).toEqual(['07883f', '25880b', '17827e']);
    expect(all.get('design-taste-frontend')?.colors).toEqual(['8b27db', '2f3eee', 'cb24bb']);
  });

  it("places an app's colours as appu.bot does, by its page's slug", () => {
    const { look, seed } = appLook('googlecalendar', (looks as Record<string, string>).googlecalendar);
    expect(seed).toBe('google-calendar');
    expect(artVars(seed, look)).toEqual({ '--m1': '#fa42ea', '--m2': '#ee2f64', '--m3': '#c28eeb', '--m4': '#4c0b35', '--p1': '48% 62%', '--p3': '40% 69%', '--p4': '61% 27%', '--turn': '356deg' });
  });

  it('gives an app it has no colours for a hue of its own, the same each time', () => {
    const a = appLook('not-an-app', undefined);
    expect(a.seed).toBe('not-an-app');
    expect(appLook('not-an-app', undefined)).toEqual(a);
  });

  it('keeps same-coloured faces apart in a grid', () => {
    const order = interleave(['#ff0000', '#ff1000', '#0000ff', '#00ff00', '#ff2000', '#ffff00'], (c) => c);
    expect(order).toHaveLength(6);
    expect(new Set(order).size).toBe(6);
  });
});
