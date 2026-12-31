import { useMemo } from 'react';
import type { PermissionRequest } from '@appubot/protocol';
import { cn } from '../../components/ui/cn';
import { lazyComponent } from '../../lib/lazyComponent';
import { useStore } from '../../lib/store';

// the chat's own, which comes back round to the screen: loaded as it is first needed
const ApprovalBar = lazyComponent(() => import('../chat/ApprovalBar').then((m) => m.ApprovalBar));

const NONE: PermissionRequest[] = [];

/** A bot's requests waiting for the person, oldest first. */
export function approvalsOf(pending: readonly PermissionRequest[], botId: string | undefined): PermissionRequest[] {
  const its = botId ? pending.filter((p) => p.botId === botId && !p.resolvedAt) : NONE;
  return its.length > 1 ? its.sort((a, b) => a.createdAt - b.createdAt) : its;
}

/**
 * What a bot asks while its screen fills the window, which covers its chat: over the picture's foot, above the pill;
 * under the pill on a phone, where the picture is small and the room is below. No keys: they are the screen's.
 */
export function ViewerApproval({ botId }: { botId?: string }) {
  const pending = useStore((s) => s.pendingPermissions);
  const name = useStore((s) => s.bots.find((b) => b.id === botId)?.name);
  const narrow = useStore((s) => s.narrow);
  const requests = useMemo(() => approvalsOf(pending, botId), [pending, botId]);
  if (!requests.length || !name) return null;
  return (
    <div className={cn('absolute start-1/2 z-10 w-[min(36rem,calc(100vw-24px))] -translate-x-1/2 rounded-card bg-[var(--ab-content)] text-fg shadow-[0_12px_40px_rgba(0,0,0,.5)] rtl:translate-x-1/2 [&>section]:mb-0 [&>section]:rounded-b-card [&>section]:border-b-[color:var(--ab-surface-border)]', narrow ? 'top-full mt-3' : 'bottom-full mb-3')}>
      <ApprovalBar requests={requests} botName={name} keys={false} />
    </div>
  );
}
