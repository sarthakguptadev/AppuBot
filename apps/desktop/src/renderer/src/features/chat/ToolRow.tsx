/**
 * The rows a bot's working is listed in. Each tool call is one quiet line, an icon and a sentence ("Ran `npm test`")
 * that light up together under the pointer and open onto the call's details. Two or more calls in a row share one
 * summary line; an edit gets a row per file it changed ("Edited a.ts +3 -1"); a thought shows its last line.
 */
import { memo, useState, type ReactNode } from 'react';
import {
  Brain, ComputerUse, Copy, Eye, EyeOff, File, Globe, Hammer, MessageSquare, PenLine, Search, Send, SquareTerminal, ToggleLeft,
  type IconComponent,
} from '../../components/ui/icons';
import { Icon, cn, contextMenu } from '../../components/ui';
import { onSameBeat } from '../../lib/sameBeat';
import { useStore } from '../../lib/store';
import { FoldChevron, FoldRegion } from './Fold';
import { LiveElapsed } from './LiveTimer';
import { ChatMarkdown } from './Markdown';
import { LineCounts, ToolDetails, canOpenDetails } from './ToolDetails';
import { t, tn, useT } from '../../lib/i18n';
import { Trans } from '../../lib/Trans';
import {
  basename, editedFiles, rawCommand, failureInfo, isRunning, summarizeGroup, thoughtLine, toolIconKey, toolMeta, trailSentence,
  type Category, type ToolCallPart, type ToolIconKey, type ToolMeta,
} from '@appubot/chat-core';
import { copyText } from './copyImage';

/** Classes for a row and what lights up with it; `call` rows are tool calls and thoughts, `file` rows an edit's files. */
const LOOK = {
  call: {
    row: 'group/tool-row flex w-full items-center gap-1.5 text-start transition-[opacity,translate] duration-200 focus-visible:outline-none',
    ink: 'text-muted transition-colors group-hover/tool-row:text-fg group-focus-visible/tool-row:text-fg',
  },
  file: {
    row: 'group/file-row flex w-full max-w-full items-center gap-1.5 text-start transition-colors duration-150 focus-visible:outline-none',
    ink: 'text-muted transition-colors group-hover/file-row:text-fg group-focus-visible/file-row:text-fg',
  },
} as const;
const ARROW_INK = 'text-muted/70 group-hover/tool-row:text-fg group-hover/file-row:text-fg group-focus-visible/tool-row:text-fg group-focus-visible/file-row:text-fg';
/** A command inside a sentence ("Ran `ls`"), drawn like inline code in a reply. */
const COMMAND_CHIP = 'rounded-[0.4rem] bg-user-bubble px-[0.35rem] py-[0.05rem] font-mono text-note text-fg/80';

const ICONS: Record<ToolIconKey | Category | 'mixed', IconComponent> = {
  command: SquareTerminal, read: File, edit: PenLine, search: Search, fetch: Globe, think: Brain, mode: ToggleLeft, computer: ComputerUse,
  send: Send, ask: MessageSquare, tool: Hammer, other: Hammer, mixed: Hammer,
};

export const toolIcon = (call: ToolCallPart): IconComponent => ICONS[toolIconKey(call)];

function RowIcon({ icon, className }: { icon: IconComponent; className?: string }) {
  return (
    <span aria-hidden className={cn('flex size-4 shrink-0 items-center justify-center', className)}>
      <Icon icon={icon} size={14} className="size-3.5" />
    </span>
  );
}

function CallSentence({ call, running }: { call: ToolCallPart; running: boolean }) {
  const { verb, object, chip } = trailSentence(call, running);
  if (!object) return <>{verb}</>;
  return <>{verb} {chip ? <code className={COMMAND_CHIP}>{object}</code> : object}</>;
}

/** What follows the sentence: " · 12s elapsed" ticking, " · Failed · exit 1" in red, " · Cancelled · 4s elapsed". */
function CallTail({ meta }: { meta: ToolMeta | null }) {
  if (meta === null) return null;
  if (meta.tone === 'running') return <span> · <Trans k="chat.tool.elapsed" params={{ time: <LiveElapsed since={meta.since} /> }} /></span>;
  return <span className={meta.tone === 'failed' ? 'text-danger' : undefined}> · {meta.text}</span>;
}

