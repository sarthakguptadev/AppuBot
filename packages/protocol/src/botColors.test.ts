import { describe, expect, it } from 'vitest';
import { BOT_COLORS, BotSchema, currentBotColor } from './entities';

const bot = (color?: string) => BotSchema.parse({ id: 'bot_a', slug: 'a', name: 'A', ...(color ? { color } : {}), shape: 'circle', workspace: '/tmp/a', createdAt: 1, updatedAt: 1, providerId: 'claude-code' });

describe('the palette’s orange', () => {
  it('is the app icon’s flat orange', () => {
    expect(BOT_COLORS[1]).toBe('#F28327');
  });
  it('is what a bot in one of the old oranges wears, and the colour of a bot that has none', () => {
    expect(bot('#E87031').color).toBe('#F28327');
    expect(bot('#ff7a1f').color).toBe('#F28327');
    expect(bot().color).toBe('#F28327');
    expect(currentBotColor('#e87031')).toBe('#F28327');
  });
  it('leaves every other colour as it is', () => {
    for (const c of BOT_COLORS) expect(bot(c).color).toBe(c);
    expect(bot('#EE7944').color).toBe('#EE7944');
    expect(bot('#123abc').color).toBe('#123abc');
  });
});
