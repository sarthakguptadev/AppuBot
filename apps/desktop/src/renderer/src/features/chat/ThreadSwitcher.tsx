// One of a bot's threads as a row: its name, last message, time, unread dot and state; it renames in place and deletes
// (asked first). The side panel's Threads tab lists them (features/chat/ThreadsPanel.tsx); the header's own switcher
// popover, which this row was made for, went on 2026-11-17 with the thread's name in the header.
import { useEffect, useRef, useState } from 'react';
import { shownPreview, stripMarkdown, type Thread } from '@appubot/protocol';
import { liveStepLabel, rosterTime, sidePreview, threadTitle } from '@appubot/chat-core';
import { Archive, Pencil, RefreshCw, Square, Trash2, Unarchive } from '../../components/ui/icons';
import { Button, StatusOrb, Tooltip, cn } from '../../components/ui';
import { SideCount, StatusMark, type ThreadMark } from '../../components/layout/ThreadList';
import { call, deleteThread, renameThread } from '../../lib/actions';
import { useStore } from '../../lib/store';
import { ModelGlyph } from '../providers/ModelPicker';
import { useT } from '../../lib/i18n';

/**
 * One thread: its name, last message, time and state; renames in place and deletes (asked first) on hover. A side
 * thread (`side`) sits one step in under its chat, ends its first line in its mark (after a count of those still going
 * under it), says on its second line what it reported or is doing (`sidePreview`), and on hover stops (while it goes)
 * or tries again (once it failed) instead of renaming. `archive`: next to delete, it archives one that is done, or
 * takes an archived one back out.
 */
