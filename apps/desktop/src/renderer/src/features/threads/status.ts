/** What a board row (and the reading panel's mark) says of a thread's state; a working one says its live step when it has one. */
import { t as tr } from '../../lib/i18n';
import type { BoardStatus } from './board';

export function statusText(status: BoardStatus, live?: string): string {
  switch (status) {
    case 'working': return live ?? tr('threads.status.working');
    case 'approval': return tr('threads.status.approval');
    case 'waiting': return tr('threads.status.waiting');
    case 'blocked': return tr('threads.status.blocked');
    case 'queued': return tr('sidebar.task.queued');
    case 'done': return tr('threads.status.done');
    case 'failed': return tr('sidebar.task.failed');
    case 'stopped': return tr('sidebar.task.stopped');
  }
}
