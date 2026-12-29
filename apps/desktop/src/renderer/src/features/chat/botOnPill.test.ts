/**
 * The chat's header on the web: no disc, the bot itself larger and standing on its name, its lowest point on the pill
 * whatever its shape and what it wears, with the dot for another thread's unread reply drawn on the bot.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { BotAccessory, BotSchema, BotShape, type Bot } from '@appubot/protocol';
import { botAvatarLook } from '@appubot/chat-core';

vi.mock('../../lib/platform', async (real) => ({ ...(await real<object>()), IS_WEB: true }));
vi.mock('../../lib/store', async (orig) => {
  const real = await orig<typeof import('../../lib/store')>();
  const useStore = Object.assign(<T,>(sel: (s: ReturnType<typeof real.getState>) => T): T => sel(real.getState()), real.useStore);
  return { ...real, useStore };
});

const px = (html: string, name: string): number => Number(new RegExp(`${name}:(-?[\\d.]+)px`).exec(html)?.[1]);

describe('the bot on its name (the web)', async () => {
  beforeAll(() => { (globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) }; });
  const { setState } = await import('../../lib/store');
  const { ChatHeader } = await import('./ChatHeader');
  const ada = BotSchema.parse({ id: 'ada', slug: 'ada', name: 'Ada', providerId: 'claude-code', workspace: '/w', createdAt: 0, updatedAt: 0 });
  const header = (bot: Bot, unread: Record<string, boolean> = {}) => {
    setState({ bots: [bot], groups: [], threads: [{ id: 't1', botId: 'ada' }, { id: 't2', botId: 'ada' }], pendingPermissions: [], unread, selectedBotId: 'ada', selectedGroupId: null, mainPage: null, rightOpen: false } as never);
    return renderToStaticMarkup(createElement(ChatHeader, { bot, thread: { id: 't1', botId: 'ada' } as never }));
  };

  it('stands every shape, bare or wearing something, on its lowest point', () => {
    for (const shape of BotShape.options) for (const accessory of [undefined, ...BotAccessory.options]) {
      const html = header({ ...ada, shape, accessory });
      const look = botAvatarLook(shape, ada.color, accessory);
      expect(px(html, 'width'), shape).toBe(52);
      // the room under the body, which the header takes off: the body's foot is where the box would end
      expect(52 - px(html, '--ab-under'), `${shape} ${accessory}`).toBeCloseTo((52 * (look.base + 50 - look.middle)) / 100, 1);
    }
  });

  it('draws the unread dot on the bot, by the corner of its face', () => {
    expect(header(ada)).not.toContain('chat-identity-dot');
    const html = header(ada, { t2: true });
    expect(html.match(/chat-identity-dot/g)).toHaveLength(1);
    const orb = html.slice(html.indexOf('chat-identity-orb'), html.indexOf('chat-identity-name'));
    const at = /class="absolute" style="left:([\d.]+)%;top:([\d.]+)%"><span role="img"/.exec(orb);
    expect(Number(at?.[1])).toBeGreaterThan(60);
    expect(Number(at?.[1])).toBeLessThan(90);
    expect(Number(at?.[2])).toBeLessThan(50);
  });
});
