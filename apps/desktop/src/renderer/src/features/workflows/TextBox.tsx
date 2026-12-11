// Free text on the board, with no card around it: sans or mono, 12 to 120px, bold, aligned, in ink or a tone; as wide
// as its longest line until a side is dragged. MarkText is the text area notes, shapes and free text share: a click
// picks the mark, a double-click (or typing once it's picked) edits it.
import type { CSSProperties, PointerEvent as ReactPointerEvent, MouseEvent as ReactMouseEvent } from 'react';
import { WORKFLOW_NOTE_MAX, type WorkflowText } from '@appubot/protocol';
import { cn } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { inkColor } from './tones';

export const MONO = 'var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)';

export function MarkText({ value, label, placeholder, readOnly, className, style, onText }: {
  value: string;
  label: string;
  placeholder?: string;
  readOnly: boolean;
  className?: string;
  style?: CSSProperties;
  onText: (text: string) => void;
}) {
  return (
    <textarea
      aria-label={label}
      value={value}
      placeholder={placeholder}
      readOnly={readOnly}
      maxLength={WORKFLOW_NOTE_MAX}
      spellCheck={false}
      rows={1}
      className={cn('wf-mark-text', className)}
      style={style}
      onChange={(e) => onText(e.target.value)}
    />
  );
}

export function TextBox({ text: x, selected, readOnly, onDown, onMenu, onText }: {
  text: WorkflowText;
  selected: boolean;
  readOnly: boolean;
  onDown: (e: ReactPointerEvent) => void;
  onMenu: (e: ReactMouseEvent) => void;
  onText: (text: string) => void;
}) {
  const t = useT();
  return (
    <div data-mark={x.id} className="wf-textmark" data-selected={selected} data-sized={x.w ? '' : undefined} style={{ left: x.x, top: x.y, width: x.w }} onPointerDown={onDown} onContextMenu={onMenu}>
      <MarkText
        value={x.text}
        label={t('workflows.tool.text')}
        placeholder={t('workflows.text.placeholder')}
        readOnly={readOnly || !!x.locked}
        className="wf-textmark-area"
        style={{
          fontFamily: x.font === 'mono' ? MONO : undefined,
          fontSize: x.size,
          letterSpacing: x.size >= 24 ? '-0.1px' : undefined,
          fontWeight: x.bold ? 700 : 400,
          textAlign: x.align,
          color: inkColor(x.tone),
        }}
        onText={onText}
      />
    </div>
  );
}
