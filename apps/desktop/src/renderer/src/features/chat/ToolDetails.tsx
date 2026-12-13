/**
 * What a tool row shows when it is opened: a command with what it printed, the changes it made to files, the text it
 * read or returned, pictures it produced, links to files, and the screen after a computer action.
 */
import { memo, useMemo, type ReactNode } from 'react';
import { FileText } from '../../components/ui/icons';
import type { ToolContent } from '@appubot/protocol';
import { Icon, cn } from '../../components/ui';
import { linkTarget } from '../../lib/gateway';
import { native } from '../../lib/native';
import { openFileById } from '../../lib/openFile';
import { useStore } from '../../lib/store';
import { useCloudFiles } from '../cloud/cloudClient';
import { useFileSrc } from '../cloud/remoteFiles';
import { ChatMarkdown, CopyButton } from './Markdown';
import { tn, useT } from '../../lib/i18n';
import { basename, collapse, diffLines, diffStats, rawCommand, toolOutput, type ToolCallPart } from '@appubot/chat-core';

/** Lines added and removed, in the diff colours ("+3 -1"); nothing when both are zero. */
export function LineCounts({ added, removed, className }: { added: number; removed: number; className?: string }) {
  if (added === 0 && removed === 0) return null;
  return (
    <span className={cn('inline-flex items-baseline gap-1.5 tabular-nums', className)}>
      <span className="text-[color:var(--ab-diff-add)]">+{added}</span>
      <span className="text-[color:var(--ab-diff-del)]">-{removed}</span>
    </span>
  );
}

/** The frame every block of monospaced output sits in: the code tint, rounded, scrolling past 22rem. */
const MONO_FRAME = 'selectable max-h-[22rem] overflow-auto rounded-card bg-code-bg font-mono text-note leading-[1.6]';
const WRAPPED = 'px-3 py-2.5 break-words whitespace-pre-wrap text-fg-2';

/** A command as typed at a prompt (`$ command`) and what it printed, with a copy button on hover. */
export function TerminalBlock({ command, output, maxHeight }: { command?: string; output?: string; maxHeight?: number }) {
  const t = useT();
  const printed = (output ?? '').replace(/\n+$/, '');
  const copy = command ? `$ ${command}\n${printed}` : printed;
  let body: ReactNode = printed;
  if (!printed && !command) body = <span className="text-muted">{t('chat.tool.noOutput')}</span>;
  return (
    <div className="group/block relative">
      <pre className={cn(MONO_FRAME, WRAPPED)} style={maxHeight ? { maxHeight } : undefined}>
        {command ? (
          <>
            <span className="text-muted select-none">$ </span>
            <span className="text-fg">{command}</span>
            {printed ? '\n' : ''}
          </>
        ) : null}
        {body}
      </pre>
      {copy ? <CopyButton text={copy} iconOnly className="absolute top-1.5 end-1.5 bg-[color:var(--ab-popover)] opacity-0 transition-opacity group-hover/block:opacity-100" /> : null}
    </div>
  );
}

/** `cat -n` output: every line a number, a tab, then the text. */
const NUMBERED = /^\s*\d+\t/;
const NUMBER_AND_TEXT = /^\s*(\d+)\t(.*)$/;

/** Text a tool read from a file; when every line carries a `cat -n` number, the numbers go in a quiet gutter. */
function ReadText({ text }: { text: string }) {
  const lines = text.replace(/\n+$/, '').split('\n');
  if (!lines.every((line) => line === '' || NUMBERED.test(line))) return <pre className={cn(MONO_FRAME, WRAPPED)}>{text}</pre>;
  return (
    <pre className={cn(MONO_FRAME, 'py-2 text-fg-2')}>
      {lines.map((line, i) => {
        const parts = NUMBER_AND_TEXT.exec(line);
        return (
          <span key={i} className="flex min-w-max px-3">
            <span className="w-8 shrink-0 pe-3 text-end text-muted/70 select-none">{parts ? parts[1] : ''}</span>
            <span className="whitespace-pre">{(parts ? parts[2] : line) || ' '}</span>
          </span>
        );
      })}
    </pre>
  );
}

const SIGN = { add: '+', del: '-', same: ' ' } as const;
const SIGN_TONE = { add: 'text-[color:var(--ab-diff-add)]', del: 'text-[color:var(--ab-diff-del)]', same: 'text-muted/60' } as const;
const LINE_TINT = { add: 'bg-[color-mix(in_srgb,var(--ab-diff-add)_10%,transparent)]', del: 'bg-[color-mix(in_srgb,var(--ab-diff-del)_10%,transparent)]', same: undefined } as const;

