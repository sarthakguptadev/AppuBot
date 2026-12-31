import { describe, expect, it } from 'vitest';
import { bundledSkillsIndex } from '@appubot/protocol';
import { artVars, skillLooks } from './cardLook';

describe("the Marketplace skills' pictures", () => {
  it("gives each skill a gradient white type reads on, the same as on appu.bot", () => {
    const all = skillLooks(bundledSkillsIndex().skills);
    expect(all.get('grill-me')?.colors).toEqual(['e61e41', 'd812b3', 'ba5921']);
    expect(all.get('caveman')?.colors).toEqual(['07883f', '25880b', '17827e']);
    expect(all.get('design-taste-frontend')?.colors).toEqual(['8b27db', '2f3eee', 'cb24bb']);
  });

  it('places the colours as appu.bot does, by the seed', () => {
    expect(artVars('google-calendar', { colors: ['fa42ea', 'ee2f64', 'c28eeb'] })).toEqual({ '--m1': '#fa42ea', '--m2': '#ee2f64', '--m3': '#c28eeb', '--m4': '#4c0b35', '--p1': '48% 62%', '--p3': '40% 69%', '--p4': '61% 27%', '--turn': '356deg' });
  });
});
