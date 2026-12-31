import { describe, expect, it } from 'vitest';
import { BOT_COLORS } from '@appubot/protocol';
import { botAccentVars, botFill, contrast, inkOn } from '@appubot/theme';

// every preset colour, the app's own accents, and custom ones from near-black to near-white
const COLOURS = [...BOT_COLORS, '#ee7944', '#f58056', '#000000', '#111827', '#1d3557', '#7f1d1d', '#ffffff', '#fef08a', '#a3e635', '#e5e7eb', '#0ea5e9', '#808080'];

describe('a bot colour as its chat accent', () => {
  it('puts the ink that reads best enough on its fills', () => {
    for (const c of COLOURS) {
      const ink = inkOn(c);
      expect(contrast(c, ink), c).toBeGreaterThanOrEqual(2.5);
      if (ink === '#000000') expect(contrast(c, '#000000'), c).toBeGreaterThan(contrast(c, '#ffffff'));
    }
    expect(inkOn('#ee7944')).toBe('#ffffff');
    expect(inkOn('#16C47A')).toBe('#000000');
    expect(inkOn('#FFA826')).toBe('#000000');
    expect(inkOn('#9A68FF')).toBe('#ffffff');
  });

  it('gives text tones that read on the chat in light and in dark', () => {
    for (const c of COLOURS) {
      const v = botAccentVars(c);
      expect(contrast(v['--ab-bot-text']!, '#efefef'), c).toBeGreaterThanOrEqual(4.5);
      expect(contrast(v['--ab-bot-text-dark']!, '#1f1f1f'), c).toBeGreaterThanOrEqual(4.5);
      expect(v['--ab-bot-ink']).toBe(inkOn(c.toLowerCase()));
    }
  });

  it('fills with one darker shade that white reads on, never lighter than the bot itself', () => {
    for (const c of COLOURS) {
      const fill = botAccentVars(c)['--ab-bot-fill']!;
      expect(fill).toBe(botFill(c));
      expect(contrast(fill, '#ffffff'), c).toBeGreaterThanOrEqual(3.4);
      expect(contrast(fill, '#ffffff'), c).toBeGreaterThanOrEqual(contrast(botAccentVars(c)['--ab-bot']!, '#ffffff'));
    }
    // the owner's reference: a #12c070 bot's bubble is #109b59
    expect(botFill('#12c070')).toBe('#0e9a5a');
  });

  it('keeps a colour that reads as it is, and takes #rgb and anything else', () => {
    expect(botAccentVars('#9A68FF')['--ab-bot']).toBe('#9a68ff');
    expect(botAccentVars('#2E8EFF')['--ab-bot-text-dark']).toBe('#2e8eff');
    expect(botAccentVars('#0f0')['--ab-bot']).toBe('#00ff00');
    expect(botAccentVars('purple')['--ab-bot']).toBe('#8e8e93');
  });
});
