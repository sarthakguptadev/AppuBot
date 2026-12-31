/**
 * The chat's header: the bot itself standing on its name, its lowest point on the pill
 * whatever its shape and what it wears.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { BotAccessory, BotSchema, BotShape, type Bot } from '@appubot/protocol';
import { botAvatarLook } from '@appubot/chat-core';

vi.mock('../../lib/store', async (orig) => {
  const real = await orig<typeof import('../../lib/store')>();
  const useStore = Object.assign(<T,>(sel: (s: ReturnType<typeof real.getState>) => T): T => sel(real.getState()), real.useStore);
  return { ...real, useStore };
});

const px = (html: string, name: string): number => Number(new RegExp(`${name}:(-?[\\d.]+)px`).exec(html)?.[1]);

describe('the bot on its name', async () => {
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

  it('has no dot for a reply in another of its chats (its row in the list says so)', () => {
    expect(header(ada, { t2: true })).not.toContain('bg-unread');
  });
});
