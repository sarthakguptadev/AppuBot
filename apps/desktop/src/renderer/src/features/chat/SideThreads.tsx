// Side threads in the chat (protocol `Thread.task`, chat-core sideThreads.ts): the threads a turn started, as one live
// card that leaves once they're all done. A side thread's report draws nothing: its agent reads it and answers in its
// own words. Those still going are in the side panel's Threads tab. (A side thread's header links back to its chat:
// ChatHeader's ParentLink.)
import { useMemo } from 'react';
import type { Part, TaskState, Thread } from '@appubot/protocol';
import { hiddenThreadLine, isLiveState, taskState, threadTitle } from '@appubot/chat-core';
import { contextMenu } from '../../components/ui';
import { threadMenuItems } from '../../components/layout/rowMenus';
import { StatusMark, shownState, type ThreadMark } from '../../components/layout/ThreadList';
import { call, deleteThread, openThread } from '../../lib/actions';
import { t, tn, useT } from '../../lib/i18n';
import { ui, useStore } from '../../lib/store';
import { ModelGlyph } from '../providers/ModelPicker';

type SystemPart = Extract<Part, { type: 'system' }>;

const markFor = (s: TaskState): ThreadMark => s;

/**
 * The threads a turn of the main thread started (the system part's `started`), the one card threads draw in the chat:
 * how many, then a row for each (where it stands, live: a spinner while it works, a check once done; its title; its
 * model's mark and name) that opens it. Once none of them is still going it leaves the chat (`hiddenThreadLine`). A
 * thread the snapshot doesn't hold yet is left out until it comes.
 */
export function StartedCard({ part }: { part: SystemPart }) {
  useT();
  const ids = part.started!.threadIds;
  const all = useStore((s) => s.threads);
  const pending = useStore((s) => s.pendingPermissions);
  const rows = useMemo(() => ids.map((id) => all.find((x) => x.id === id)).filter((x): x is Thread => !!x), [ids, all]);
  const providers = useStore((s) => s.providers);
  if (hiddenThreadLine({ parts: [part] }, all)) return null;
  return (
    <section aria-label={tn('chat.task.started', ids.length)} className="chat-generative glass-raised squircle w-full max-w-[34rem] rounded-card">
      <div className="flex flex-col px-1.5 pt-2.5 pb-1.5">
        <span className="px-2.5 pb-1 text-ui leading-snug text-muted">{tn('chat.task.started', ids.length)}</span>
        {rows.map((k) => {
          const waiting = pending.some((p) => p.threadId === k.id);
          const st = waiting ? 'waiting' : shownState(k, all);
          const agent = providers.find((p) => p.id === k.providerId);
          const model = k.models.find((m) => m.id === k.modelId)?.name;
          return (
            <button
              key={k.id}
              type="button"
              data-thread-id={k.id}
              onClick={() => void openThread(k.id)}
              // the thread's own actions, as its row in the sidebar has them
              onContextMenu={contextMenu(() => threadMenuItems({
                side: { live: isLiveState(taskState(k)), failed: taskState(k) === 'failed' },
                unread: !!useStore.getState().unread[k.id],
                onScreen: false,
                on: {
                  open: () => void openThread(k.id), rename: () => {},
                  markRead: () => ui.markRead(k.id), markUnread: () => ui.markUnread(k.id),
                  stop: () => void call('threads.task', { id: k.id, action: 'stop' }, { errorTitle: t('composer.stopFailed') }),
                  retry: () => void call('threads.task', { id: k.id, action: 'retry' }),
                  archive: () => {}, remove: () => deleteThread(k.id),
                },
              }))}
              className="ab-press flex h-9 w-full items-center gap-2.5 rounded-[calc(var(--radius-card)-6px)] px-2.5 text-start outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_5%,transparent)] active:bg-[color-mix(in_srgb,var(--ab-fg)_8%,transparent)] focus-visible:shadow-[inset_0_0_0_2px_var(--ab-ring)]"
            >
              <StatusMark mark={markFor(st)} />
              <span className="min-w-0 flex-1 truncate text-copy text-fg">{threadTitle(k)}</span>
              {agent ? <ModelGlyph agent={agent} model={{ id: k.modelId, name: model }} size={13} className="shrink-0 opacity-80" /> : null}
              {model ? <span className="shrink-0 text-ui text-muted">{model}</span> : null}
            </button>
          );
        })}
      </div>
    </section>
  );
}