/**
 * A row that opens its details right under it, the arrow after its text. Right-click offers the same and, where there
 * is one, a copy of what the row is about (the command it ran, the file it changed).
 */
function OpenableRow({ line, below, children, look = LOOK.call.row, detailsClassName = 'ms-5 min-w-0 pt-2', title, copy }: {
  line: ReactNode; below?: ReactNode; children: ReactNode; look?: string; detailsClassName?: string; title?: string;
  copy?: { label: string; text: string };
}) {
  const [open, setOpen] = useState(false);
  const flip = () => setOpen((o) => !o);
  const menu = contextMenu(() => {
    const items = [{ label: open ? t('chat.header.hideDetails') : t('ctx.showDetails'), icon: open ? EyeOff : Eye, onSelect: flip }];
    if (copy?.text) items.push({ label: copy.label, icon: Copy, onSelect: () => copyText(copy.text) });
    return items;
  });
  return (
    <div className="group/tool-details min-w-0" onContextMenu={menu}>
      <button type="button" aria-expanded={open} title={title} onClick={flip} className={look}>
        {line}
        <FoldChevron open={open} className={ARROW_INK} />
      </button>
      {below}
      <FoldRegion open={open} className={detailsClassName}>{children}</FoldRegion>
    </div>
  );
}

/** One row per file an edit changed; the call's tail goes on the last. */
function EditedFileRows({ call, meta }: { call: ToolCallPart; meta: ToolMeta | null }) {
  useT();
  const files = editedFiles(call);
  return (
    <div className="space-y-0.5">
      {files.map((file, i) => {
        // with several files, each row opens onto its own file's changes only
        const own = files.length === 1 ? call : { ...call, content: call.content.filter((c) => c.type !== 'diff' || c.path === file.path) };
        const line = (
          <>
            <RowIcon icon={PenLine} className={LOOK.file.ink} />
            <span className={cn('shrink-0 text-copy', LOOK.file.ink)}>{t('chat.tool.edited')}</span>
            <span className={cn('max-w-[28rem] truncate text-copy underline-offset-2 group-hover/file-row:underline group-focus-visible/file-row:underline', LOOK.file.ink)}>{basename(file.path)}</span>
            {file.added || file.removed ? <span className="shrink-0 text-copy whitespace-nowrap tabular-nums"><LineCounts added={file.added} removed={file.removed} /></span> : null}
            {meta && i === files.length - 1 ? <span className={cn('shrink-0 text-copy', LOOK.file.ink)}><CallTail meta={meta} /></span> : null}
          </>
        );
        if (!canOpenDetails(own)) return <div key={file.path} className={LOOK.file.row} title={file.path}>{line}</div>;
        return (
          <OpenableRow key={file.path} look={LOOK.file.row} line={line} title={file.path} copy={{ label: t('ctx.copyPath'), text: file.path }}>
            <ToolDetails part={own} />
          </OpenableRow>
        );
      })}
    </div>
  );
}

interface RowProps { part: ToolCallPart; settled: boolean; interrupted?: boolean; endedAt?: number }

export const ToolRow = memo(function ToolRow({ part, settled, interrupted, endedAt }: RowProps) {
  useT();
  const running = isRunning(part, settled);
  const meta = toolMeta(part, { settled, interrupted, endedAt });
  const needsApproval = useStore((s) => running && s.pendingPermissions.some((p) => p.toolCallId === part.toolCallId));
  if (part.kind === 'edit' && editedFiles(part).length > 0) return <div className="py-0.5"><EditedFileRows call={part} meta={meta} /></div>;

  const line = (
    <>
      <RowIcon icon={toolIcon(part)} className={LOOK.call.ink} />
      <div className="min-w-0 overflow-hidden">
        <p className={cn('truncate text-copy leading-5', LOOK.call.ink)}>
          <span><CallSentence call={part} running={running} /></span>
          <CallTail meta={meta} />
          {needsApproval ? <span className="text-warning"> · {t('chat.tool.needsApproval')}</span> : null}
        </p>
      </div>
    </>
  );
  // a failed call's telling line sits under the row, lined up with its text
  const why = part.status === 'failed' ? failureInfo(part).excerpt : undefined;
  const reason = why ? <p className="truncate ps-[1.375rem] font-mono text-note leading-5 text-danger/85" title={why}>{why}</p> : null;
  const copy = part.kind === 'execute' ? { label: t('ctx.copyCommand'), text: rawCommand(part.rawInput) ?? '' } : undefined;
  return (
    <div className="py-0.5">
      {canOpenDetails(part) ? (
        <OpenableRow line={line} below={reason} copy={copy}><ToolDetails part={part} /></OpenableRow>
      ) : (
        <>
          <div className={LOOK.call.row}>{line}</div>
          {reason}
        </>
      )}
    </div>
  );
});