/** A file's changes: its name, "New file" when it is one, its line counts, then the changed lines with unchanged stretches folded. */
export const DiffBlock = memo(function DiffBlock({ path, oldText, newText, maxHeight }: { path: string; oldText: string | null; newText: string; maxHeight?: number }) {
  const t = useT();
  const { rows, counts } = useMemo(() => {
    const lines = diffLines(oldText, newText);
    return { rows: collapse(lines), counts: diffStats(lines) };
  }, [oldText, newText]);
  return (
    <div className="overflow-hidden rounded-card bg-code-bg">
      <div className="flex items-center gap-2 px-3 pt-2 pb-1 text-note">
        <span className="min-w-0 truncate font-mono text-fg-2" title={path}>{basename(path)}</span>
        {oldText === null ? <span className="text-muted">{t('chat.tool.newFile')}</span> : null}
        <LineCounts added={counts.added} removed={counts.removed} className="ms-auto" />
      </div>
      <pre className="selectable overflow-auto pb-2 font-mono text-note leading-[1.6]" style={{ maxHeight: maxHeight ?? 352 }}>
        {rows.map((row, i) => {
          if (row.kind === 'gap') return <span key={i} className="block px-3 text-[11px] text-muted select-none">⋯ {tn('chat.tool.unchanged', row.count)}</span>;
          const kind = row.kind === 'add' || row.kind === 'del' ? row.kind : 'same';
          return (
            <span key={i} className={cn('flex min-w-max px-3', LINE_TINT[kind])}>
              <span className={cn('w-4 shrink-0 select-none', SIGN_TONE[kind])}>{SIGN[kind]}</span>
              <span className="whitespace-pre text-fg-2">{row.text || ' '}</span>
            </span>
          );
        })}
      </pre>
    </div>
  );
});

/** The screen as it was after a computer action, small. */
function ScreenAfter({ frameId }: { frameId: string }) {
  const t = useT();
  const frame = useStore((s) => s.actionFrames.find((f) => f.id === frameId) ?? (s.frame?.id === frameId ? s.frame : undefined));
  return frame ? <img src={`data:${frame.mimeType};base64,${frame.data}`} alt={t('chat.tool.screenAfter')} className="block h-[110px] w-auto rounded-card border border-border-subtle" /> : null;
}

/** A picture a tool returned: from its own bytes, or from the file the computer keeps it in. */
function Picture({ image }: { image: Extract<ToolContent, { type: 'image' }> }) {
  useCloudFiles((s) => s.rev); // a cloud computer's file arrives later; draw again when it does
  const fromFile = useFileSrc({ url: image.data ? '' : image.url ?? '', mimeType: image.mimeType });
  const src = image.data ? `data:${image.mimeType};base64,${image.data}` : fromFile;
  return src ? <img src={src} alt="" className="max-h-60 rounded-card border border-border-subtle" /> : null;
}

/** A link to a file or page: a web address opens in the browser, one of AppuBot's files in its own viewer. */
function FileLink({ link }: { link: Extract<ToolContent, { type: 'resource_link' }> }) {
  const name = link.title ?? link.name;
  const open = () => {
    const target = linkTarget(link.uri);
    if (!target) return;
    if ('url' in target) void native().openExternal(target.url);
    else openFileById(target.fileId, name);
  };
  return (
    <button type="button" onClick={open} className="flex items-center gap-2 text-copy text-fg-2 hover:text-fg">
      <Icon icon={FileText} size={15} className="text-muted" />
      <span className="truncate underline-offset-2 hover:underline">{name}</span>
    </button>
  );
}

/** Text a tool returned: a file it read (or anything wrapped in one code fence) as plain lines, anything else as markdown. */
function ReturnedText({ text, read }: { text: string; read: boolean }) {
  const unfenced = text.replace(/^```[\w-]*\n([\s\S]*?)\n?```\s*$/, '$1');
  return read || unfenced !== text ? <ReadText text={unfenced} /> : <ChatMarkdown text={text} variant="muted" className="text-copy" />;
}

function Block({ content, call }: { content: ToolContent; call: ToolCallPart }) {
  if (content.type === 'diff') return <DiffBlock path={content.path} oldText={content.oldText} newText={content.newText} />;
  if (content.type === 'image') return <Picture image={content} />;
  if (content.type === 'resource_link') return <FileLink link={content} />;
  if (content.type === 'text') return <ReturnedText text={content.text} read={call.kind === 'read'} />;
  return null;
}

/** Whether a tool row has anything to open onto. */
export function canOpenDetails(call: ToolCallPart): boolean {
  if (call.content.length > 0 || call.computer?.frameId) return true;
  if (call.kind === 'execute' && rawCommand(call.rawInput)) return true;
  return call.status === 'failed' && call.rawOutput !== undefined;
}

export function ToolDetails({ part }: { part: ToolCallPart }) {
  // a command's printed text goes with the command; its other blocks (diffs, pictures) follow
  const command = part.kind === 'execute' ? rawCommand(part.rawInput) ?? part.title : undefined;
  const blocks = command ? part.content.filter((c) => c.type !== 'text' && c.type !== 'terminal') : part.content;
  const rawFailure = !command && blocks.length === 0 && part.status === 'failed' && part.rawOutput !== undefined;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {command ? <TerminalBlock command={command} output={toolOutput(part)} /> : null}
      {blocks.map((c, i) => <Block key={i} content={c} call={part} />)}
      {rawFailure ? <TerminalBlock output={typeof part.rawOutput === 'string' ? part.rawOutput : JSON.stringify(part.rawOutput, null, 2)} /> : null}
      {part.computer?.frameId ? <ScreenAfter frameId={part.computer.frameId} /> : null}
    </div>
  );
}
