/** The Dashboard's cards as the computer keeps them (`dashboard.get`, kept current by `dashboard.updated`). */
import { create } from 'zustand';
import type { Dashboard } from '@appubot/protocol';
import { rpc } from '../../lib/gateway';

interface DashboardStore {
  board: Dashboard | null;
  /** the computer's version predates the Dashboard */
  outdated: boolean;
  failed: boolean;
}

export const useDashboard = create<DashboardStore>()(() => ({ board: null, outdated: false, failed: false }));

export function loadDashboard(): void {
  rpc('dashboard.get', {}).then(
    (board) => useDashboard.setState({ board, outdated: false, failed: false }),
    (e: unknown) => {
      const unknown = (e as { code?: string } | null)?.code === 'unknown_method' || /Unknown method/.test(String((e as Error)?.message ?? e));
      useDashboard.setState((s) => ({ outdated: unknown, failed: !unknown, board: s.board ?? { cards: [] } }));
    },
  );
}
