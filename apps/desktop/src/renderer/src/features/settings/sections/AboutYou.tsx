// Settings › Global › About you: ABOUT-YOU.md beside the bot folders, what every bot knows about the user (`user.about.get`/
// `set`). Each new thread carries it first; bots add what they learn, quietly.
// Drawn like Global › Instructions: the Markdown card, the count and the buttons in its footer.
import { useEffect, useState } from 'react';
import { ABOUT_MAX } from '@appubot/chat-core';
import { Button, MarkdownEditor } from '../../../components/ui';
import { call } from '../../../lib/actions';
import { useT } from '../../../lib/i18n';
import { SectionLoading, SettingsGroup } from './shared';

/** The editor alone, its section label above it (Settings › Global). */
export function AboutYouEditor({ title }: { title: string }) {
  const t = useT();
  const [saved, setSaved] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  useEffect(() => {
    void call('user.about.get', {}).then((r) => { if (r) { setSaved(r.about); setDraft(r.about); } });
  }, []);
  if (saved === null) return <SectionLoading />;
  const dirty = draft !== saved;

  const save = async () => {
    setBusy(true);
    const ok = await call('user.about.set', { about: draft }, { errorTitle: t('instructions.saveFailed') });
    setBusy(false);
    if (!ok) return;
    setSaved(draft);
    setJustSaved(true);
    setTimeout(() => setJustSaved(false), 2000);
  };

  return (
    <SettingsGroup title={title} bare>
      <MarkdownEditor
        value={draft}
        onChange={setDraft}
        label="ABOUT-YOU.md"
        ariaLabel={t('settings.page.about-you')}
        placeholder={t('aboutYou.placeholder')}
        lineNumbers={false}
        spellCheck
        onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && dirty && !busy) { e.preventDefault(); void save(); } }}
        className="max-h-[32rem] min-h-[12rem]"
        footer={(
          <div className="flex shrink-0 items-center gap-2 border-t border-(--cb-border) px-3.5 py-2">
            <span className={draft.length > ABOUT_MAX ? 'text-note tabular-nums text-warning' : 'text-note tabular-nums text-muted'}>{t('instructions.count', { count: draft.length })}</span>
            {justSaved && !dirty ? <span role="status" className="text-note text-muted">· {t('instructions.saved')}</span> : null}
            <span className="flex-1" />
            {dirty ? <Button size="sm" variant="ghost" disabled={busy} onClick={() => setDraft(saved)}>{t('instructions.revert')}</Button> : null}
            <Button size="sm" variant="secondary" disabled={!dirty} loading={busy} onClick={() => void save()}>{t('instructions.save')}</Button>
          </div>
        )}
      />
    </SettingsGroup>
  );
}