export function ThreadRow({ t, active, onScreen, unread, waiting, now, renaming, side, nested, archive, tabbable = false, onHover, onOpen, onRename, onRenamed }: {
  t: Thread; active: boolean; onScreen: boolean; unread: boolean; waiting: boolean; now: number; renaming: boolean;
  /** the list's one row Tab stops on (the arrows move between rows: ThreadsPanel); its actions follow it in Tab order */
  tabbable?: boolean;
  side?: { mark: ThreadMark; under: number; live: boolean; failed: boolean };
  nested?: boolean;
  archive?: 'archive' | 'unarchive';
  onHover: () => void; onOpen: () => void; onRename: () => void; onRenamed: () => void;
}) {
  const tr = useT();
  const [draft, setDraft] = useState('');
  const input = useRef<HTMLInputElement>(null);
  /** the edit ended (saved or cancelled): the blur of the input going away must not save it again */
  const ended = useRef(false);
  useEffect(() => {
    if (!renaming) return;
    ended.current = false;
    setDraft(threadTitle(t));
    requestAnimationFrame(() => input.current?.select());
  }, [renaming]);
  const save = () => { if (ended.current) return; ended.current = true; const v = draft; onRenamed(); void renameThread(t.id, v); };
  const cancel = () => { ended.current = true; onRenamed(); };
  // a side thread at work: its live step, when its turn is loaded here
  const step = useStore((s) => {
    if (!side?.live) return undefined;
    const c = s.convo[t.id];
    for (let i = (c?.ids.length ?? 0) - 1; i >= 0; i--) {
      const m = c!.byId[c!.ids[i]!];
      if (m?.role === 'agent' && m.status === 'streaming') return liveStepLabel(m.parts);
    }
    return undefined;
  });
  const preview = side ? sidePreview(t, step) : shownPreview(t.lastMessagePreview) ? stripMarkdown(shownPreview(t.lastMessagePreview)) : '';
  // the agent and model it runs on, under its time
  const agent = useStore((s) => s.providers.find((p) => p.id === t.providerId));
  const model = t.models.find((m) => m.id === t.modelId)?.name;

  return (
    <div
      role="listitem"
      aria-current={onScreen || undefined}
      data-thread-row={t.id}
      onMouseMove={onHover}
      className={cn(
        'group/thread relative rounded-row',
        onScreen ? 'bg-[color-mix(in_srgb,var(--ab-fg)_8%,transparent)]' : active ? 'bg-[color-mix(in_srgb,var(--ab-fg)_4.5%,transparent)]' : !renaming && 'transition-[background-color] duration-[120ms] ease-[var(--ease-t3)] motion-reduce:transition-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)] has-[:focus-visible]:bg-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)]',
      )}
    >
      {renaming ? (
        <div className="flex h-[52px] items-center px-2">
          <input
            ref={input}
            value={draft}
            maxLength={120}
            aria-label={tr('chat.thread.name')}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={save}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') { e.preventDefault(); save(); }
              else if (e.key === 'Escape') { e.preventDefault(); cancel(); }
            }}
            className="ab-pill squircle h-8 w-full rounded-md bg-surface-2 px-3 text-copy text-fg outline-none shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ab-fg)_22%,transparent)]"
          />
        </div>
      ) : (
        <>
          <button
            type="button"
            data-thread-open={t.id}
            tabIndex={tabbable ? 0 : -1}
            onClick={onOpen}
            className={cn('squircle flex w-full min-w-0 flex-col gap-px rounded-row px-2.5 py-2 text-start outline-none', nested && 'ps-[22px]')}
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <span className={cn('min-w-0 truncate text-copy', unread ? 'font-semibold text-fg' : 'text-fg')}>{threadTitle(t)}</span>
              <span className="min-w-1 flex-1" />
              {/* where it stands and when: the hover actions take this place, so all of it gives way to them */}
              <span className="flex shrink-0 items-center gap-1.5 transition-opacity group-hover/thread:opacity-0 group-has-[:focus-visible]/thread:opacity-0">
                {side ? (
                  <>
                    <SideCount count={side.under} />
                    <StatusMark mark={side.mark} />
                  </>
                ) : (
                  <>
                    {t.status === 'running' ? <StatusOrb state="working" size={11} /> : null}
                    {waiting ? <span role="img" aria-label={tr('chat.header.needsYou')} className="ab-dot size-2 shrink-0 rounded-full bg-attention" /> : null}
                    {unread ? <span role="img" aria-label={tr('chat.thread.unread')} className="ab-dot size-2 shrink-0 rounded-full bg-unread" /> : null}
                  </>
                )}
                <time className="shrink-0 text-note tabular-nums text-muted">{rosterTime(t.updatedAt, now)}</time>
              </span>
            </span>
            <span className="flex min-w-0 items-center gap-1.5">
              <span className={cn('min-w-0 flex-1 truncate text-ui leading-[17px]', unread ? 'text-fg-2' : 'text-muted')}>{preview || tr('chat.thread.noMessages')}</span>
              {agent || model ? (
                <span data-thread-model className="flex max-w-[45%] shrink-0 items-center gap-1 text-note text-muted">
                  {agent ? <ModelGlyph agent={agent} model={{ id: t.modelId, name: model }} size={12} className="shrink-0 opacity-80" /> : null}
                  {model ? <span className="truncate">{model}</span> : null}
                </span>
              ) : null}
            </span>
          </button>
          {/* hover actions sit over the time */}
          <span className="pointer-events-none absolute top-1 end-1 flex items-center gap-px opacity-0 transition-opacity group-hover/thread:pointer-events-auto group-hover/thread:opacity-100 group-has-[:focus-visible]/thread:pointer-events-auto group-has-[:focus-visible]/thread:opacity-100">
            {side?.live ? (
              <Tooltip label={tr('composer.stop')}>
                <Button size="icon-xs" variant="plain" icon={Square} aria-label={tr('composer.stop')} tabIndex={tabbable ? 0 : -1} onClick={() => void call('threads.task', { id: t.id, action: 'stop' }, { errorTitle: tr('composer.stopFailed') })} />
              </Tooltip>
            ) : side?.failed ? (
              <Tooltip label={tr('chat.failure.retry')}>
                <Button size="icon-xs" variant="plain" icon={RefreshCw} aria-label={tr('chat.failure.retry')} tabIndex={tabbable ? 0 : -1} onClick={() => void call('threads.task', { id: t.id, action: 'retry' })} />
              </Tooltip>
            ) : side ? null : (
              <Tooltip label={tr('common.rename')}>
                <Button size="icon-xs" variant="plain" icon={Pencil} aria-label={tr('chat.thread.rename')} tabIndex={tabbable ? 0 : -1} onClick={onRename} />
              </Tooltip>
            )}
            {archive ? (
              <Tooltip label={tr(archive === 'archive' ? 'chat.thread.archive' : 'chat.thread.unarchive')}>
                <Button
                  size="icon-xs" variant="plain" icon={archive === 'archive' ? Archive : Unarchive} tabIndex={tabbable ? 0 : -1}
                  aria-label={tr(archive === 'archive' ? 'chat.thread.archive' : 'chat.thread.unarchive')}
                  onClick={() => void call('threads.archive', { id: t.id, archived: archive === 'archive' })}
                />
              </Tooltip>
            ) : null}
            <Tooltip label={tr('common.delete')}>
              <Button size="icon-xs" variant="plain" icon={Trash2} aria-label={tr('chat.thread.delete')} tabIndex={tabbable ? 0 : -1} onClick={() => deleteThread(t.id)} className="hover:text-danger active:text-danger" />
            </Tooltip>
          </span>
        </>
      )}
    </div>
  );
}
