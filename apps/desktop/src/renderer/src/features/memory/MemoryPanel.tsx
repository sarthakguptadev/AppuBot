import { useEffect, useMemo, useRef, useState } from 'react';
import { Brain, FolderSearch } from '../../components/ui/icons';
import { Button, EmptyState, Skeleton, Tooltip } from '../../components/ui';
import { PageFoot } from '../../components/layout/PanelRows';
import { call } from '../../lib/actions';
import { mod, useAutoSave } from '../../lib/hooks';
import { native } from '../../lib/native';
import { SHOW_IN_FOLDER } from '../../lib/platform';
import { useRemoteComputer } from '../cloud/remoteFiles';
import { getState, selectSelectedBot, selectSelectedThread, useStore } from '../../lib/store';
import { isLocalId } from '../../lib/outbox';
import { activeComputer } from '../../lib/gateway';
import { remember } from '../../lib/remembered';
import { featureUsed } from '../../lib/analytics';
import { MEMORY_CAP_LABEL, memoryStats } from '@appubot/chat-core';
import { MarkdownEditor } from '../../components/ui/MarkdownEditor';
import { tn, useT } from '../../lib/i18n';

/** a bot's memory as last read on a cloud computer (`remembered`, kept in its sealed saved copy; this Mac's own is read
 * at once from disk, and its remembered answers in localStorage never hold what a bot remembers) */
type KeptMemory = { memory: string; path: string };
const memoryKey = (botId: string): string => `memory:${botId}`;

/**
 * Editable MEMORY.md for the selected bot: shared by all its threads, each new thread starts with it. No buttons and
 * no explanation over it (the owner's call, 2026-11-17): edits save by themselves a moment after typing stops
 * (`useAutoSave`; ⌘S saves now), and emptying the text clears the memory. It is read again when the tab opens, the
 * connection comes up and the bot's turn ends (it may have remembered something), unless an edit is on its way.
 */
