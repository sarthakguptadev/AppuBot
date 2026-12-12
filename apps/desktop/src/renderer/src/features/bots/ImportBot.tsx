/**
 * New bot's File or link tab: a `.appubot` file, chosen or dropped, or a link to a bot in the directory (its page,
 * its file or `appubot://directory/add`). Either opens the bot's preview; nothing is added before Add.
 */
import { useRef, useState, type DragEvent, type FormEvent } from 'react';
import { BOT_FILE_EXTENSION, parseBotFile, type BotFile } from '@appubot/protocol';
import { botFileLinkSlug, botFileProblem } from '@appubot/chat-core';
import { Upload } from '../../components/ui/icons';
import { Button, Icon, Input, cn } from '../../components/ui';
import { useT } from '../../lib/i18n';

export function ImportBot({ onFile, onSlug, link, onLink }: {
  onFile: (file: BotFile) => void; onSlug: (slug: string) => void;
  /** the link typed, kept by the dialog so it is still there after going back from its preview */
  link: string; onLink: (link: string) => void;
}) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [problem, setProblem] = useState('');
  const [linkProblem, setLinkProblem] = useState('');

  const read = async (f: File | undefined) => {
    if (!f) return;
    setProblem('');
    try { onFile(parseBotFile(await f.text())); } catch (e) { setProblem(botFileProblem(e)); }
  };
  const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); void read(e.dataTransfer.files?.[0]); };
  const open = (e?: FormEvent) => {
    e?.preventDefault();
    const slug = botFileLinkSlug(link);
    if (!slug) { setLinkProblem(t('bots.import.badLink')); return; }
    setLinkProblem('');
    onSlug(slug);
  };

  return (
    <div className="flex h-full flex-col gap-3">
      <div
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
        className={cn(
          'squircle flex min-h-0 flex-1 flex-col items-center justify-center gap-3 rounded-card border border-dashed px-6 transition-colors duration-150',
          over ? 'border-[color-mix(in_srgb,var(--ab-fg)_35%,transparent)] bg-fg/[.05]' : 'border-[var(--ab-hairline)] bg-fg/[.02]',
        )}
      >
        <span className="ab-pill squircle flex size-11 items-center justify-center rounded-[14px] bg-surface-2 text-muted"><Icon icon={Upload} /></span>
        <Button variant="secondary" onClick={() => input.current?.click()}>{t('bots.import.choose')}</Button>
        {problem ? <p role="alert" className="text-ui text-danger">{problem}</p> : null}
        <input ref={input} type="file" accept={'.' + BOT_FILE_EXTENSION + ',application/json'} hidden onChange={(e) => { void read(e.target.files?.[0]); e.target.value = ''; }} />
      </div>
      <form onSubmit={open} className="flex shrink-0 flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <Input
            value={link}
            onChange={(e) => { onLink(e.target.value); setLinkProblem(''); }}
            placeholder={t('bots.import.link')}
            aria-label={t('bots.import.link')}
            spellCheck={false}
            className="min-w-0 flex-1"
          />
          <Button type="submit" variant="secondary" disabled={!link.trim()}>{t('prefs.search.open')}</Button>
        </div>
        {linkProblem ? <p role="alert" className="px-3 text-ui text-danger">{linkProblem}</p> : null}
      </form>
    </div>
  );
}
