/**
 * The chief's badge on the avatar (chat-core chiefBadge.ts): only where a place asks for it (`badge`, the sidebar's bot
 * list) does a chief wear it, where its avatar is big enough to read it, over the face and outside the moving head,
 * ringed in the surface behind it; no other bot does, and no other place shows it.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CHIEF_BADGE } from '@appubot/chat-core';
import { BotAvatar } from './BotAvatar';

const draw = (props: Parameters<typeof BotAvatar>[0]) => renderToStaticMarkup(createElement(BotAvatar, props));
const badges = (html: string) => html.match(/class="ab-bot-badge[^"]*"/g) ?? [];
const chief = { shape: 'circle', color: '#FF7A1F', chief: true } as const;

describe("the chief's badge", () => {
  it('is worn by a chief where the place asks, over the face and outside the head that turns', () => {
    const html = draw({ bot: chief, size: 48, badge: true });
    expect(badges(html)).toHaveLength(1);
    expect(html.indexOf('ab-bot-badge')).toBeGreaterThan(html.lastIndexOf('ab-bot-stage'));
    expect(html.indexOf('ab-bot-badge')).toBeGreaterThan(html.lastIndexOf('ab-bot-dots'));
    expect(html).toContain(`fill="${CHIEF_BADGE.gold}"`);
    expect(html).toMatch(/color:var\(--ab-coat-solid,var\(--ab-bg\)\)/);
  });

  it('is not worn anywhere that does not ask for it, animated or not', () => {
    expect(badges(draw({ bot: chief, size: 48 }))).toEqual([]);
    expect(badges(draw({ bot: chief, size: 96, mood: 'tool' }))).toEqual([]);
    expect(badges(draw({ bot: chief, size: 200, mood: 'happy' }))).toEqual([]);
  });

  it('is not worn by any other bot', () => {
    expect(badges(draw({ bot: { shape: 'circle', color: '#FF7A1F', chief: false }, size: 48, badge: true }))).toEqual([]);
    expect(badges(draw({ bot: { shape: 'hex', color: '#4C8DFF' }, size: 20, badge: true }))).toEqual([]);
    expect(badges(draw({ shape: 'circle', color: '#4C8DFF', size: 96, badge: true }))).toEqual([]);
  });

  it('sits on every shape and on a still avatar too, from CHIEF_BADGE.min px up', () => {
    for (const shape of ['square', 'triangle', 'heart', 'bear'] as const) {
      for (const size of [CHIEF_BADGE.min, 20, 48, 200]) expect(badges(draw({ bot: { shape, color: '#34C759', chief: true }, size, still: true, badge: true })), `${shape} ${size}`).toHaveLength(1);
      expect(badges(draw({ bot: { shape, color: '#34C759', chief: true }, size: CHIEF_BADGE.min - 2, badge: true }))).toEqual([]);
    }
  });

  it('keeps its corner while the presence dot shows: the dot is at the other one', () => {
    for (const badge of [true, false]) {
      const html = draw({ bot: chief, size: 36, presence: 'needs-you', badge });
      expect(badges(html)).toHaveLength(badge ? 1 : 0);
      expect(html).toMatch(/data-presence="needs-you" class="absolute -start-px -bottom-px[^"]*bg-attention/);
    }
  });

  it('shows three dots while the bot works', () => {
    const html = draw({ bot: chief, size: 36, presence: 'working', badge: true });
    expect(html).toContain('data-presence="working"');
    expect(html.match(/<i /g)).toHaveLength(3);
  });
});