export function MemoryPanel() {
  const t = useT();
  const remote = useRemoteComputer();
  const bot = useStore(selectSelectedBot);
  const botId = bot?.id;
  const [saved, setSaved] = useState('');
  const [draft, setDraft] = useState('');
  const [path, setPath] = useState('');
  /**
   * pending: what the computer holds is on its way (a copy read here before shows meanwhile, else grey lines); ready:
   * it was read, and edits save; failed: the read came back without it while connected (one the connection cut off
   * is asked again once it is back)
   */
  const [status, setStatus] = useState<'pending' | 'ready' | 'failed'>('pending');
  const loadSeq = useRef(0);
  const shown = useRef<string | undefined>(botId);
  shown.current = botId;
  const { queue, flush, busy } = useAutoSave();
  // the computer on screen's connection: right after switching computers it isn't up yet, so memory loads once it is
  const connected = useStore((s) => s.conn === 'connected');
  // the bot's turn on screen: once it ends, the bot may have added to its memory
  const working = useStore((s) => { const t = selectSelectedThread(s); return !!t && t.botId === botId && t.status === 'running'; });
  // a copy read on this computer before (a cloud computer's) stands in while it is read again
  const kept = useStore((s) => !!botId && !!s.remembered[memoryKey(botId)]);

  // until what the computer holds is read, nothing typed is saved (it would replace what couldn't be read)
  const ready = status === 'ready';
  // an edit not saved yet: nothing read from the computer may replace it
  const editing = useRef(false);
  editing.current = busy || draft !== saved;

  /** Read what the computer holds; what was typed meanwhile stands, and a failed look again keeps the text on screen. */
  const load = async (id: string) => {
    const seq = ++loadSeq.current;
    const from = activeComputer();
    const res = await call('bots.memory.get', { id }, { errorTitle: t('memory.loadFailed') });
    if (seq !== loadSeq.current) return;
    if (!res) {
      if (getState().conn === 'connected') setStatus((s) => (s === 'ready' ? s : 'failed'));
      return;
    }
    if (editing.current) return;
    if (from === 'cloud') remember(memoryKey(id), { memory: res.memory ?? '', path: res.path ?? '' }, from);
    setSaved(res.memory ?? '');
    setDraft(res.memory ?? '');
    setPath(res.path ?? '');
    setStatus('ready');
  };

  useEffect(() => {
    // the copy read last time on this computer shows at once (lib/remembered.ts), read again behind it; nothing typed
    // is saved until that read is back (`ready`)
    const kept = botId ? (getState().remembered[memoryKey(botId)]?.value as KeptMemory | undefined) : undefined;
    setSaved(kept?.memory ?? '');
    setDraft(kept?.memory ?? '');
    setPath(kept?.path ?? '');
    setStatus('pending');
    // a bot still being made has no memory to read yet: it is read once the computer has the bot
    if (botId && !isLocalId(botId) && useStore.getState().conn === 'connected') void load(botId);
    // another bot on screen: what was typed for this one is saved first
    return flush;
  }, [botId]);

  // the connection coming (back) up, and the bot's turn ending: read it again
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (connected && botId && !isLocalId(botId) && !editing.current) void load(botId);
  }, [connected, working]);
  const stats = useMemo(() => memoryStats(draft), [draft]);

  const edit = (value: string) => {
    if (!botId || !ready) return;
    setDraft(value);
    const id = botId;
    queue(async () => {
      const from = activeComputer();
      const res = await call('bots.memory.set', { id, memory: value }, { errorTitle: t('memory.saveFailed') });
      if (res) featureUsed('memory');
      if (res && from === 'cloud') remember(memoryKey(id), { memory: value, path: (getState().remembered[memoryKey(id)]?.value as KeptMemory | undefined)?.path ?? '' }, from);
      if (res && shown.current === id) setSaved(value);
    });
  };

  if (!bot) {
    return (
      <div className="flex h-full flex-col">
        <EmptyState icon={Brain} title={t('memory.noBot')} body={t('memory.pickBot')} className="flex-1" />
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      {stats.overCap ? (
        <p className="px-5 pb-2.5 text-note text-warning">{t('memory.overCap', { cap: MEMORY_CAP_LABEL })}</p>
      ) : null}

      <div className="relative flex min-h-0 flex-1 flex-col px-4 pt-1">
        {status === 'failed' ? (
          <EmptyState
            icon={Brain} title={t('memory.cantLoad')} className="flex-1"
            body={t('memory.cantLoadBody', { name: bot.name })}
            action={<Button size="sm" variant="secondary" onClick={() => { setStatus('pending'); void load(bot.id); }}>{t('chat.failure.retry')}</Button>}
          />
        ) : status === 'pending' && !kept ? (
          <Skeleton rows={[58, 76, 44, 68, 36]} icon={false} className="pt-1" />
        ) : (
          <MarkdownEditor
            value={draft}
            onChange={edit}
            onKeyDown={(e) => {
              if (mod(e) && e.key.toLowerCase() === 's') { e.preventDefault(); flush(); }
            }}
            label="MEMORY.md"
            accent={bot.color}
            ariaLabel={t('memory.editorLabel', { name: bot.name })}
            placeholder={t('memory.placeholder', { name: bot.name })}
            lineNumbers={false}
            className="panel-text min-h-0 flex-1"
          />
        )}
      </div>

      <div className="px-4"><PageFoot>
        <span className="min-w-0 flex-1 truncate font-mono text-tiny text-muted select-text" title={path}>
          {path || ' '}
        </span>
        {busy ? <span role="status" className="shrink-0">{t('memory.saving')}</span>
          : ready && !stats.empty ? <span className="shrink-0 tabular-nums">{tn('memory.entries', stats.entries, { size: stats.size })}</span> : null}
        {/* a remote computer's memory file isn't in this Mac's Finder */}
        {path && !remote ? (
          <Tooltip label={SHOW_IN_FOLDER}>
            <Button variant="ghost" size="icon-sm" icon={FolderSearch} aria-label={SHOW_IN_FOLDER} onClick={() => void native().showInFolder(path)} />
          </Tooltip>
        ) : null}
      </PageFoot></div>
    </div>
  );
}
