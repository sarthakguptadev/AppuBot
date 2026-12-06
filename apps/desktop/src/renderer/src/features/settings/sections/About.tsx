import { useEffect, useState } from 'react';
import { timeAgo } from '@appubot/chat-core';
import { t, useT } from '../../../lib/i18n';
import { SITE_URL, type AppUpdateStatus } from '@appubot/protocol';
import { ExternalLink, MessageCircle, RefreshCw } from '../../../components/ui/icons';
import { Button, Logo, cn } from '../../../components/ui';
import { macCall, refreshMacSystem, useAppUpdate, useMacSystem } from '../../../lib/thisMac';
import { FOUNDER_X_HANDLE, FOUNDER_X_URL, TELEGRAM_GROUP_HANDLE, TELEGRAM_GROUP_URL, X_HANDLE, X_URL } from '../../../lib/links';
import { openSupport } from '../../support/support';
import { restartToUpdate } from '../../update/restartToUpdate';
import { native } from '../../../lib/native';
import { CREDITS_TITLE, LINKS_TITLE, settingAnchorId } from '../nav';
import { CreditsDialog } from '../CreditsDialog';
import { SETTINGS_ROW, SettingRow, SettingsCard, SettingsGroup } from './shared';

/** Where AppuBot lives outside the app (the same as the website's); a row may carry more than one link. */
const links = (): { title: string; description: string; links: { label: string; url: string }[] }[] => [
  { title: t('prefs.about.website'), description: t('prefs.about.website.desc'), links: [{ label: 'appu.bot', url: SITE_URL }] },
  { title: t('prefs.about.x'), description: t('prefs.about.x.desc'), links: [{ label: X_HANDLE, url: X_URL }, { label: FOUNDER_X_HANDLE, url: FOUNDER_X_URL }] },
  ...(TELEGRAM_GROUP_URL ? [{ title: t('prefs.about.telegram'), description: t('prefs.about.telegram.desc'), links: [{ label: TELEGRAM_GROUP_HANDLE, url: TELEGRAM_GROUP_URL }] }] : []),
  { title: t('prefs.about.email'), description: t('prefs.about.email.desc'), links: [{ label: 'sarthak@appubot.com', url: 'mailto:sarthak@appubot.com' }] },
];

/** the line under the version: where AppuBot's own update stands */
function updateLine(u: AppUpdateStatus | undefined): string {
  switch (u?.state) {
    case undefined: case 'idle': return '';
    case 'unsupported': return t('prefs.about.update.unsupported');
    case 'checking': return t('prefs.about.update.checking');
    case 'up-to-date': return u.checkedAt && timeAgo(u.checkedAt) !== t('shared.time.now') ? t('prefs.about.update.upToDateChecked', { ago: timeAgo(u.checkedAt) }) : t('prefs.about.update.upToDate');
    case 'downloading': return t('prefs.about.update.downloading', { version: u.version ?? '', percent: u.percent ?? 0 });
    case 'ready': return t('prefs.about.update.ready', { version: u.version ?? '' });
    case 'error': return t('prefs.about.update.error', { error: u.error ?? t('prefs.about.update.unknownError') });
  }
}

function UpdateButton({ update }: { update: AppUpdateStatus | undefined }) {
  const t = useT();
  const [checking, setChecking] = useState(false);
  if (!update || update.state === 'unsupported') return null;
  if (update.state === 'ready') {
    return <Button size="sm" variant="primary" icon={RefreshCw} onClick={() => void restartToUpdate(update.version)}>{t('prefs.about.restartToUpdate')}</Button>;
  }
  const busy = checking || update.state === 'checking' || update.state === 'downloading';
  return (
    <Button
      size="sm" variant="outline" icon={RefreshCw} loading={busy} disabled={busy}
      onClick={async () => {
        setChecking(true);
        await macCall('system.checkForUpdate', {}, { errorTitle: t('prefs.about.checkFailed') });
        await refreshMacSystem();
        setChecking(false);
      }}
    >
      {t('prefs.about.check')}
    </Button>
  );
}

export function AboutSection() {
  const t = useT();
  // the app's own version and update are this Mac's, also with an AppuBot computer on screen (lib/thisMac.ts): the
  // app has to update there too, and it used to show no status and no button
  const update = useAppUpdate();
  const [credits, setCredits] = useState(false);

  useEffect(() => { void refreshMacSystem(); }, []);

  const version = useMacSystem((s) => s.version, native().version);
  const line = updateLine(update);

  return (
    <div className="space-y-6">
      {/* the app: its icon, its name over its version, and where its update stands in one quiet line; the button sits
          level with the middle of the card */}
      <SettingsCard divided={false} className={cn(SETTINGS_ROW, 'flex items-center gap-4')}>
        <Logo size={48} className="shrink-0" />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="text-[15px] leading-5 font-medium text-fg">AppuBot</div>
          <div className="selectable text-[13px] leading-[18px] text-fg-2 tabular-nums">{t('prefs.about.versionLine', { version })}</div>
          {line ? (
            <div className={cn('selectable text-[13px] leading-[18px] text-muted', update?.state === 'error' && 'text-danger', update?.state === 'ready' && 'text-fg-2')}>{line}</div>
          ) : null}
        </div>
        <div className="shrink-0"><UpdateButton update={update} /></div>
      </SettingsCard>

      <SettingsGroup title={LINKS_TITLE}>
        <SettingRow title={t('prefs.about.chat')} description={t('prefs.about.chat.desc')}>
          <Button size="sm" variant="outline" icon={MessageCircle} onClick={() => openSupport()}>{t('prefs.about.openChat')}</Button>
        </SettingRow>
        {links().map((l) => (
          <SettingRow key={l.links[0]!.url} title={l.title} description={l.description}>
            <div className="flex flex-wrap justify-end gap-2">
              {l.links.map((k) => (
                <Button key={k.url} size="sm" variant="outline" iconRight={ExternalLink} onClick={() => void native().openExternal(k.url)}>{k.label}</Button>
              ))}
            </div>
          </SettingRow>
        ))}
      </SettingsGroup>

      {/* Whose work AppuBot is made with, out of the way: one quiet button at the foot of the page that opens the list
          (Rare UI's licence asks for a credit people can find, with its link: it is in there, and Settings' search finds
          "Credits"; apps/desktop/scripts/licenses/RareUI.txt) */}
      <div id={settingAnchorId(CREDITS_TITLE)} className="mt-8 flex scroll-mt-24 justify-center">
        <button
          type="button" onClick={() => setCredits(true)}
          className="ab-press ab-pill rounded-control px-2.5 py-1 text-note text-muted/80 hover:text-fg focus-visible:text-fg"
        >
          {t('prefs.about.viewCredits')}
        </button>
      </div>
      <CreditsDialog open={credits} onClose={() => setCredits(false)} />

    </div>
  );
}
