import { describe, expect, it } from 'vitest';
import { BotAccessory, BotShape } from '@appubot/protocol';
import { botAvatarLook } from '@appubot/chat-core';
import { wearFits } from './LookRows';
import { IDEA_FIGURES } from './ideaFigures';

describe('the row of things to wear', () => {
  const wears = ['', ...BotAccessory.options] as const;
  it.each(BotShape.options)('%s: every body is one size and stands on one line', (shape) => {
    const size = 38;
    const drawn = wearFits(shape, '#FFA826', wears, size).map((f, i) => {
      const look = botAvatarLook(shape, '#FFA826', wears[i] || null);
      return { wide: (look.box.x1 - look.box.x0) * f.scale, foot: ((look.base - look.middle) * f.scale * size) / 100 + f.drop, scale: f.scale };
    });
    for (const d of drawn) {
      expect(d.wide).toBeCloseTo(drawn[0]!.wide, 5);
      expect(d.foot).toBeCloseTo(drawn[0]!.foot, 5);
      expect(d.scale).toBeLessThanOrEqual(1);
    }
  });
});

it('every idea is drawn as itself, never as the round bot a drawing that cannot be read falls back to', () => {
  for (const figure of Object.values(IDEA_FIGURES)) expect(figure).not.toBe('circle');
});
