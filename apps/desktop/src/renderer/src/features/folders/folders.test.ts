import { describe, expect, it } from 'vitest';
import type { Bot, Group } from '@appubot/protocol';
import { folderNames } from './folders';

const bot = (folder?: string): Bot => ({ folder }) as unknown as Bot;
const group = (folder?: string): Group => ({ folder }) as unknown as Group;

describe('folderNames', () => {
  it('lists the folders something is in, in name order', () => {
    expect(folderNames([bot('Work'), bot(), bot('Admin')], [group('Work')])).toEqual(['Admin', 'Work']);
  });

  it('keeps a folder that nothing is in any more (its kept name), until it is removed by hand', () => {
    expect(folderNames([bot('Work')], [], ['Empty', 'Work'])).toEqual(['Empty', 'Work']);
    expect(folderNames([bot()], [], ['Empty'])).toEqual(['Empty']);
  });
});