/**
 * Two or more calls in a row as one line. Once done: "Read 2 files, ran 3 commands, 1 failed". While still going (the
 * run ends the turn so far, or a call in it runs): the newest call's own sentence, the earlier ones behind it.
 */
export function ToolGroupRow({ tools, settled, liveTail, interrupted, endedAt, folded }: {
  tools: ToolCallPart[]; settled: boolean; liveTail: boolean; interrupted?: boolean; endedAt?: number; folded?: boolean;
}) {
  useT();
  const [open, setOpen] = useState(false);
  const summary = summarizeGroup(tools, settled);
  const latest = settled || !(liveTail || summary.running) ? null : tools.at(-1)!;
  const latestFiles = latest?.kind === 'edit' ? editedFiles(latest).length : 0;
  // an edit of several files shows a count, so its file rows stay behind the line with the rest
  const inside = latest && latestFiles <= 1 ? tools.slice(0, -1) : tools;
  let label: ReactNode = (
    <>
      {summary.label}
      {summary.failed ? <>, <span className="text-danger">{t('chat.tool.failedCount', { count: summary.failed })}</span></> : null}
    </>
  );
  if (latest) label = latestFiles > 1 ? tn('chat.changes.edited', latestFiles) : <CallSentence call={latest} running={isRunning(latest, settled)} />;
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="inline-flex max-w-full items-center gap-1.5 py-0.5 text-start text-copy leading-normal text-muted hover:text-fg"
      >
        <RowIcon icon={latest ? toolIcon(latest) : ICONS[summary.icon]} />
        <span className="min-w-0 truncate">{label}</span>
        <FoldChevron open={open} className="text-muted/70" />
      </button>
      <FoldRegion open={open} className={folded ? 'space-y-0.5 pt-0.5' : 'space-y-px pt-0.5'}>
        {inside.map((call) => <ToolRow key={call.toolCallId} part={call} settled={settled} interrupted={interrupted} endedAt={endedAt} />)}
      </FoldRegion>
    </div>
  );
}

/** A thought as one row: no icon, its last line, the whole thought when opened (if there is more to it). */
export const ThoughtRow = memo(function ThoughtRow({ text }: { text: string }) {
  const line = thoughtLine(text);
  if (!line) return null;
  const shown = (
    <div className="min-w-0 overflow-hidden">
      <p className={cn('text-copy leading-5 break-words whitespace-pre-wrap', LOOK.call.ink)}>{line}</p>
    </div>
  );
  const more = text.trim() !== line;
  return (
    <div className="py-0.5">
      {more ? (
        <OpenableRow line={shown} detailsClassName="min-w-0 pt-2"><ChatMarkdown text={text} variant="muted" /></OpenableRow>
      ) : (
        <div className={LOOK.call.row}>{shown}</div>
      )}
    </div>
  );
});

/** The last line of a turn that is still thinking: "Thinking" with its icon under one shimmer. */
export function ThinkingRow() {
  useT();
  return (
    <div className="pb-1">
      <div ref={onSameBeat} role="status" className="shimmer-group flex w-fit items-center gap-1.5 pt-0.5 text-copy leading-normal text-muted">
        <span aria-hidden className="flex shrink-0"><Icon icon={Brain} size={14} className="size-[1.125em] opacity-100" /></span>
        <span>{t('chat.tool.thinking')}</span>
      </div>
    </div>
  );
}
