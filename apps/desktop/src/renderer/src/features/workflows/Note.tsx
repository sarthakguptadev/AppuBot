// A paper note on the board: paper tinted with the note's tone, a text area in the paper's text colour (or a tone mixed
// into it) at one of four sizes, sans or mono, bold, aligned; and the name of who wrote it at its foot unless hidden.
import type { PointerEvent as ReactPointerEvent, MouseEvent as ReactMouseEvent } from 'react';
import type { WorkflowNote } from '@appubot/protocol';
import { useT } from '../../lib/i18n';
import { NOTE_PX } from './annotations';
import { noteTextColor } from './tones';
import { MarkText, MONO } from './TextBox';

export function Note({ note: n, selected, readOnly, onDown, onMenu, onText }: {
  note: WorkflowNote;
  selected: boolean;
  readOnly: boolean;
  onDown: (e: ReactPointerEvent) => void;
  onMenu: (e: ReactMouseEvent) => void;
  onText: (text: string) => void;
}) {
  const t = useT();
  const author = n.author && n.showAuthor !== false ? n.author : null;
  const px = NOTE_PX[n.size];
  return (
    <div data-mark={n.id} className="wf-note" data-selected={selected} style={{ left: n.x, top: n.y, width: n.w, height: n.h, ['--wf-note' as string]: `var(--wf-tone-${n.tone})` }} onPointerDown={onDown} onContextMenu={onMenu}>
      <MarkText
        value={n.text}
        label={t('workflows.tool.note')}
        placeholder={t('workflows.note.placeholder')}
        readOnly={readOnly || !!n.locked}
        className="wf-note-text"
        style={{
          color: noteTextColor(n.ink),
          fontSize: px,
          lineHeight: px >= 32 ? 1.2 : 1.35,
          letterSpacing: px >= 24 ? '-0.1px' : undefined,
          fontFamily: n.font === 'mono' ? MONO : undefined,
          fontWeight: n.bold ? 700 : 500,
          textAlign: n.align,
        }}
        onText={onText}
      />
      {author ? <div className="wf-note-author">{author}</div> : null}
    </div>
  );
}
