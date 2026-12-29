// Settings › Data, where there are no backups: everything the person has there, as one file (dataDownload.ts).
import { Button } from '../../../components/ui';
import { Download, RotateCw } from '../../../components/ui/icons';
import { useT } from '../../../lib/i18n';
import { useCloudLink } from '../../cloud/cloudClient';
import { progressLabel } from '../../cloud/remoteFileCore';
import { downloadData, useDataDownloads } from '../dataDownload';
import { DATA_DOWNLOAD_TITLE } from '../nav';
import { SettingRow, SettingsGroup } from './shared';

export function DataDownloadSection() {
  const t = useT();
  const team = useCloudLink((s) => s.team);
  const d = useDataDownloads((s) => s[team ?? '']);
  const failed = d?.phase === 'failed';
  const line = !d ? t('prefs.data.download.desc') : d.phase === 'making' ? t('prefs.data.download.making') : d.phase === 'downloading' ? progressLabel(d) : t('prefs.data.download.failed');
  return (
    <SettingsGroup>
      <SettingRow title={DATA_DOWNLOAD_TITLE} description={<span role={failed ? 'alert' : 'status'}>{line}</span>}>
        <Button size="sm" variant="secondary" icon={failed ? RotateCw : Download} loading={!!d && !failed} onClick={() => void downloadData(team)}>
          {t(failed ? 'cloud.tryAgain' : 'prefs.backup.download')}
        </Button>
      </SettingRow>
    </SettingsGroup>
  );
}
