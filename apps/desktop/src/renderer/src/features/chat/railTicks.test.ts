import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Message } from '@appubot/protocol';
import { RAIL_SHARE, TICK_PITCH, answerStart, currentTick, questionLine, tickPitch, tickWidth } from './railTicks';
import { RAIL_GLIDE_MS, glidePoint } from './endFollower';

const msg = (role: 'user' | 'agent', text: string) => ({ role, parts: [{ type: 'text', text }] }) as Pick<Message, 'role' | 'parts'>;

describe('the scroll rail', () => {
  it('reads your message as one line, without the words you quoted', () => {
    expect(questionLine(msg('user', '> The total is 70,550.\n\nWhere does **that** come from?'))).toBe('Where does that come from?');
    expect(questionLine(msg('user', 'Move the Anna call\nto Friday'))).toBe('Move the Anna call to Friday');
    expect(questionLine(msg('user', '> only a quote'))).toBe('only a quote');
  });

  it('starts the card with the answer to that message, and nothing before one comes', () => {
    const list = [msg('user', 'One?'), msg('agent', ''), msg('agent', 'Yes, **one**.'), msg('user', 'Two?')];
    expect(answerStart(list, 0)).toBe('Yes, one.');
    expect(answerStart(list, 3)).toBe('');
  });

  it('marks the message whose top has passed the upper third of the view', () => {
    expect(currentTick([100, 400, 900], 0, 900)).toBe(0);
    expect(currentTick([-500, 250, 900], 0, 900)).toBe(1);
    expect(currentTick([-900, -500, -100], 0, 900)).toBe(2);
  });

  it("keeps the ticks 8px apart until they would take more than the rail's share of the height", () => {
    expect(tickPitch(10, 800)).toBe(TICK_PITCH);
    expect(tickPitch(201, 800)).toBeCloseTo((800 * RAIL_SHARE) / 200);
  });

  it('draws the current tick longer and fans them out around the pointer', () => {
    expect([0, 1, 2, 3].map((i) => tickWidth(i, 2, null))).toEqual([4, 4, 8, 4]);
    expect([0, 1, 2, 3, 4, 5].map((i) => tickWidth(i, 0, 3))).toEqual([8, 10, 12, 16, 12, 10]);
  });
  it('glides to a picked message eased out, stops when you scroll, and jumps with Reduce motion on', () => {
    expect(RAIL_GLIDE_MS).toBeGreaterThanOrEqual(250);
    expect(RAIL_GLIDE_MS).toBeLessThanOrEqual(400);
    expect(glidePoint(1000, 200, RAIL_GLIDE_MS / 2, RAIL_GLIDE_MS).top).toBeCloseTo(1000 - 800 * 0.875);
    const src = readFileSync(join(__dirname, 'endFollower.ts'), 'utf8');
    const glideToRow = src.slice(src.indexOf('  glideToRow(row: HTMLElement)'), src.indexOf('  dispose()'));
    expect(glideToRow).toContain('reduceMotion()');
    expect(glideToRow).toContain('RAIL_GLIDE_MS');
    expect(glideToRow).not.toContain('scrollTo(');
    const letGo = src.slice(src.indexOf('  letGo(): void'), src.indexOf('  release(): void'));
    expect(letGo).toContain('this.toRow.cancel()');
  });
});
