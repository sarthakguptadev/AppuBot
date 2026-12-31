/**
 * Room for a big copy (a backup, a backup's download, "Download everything"), asked before it starts: a full disk stops
 * every bot on the computer, so a copy that would leave the disk nearly full isn't begun.
 */
import { stat, statfs } from 'node:fs/promises';
import { bytes } from '@appubot/chat-core';
import { RpcError } from '../util';
import { t } from '../i18n';

const GB = 1024 ** 3;
/** what stays free beside the copy: a tenth of the disk, 1 GB of a large one */
const spare = (total: number): number => Math.min(GB, total / 10);
/** the copies being made, by disk: what each was let take */
const taken = new Map<number, number>();

/** Runs `make`, which writes up to `size` bytes on the disk `dir` is on. A disk that can't be read isn't held against it. */
export async function withRoom<T>(dir: string, size: number, make: () => Promise<T>): Promise<T> {
  const disk = await statfs(dir).then((s) => ({ total: s.blocks * s.bsize, free: s.bavail * s.bsize }), () => null);
  const { dev } = await stat(dir);
  const others = taken.get(dev) ?? 0;
  if (disk && disk.total > 0) {
    const need = size + spare(disk.total);
    const free = Math.max(0, disk.free - others);
    // said a little high, so what is rounded for reading never looks like enough
    if (free < need) throw new RpcError('no_space', t('main.diskRoom', { need: bytes(need * 1.1), free: bytes(free) }));
  }
  taken.set(dev, others + size);
  try { return await make(); } finally { taken.set(dev, taken.get(dev)! - size); }
}
