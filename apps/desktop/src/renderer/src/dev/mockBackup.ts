/** Dev-only: Settings › Backups in the browser preview (`?settings=backups`), a few saved backups and a working schedule. */
import type { BackupStatus } from '@appubot/protocol';
import type { Handlers } from './mockHandlers';
import type { MockGateway } from './MockGateway';
import { GatewayError } from '../lib/gateway';

type BackupHandlers = Pick<Handlers, 'backup.status' | 'backup.configure' | 'backup.run' | 'backup.delete' | 'backup.download' | 'backup.restore'>;

const H = 3600_000;

export function createBackupHandlers(g: MockGateway): BackupHandlers {
  const now = Date.now();
  const at = (ago: number) => now - ago;
  const name = (t: number) => {
    const d = new Date(t);
    const p = (n: number) => String(n).padStart(2, '0');
    return `appubot-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.appubot-backup`;
  };
  const made = [at(2 * H), at(26 * H), at(50 * H), at(74 * H)];
  let st: BackupStatus = {
    every: 'day', keep: 5, folder: '/Users/sarthak/Library/Application Support/AppuBot/backups', hasPassword: true, running: false,
    lastAt: made[0], nextAt: made[0]! + 24 * H, canRestore: true,
    backups: made.map((t, i) => ({ id: name(t), size: [412_300_000, 409_800_000, 398_100_000, 377_500_000][i]!, createdAt: t, auto: i > 0, computer: 'Sarthak’s MacBook Pro' })),
  };
  // `&backupfiles=none`: a first run, no password and nothing saved yet
  if (typeof location !== 'undefined' && new URLSearchParams(location.search).get('backupfiles') === 'none') {
    st = { ...st, every: 'off', hasPassword: false, backups: [] };
    delete st.lastAt;
    delete st.nextAt;
  }
  const set = (next: BackupStatus) => { st = next; g.emit('backup.status', st); return st; };
  return {
    'backup.status': () => st,
    'backup.configure': (p) => set({ ...st, ...(p.every ? { every: p.every } : {}), ...(p.keep ? { keep: p.keep, backups: st.backups.slice(0, p.keep) } : {}), ...(p.folder ? { folder: p.folder } : {}), ...(p.password ? { hasPassword: true } : {}) }),
    'backup.run': async () => {
      set({ ...st, running: true });
      await new Promise((r) => setTimeout(r, 1500));
      const t = Date.now();
      return set({ ...st, running: false, lastAt: t, lastError: undefined, nextAt: t + 24 * H, backups: [{ id: name(t), size: 413_000_000, createdAt: t, auto: false, computer: 'Sarthak’s MacBook Pro' }, ...st.backups].slice(0, st.keep) });
    },
    'backup.delete': (p) => set({ ...st, backups: st.backups.filter((b) => b.id !== p.id) }),
    'backup.download': (p) => ({ id: 'file_backup', name: p.id, mimeType: 'application/octet-stream', size: 1, url: '/files/file_backup' }),
    'backup.restore': async (p) => {
      await new Promise((r) => setTimeout(r, 800));
      if (p.password !== 'correct horse') throw new GatewayError('invalid_params', 'Wrong password.');
      return { restarting: true };
    },
  };
}
