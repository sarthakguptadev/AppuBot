// The Library with no files yet: what it keeps (pictures, clips, files), drawn, and a button that picks files on this
// device and opens the chat of the bot last open with them in its message box, left for the person to send. Sent, they
// are here.
import { ArtCard, EmptyPage } from '../../components/layout/EmptyPage';
import { Button } from '../../components/ui';
import { Plus } from '../../components/ui/icons';
import { openBot } from '../../lib/actions';
import { useT } from '../../lib/i18n';
import { getState, ui, useStore } from '../../lib/store';
import { leaveFiles } from '../chat/DropZone';
import { pickBrowserFiles } from '../chat/attachments';

function shareWith(botId: string, files: File[]): void {
  openBot(botId);
  const thread = getState().selectedThreadId;
  leaveFiles(thread ? `thread:${thread}` : `bot:${botId}`, files);
}

export function LibraryStart() {
  const t = useT();
  const botId = useStore((s) => (s.bots.find((b) => b.id === s.selectedBotId) ?? s.bots[0])?.id);
  return (
    <EmptyPage art={<Drawing />} title={t('library.start.title')} line={t('library.start.line')}>
      <Button variant="primary" size="xl" icon={botId ? undefined : Plus} onClick={() => (botId ? pickBrowserFiles((files) => shareWith(botId, files)) : ui.openModal({ kind: 'new-bot' }))} className="max-w-full">
        <span className="truncate leading-normal">{t(botId ? 'library.start.share' : 'sidebar.newBot')}</span>
      </Button>
    </EmptyPage>
  );
}

const HILLS = 'M0,92 C22,70 40,58 58,58 C82,58 96,84 114,84 C132,84 146,36 170,36 C188,36 202,50 224,66';

/** a clip, a picture and a file */
function Drawing() {
  return (
    <>
      <ArtCard at="left">
        <i data-title />
        <svg viewBox="0 0 78 78" className="lib-art-clip">
          <circle cx="39" cy="39" r="35" />
          <path d="M33 27 L51 39 L33 51 Z" />
        </svg>
      </ArtCard>
      <ArtCard at="right"><i data-title /><i /><i /><i /><i /></ArtCard>
      <ArtCard at="middle">
        <svg viewBox="0 0 224 128" className="lib-art-picture">
          <defs>
            <linearGradient id="lib-art-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--empty-ink)" stopOpacity="0.4" /><stop offset="1" stopColor="var(--empty-ink)" stopOpacity="0.08" /></linearGradient>
          </defs>
          <rect className="lib-art-sky" width="224" height="128" rx="12" />
          <circle className="lib-art-sun" cx="52" cy="34" r="13" />
          <g className="lib-art-hills">
            <path d={`${HILLS} V116 A12,12 0 0 1 212,128 H12 A12,12 0 0 1 0,116 Z`} fill="url(#lib-art-fill)" />
            <path d={HILLS} className="lib-art-ridge" />
          </g>
        </svg>
        <i data-title />
      </ArtCard>
    </>
  );
}
