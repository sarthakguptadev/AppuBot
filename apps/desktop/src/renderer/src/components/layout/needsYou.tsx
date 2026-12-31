import { shownPreview, stripMarkdown, type PermissionRequest, type Thread } from '@appubot/protocol';
import { Icon } from '../ui';
import { MessageCircle, ShieldCheck } from '../ui/icons';
import { t, useT } from '../../lib/i18n';

/** What a bot waits on you for: to review a step it asked to take, or to answer it. */
export type NeedKind = 'review' | 'answer';

/** The first request in the chat `threadId` still waiting on you (none once answered). */
export function waitingAsk(pending: readonly PermissionRequest[], threadId: string): PermissionRequest | undefined {
  return pending.find((p) => p.threadId === threadId && !p.resolvedAt);
}

/** A row that waits on you: the kind of chip it shows and the line under its name (the step it asks for, or its question). */
export function needOf(ask: Pick<PermissionRequest, 'title'> | undefined, latest: Pick<Thread, 'lastMessagePreview'> | undefined): { kind: NeedKind; line: string } {
  if (ask?.title.trim()) return { kind: 'review', line: stripMarkdown(ask.title).trim() };
  const last = shownPreview(latest?.lastMessagePreview);
  return { kind: ask ? 'review' : 'answer', line: last ? stripMarkdown(last) : t('shared.roster.needsYou') };
}

/** An amber chip at the end of a waiting row's name line: an icon and what to do (Review, Answer). */
export function NeedsYouChip({ kind }: { kind: NeedKind }) {
  const tr = useT();
  return (
    <span data-need={kind} className="ab-pill inline-flex h-[18px] shrink-0 items-center gap-[3px] rounded-full bg-warning-soft ps-[5px] pe-[7px] text-note leading-none font-medium text-warning">
      <Icon icon={kind === 'review' ? ShieldCheck : MessageCircle} size={12} className="shrink-0" />
      {tr(kind === 'review' ? 'sidebar.need.review' : 'sidebar.need.answer')}
    </span>
  );
}
