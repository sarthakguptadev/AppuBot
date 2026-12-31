/** Room for a big copy: what must stay free, two copies at once, and a disk that can't be read. */
import { tmpdir } from 'node:os';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { withRoom } from './diskRoom';

const GB = 1024 ** 3;
const disk = vi.hoisted(() => ({ total: 0, free: 0, broken: false }));
vi.mock('node:fs/promises', async (real) => ({
  ...(await real<typeof import('node:fs/promises')>()),
  statfs: async () => { if (disk.broken) throw new Error('no such call'); return { blocks: disk.total, bavail: disk.free, bsize: 1 }; },
}));

const made = vi.fn(async () => 'made');
const ask = (size: number) => withRoom(tmpdir(), size, made);

beforeEach(() => { made.mockClear(); Object.assign(disk, { total: 20 * GB, free: 0, broken: false }); });

describe('room for a copy', () => {
  it('makes it while 1 GB stays free beside it, and never begins one that would leave less', async () => {
    disk.free = 4 * GB;
    expect(await ask(3 * GB)).toBe('made');
    await expect(ask(3 * GB + 1)).rejects.toMatchObject({ code: 'no_space', message: 'Not enough free space: this needs 4.4 GB, and 4.0 GB is free.' });
    // nearly full already: not even a small one
    disk.free = GB / 2;
    await expect(ask(1000)).rejects.toMatchObject({ code: 'no_space' });
    expect(made).toHaveBeenCalledTimes(1);
  });

  it('keeps a tenth of a small disk', async () => {
    Object.assign(disk, { total: 5 * GB, free: 2 * GB });
    expect(await ask(1.5 * GB)).toBe('made');
    await expect(ask(1.6 * GB)).rejects.toMatchObject({ code: 'no_space' });
  });

  it('counts a copy still being made, until it ends, well or not', async () => {
    disk.free = 6 * GB;
    let fail!: (e: Error) => void;
    const going = withRoom(tmpdir(), 3 * GB, () => new Promise<void>((_r, no) => { fail = no; }));
    await vi.waitFor(() => expect(fail).toBeTypeOf('function'));
    await expect(ask(3 * GB)).rejects.toMatchObject({ code: 'no_space' });
    fail(new Error('stopped'));
    await expect(going).rejects.toThrow('stopped');
    expect(await ask(3 * GB)).toBe('made');
  });

  it('makes it on a disk that can’t be read', async () => {
    disk.broken = true;
    expect(await ask(3 * GB)).toBe('made');
  });
});
