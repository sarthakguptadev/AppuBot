import { describe, expect, it } from 'vitest';
import { DEFAULT_DOT, DOT_SHAPES, DotLookSchema } from '@appubot/protocol';
import { dotFace } from './DotAvatar';
import { dotBody, dotInk, DOT_DARK, DOT_LIGHT } from './geometry';
import { dotStateOf } from '../BotAvatar';

describe('a dot', () => {
  it('acts out what its bot does', () => {
    const quiet = { asleep: false, error: false };
    expect(dotStateOf('thinking', quiet)).toBe('thinking');
    expect(dotStateOf('tool', quiet)).toBe('thinking');
    expect(dotStateOf('typing', quiet)).toBe('writing');
    expect(dotStateOf('listening', quiet)).toBe('listening');
    expect(dotStateOf('happy', quiet)).toBe('success');
    expect(dotStateOf('needs-you', quiet)).toBe('alert');
    expect(dotStateOf('rest', quiet)).toBe('idle');
    expect(dotStateOf('rest', { asleep: true, error: false })).toBe('asleep');
    expect(dotStateOf('rest', { asleep: true, error: true })).toBe('error');
    // at work it is awake, however long since the last message
    expect(dotStateOf('typing', { asleep: true, error: false })).toBe('writing');
  });

  it('keeps the face picked and adjusts it to the state', () => {
    const look = { eyes: 'squint', brows: 'none', mouth: 'smile' } as const;
    expect(dotFace(look, 'idle')).toMatchObject({ eyes: 'squint', brows: 'none', mouth: 'smile' });
    expect(dotFace(look, 'success').eyes).toBe('happy');
    expect(dotFace(look, 'asleep').eyes).toBe('dashes');
    // closed eyes open up when it needs you or something went wrong
    expect(dotFace(look, 'alert').eyes).toBe('dots');
    expect(dotFace(look, 'error')).toMatchObject({ eyes: 'dots', brows: 'worried' });
    expect(dotFace(look, 'thinking').brows).toBe('skeptical');
    expect(dotFace(look, 'idle', 'wink').eyes).toBe('wink');
  });

  it('draws every body inside its box', () => {
    for (const s of DOT_SHAPES) {
      const b = dotBody(s);
      const nums = b.d.match(/-?\d+(\.\d+)?/g)!.map(Number);
      expect(Math.max(...nums.map(Math.abs)), s).toBeLessThanOrEqual(48);
      expect(b.d.startsWith('M') && b.d.endsWith('Z'), s).toBe(true);
    }
  });

  it('picks a face colour that reads on its body', () => {
    expect(dotInk('auto', '#FFC20E')).toBe(DOT_DARK);
    expect(dotInk('auto', '#161618')).toBe(DOT_LIGHT);
    expect(dotInk('light', '#FFC20E')).toBe(DOT_LIGHT);
  });

  it('fills in what an older look leaves out, and refuses what is out of range', () => {
    expect(DotLookSchema.parse({ shape: 'star' })).toEqual({ ...DEFAULT_DOT, shape: 'star' });
    expect(DotLookSchema.safeParse({ size: 400 }).success).toBe(false);
  });
});
