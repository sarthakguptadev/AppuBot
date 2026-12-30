/** In the web's bot list a working bot moves its whole body and keeps its size. */
import { describe, expect, it } from 'vitest';
import { BOT_BUSY, busyMs, type BotBusy } from '@appubot/chat-core';
import { pose } from './botBusy';

describe('a working bot in the list', () => {
  it('moves without a change of size', () => {
    for (const busy of Object.keys(BOT_BUSY) as BotBusy[]) {
      const poses = Array.from({ length: 60 }, (_, i) => pose(busy, (i / 60) * busyMs(busy), 1, true));
      expect(poses.filter((p) => p.includes('scale')), busy).toEqual([]);
      expect(new Set(poses).size, busy).toBeGreaterThan(10);
    }
  });

  it('squashes as before anywhere else', () => {
    expect(pose('run', 0, 1)).toContain('scale(');
  });
});
