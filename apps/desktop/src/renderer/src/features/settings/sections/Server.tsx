// Settings › Server: the computer on screen when it is a headless server (self-hosting): which version it runs, and
// its automatic updates (on or off, how often, check or update now). On the person's own computer there is no server
// to show, so it says how to get to one.
import { useCallback, useEffect, useState } from 'react';
import type { ServerStatus } from '@appubot/protocol';
import { Button, Select, Switch } from '../../../components/ui';
import { rpc } from '../../../lib/gateway';
import { timeAgo } from '@appubot/chat-core';
import { useStore } from '../../../lib/store';
import { useT } from '../../../lib/i18n';
import { useCloudLink } from '../../cloud/cloudClient';
import { InfoRow, SectionLoading, SettingRow, SettingsEmptyState, SettingsGroup } from './shared';

const EVERY = [15, 30, 60, 360, 1440];

export function ServerSection() {
  const t = useT();
  const conn = useStore((s) => s.conn);
  const system = useStore((s) => s.system);
  const computer = useCloudLink((s) => s.computer);
  const [status, setStatus] = useState<ServerStatus | 'old' | null>(null);
  const [busy, setBusy] = useState<'check' | 'apply' | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(() => rpc('server.status', {}).then(setStatus, () => setStatus('old')), []);
  useEffect(() => {
    setStatus(null);
    if (conn !== 'connected') return;
    void load();
    // what it is doing changes by itself (a check, a restart)
    const timer = setInterval(() => void load(), 15_000);
    return () => clearInterval(timer);
  }, [conn, computer, load]);

  const act = (kind: 'check' | 'apply') => {
    setBusy(kind);
    setError('');
    rpc('server.update', { apply: kind === 'apply' }).then(setStatus, (e: unknown) => setError(e instanceof Error ? e.message : String(e))).finally(() => setBusy(null));
  };
  const configure = (patch: { autoUpdate?: boolean; everyMin?: number }) => {
    setError('');
    rpc('server.configure', patch).then(setStatus, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };

  if (conn !== 'connected' || status === null) return <SectionLoading />;
  if (status === 'old') {
    return (
      <SettingsGroup title={t('server.old')} description={t('server.old.desc')}>
        <pre className="selectable overflow-x-auto px-[13px] py-2 font-mono text-note text-fg-2">git pull &amp;&amp; pnpm install &amp;&amp; pnpm -C packages/mcp-bridge build{'\n'}sudo systemctl restart appubot</pre>
      </SettingsGroup>
    );
  }
  if (!status.server) return <SettingsEmptyState>{t('server.none')}</SettingsEmptyState>;

  const result = status.lastResult;
  return (
    <div className="space-y-6">
      <SettingsGroup title={t('server.version')}>
        <InfoRow label={t('server.computer')}>{system?.hostName ?? ''}{system ? ` · ${system.platform} ${system.arch}` : ''}</InfoRow>
        <InfoRow label={t('server.version')}>{system?.version ?? ''}</InfoRow>
        {status.commit ? <InfoRow label={t('server.commit')} mono>{status.commit}{status.commitAt ? ` · ${timeAgo(status.commitAt)}` : ''}</InfoRow> : null}
        {status.branch ? <InfoRow label={t('server.branch')} mono>{status.branch}{status.upstream ? ` → ${status.upstream}` : ''}</InfoRow> : null}
      </SettingsGroup>

      <SettingsGroup title={t('server.updates')} description={status.blocked ? t(`server.blocked.${status.blocked}`) : undefined}>
        <SettingRow title={t('server.auto')} description={t('server.auto.desc')}>
          <Switch label={t('server.auto')} checked={status.autoUpdate} disabled={!!status.blocked} onChange={(v) => configure({ autoUpdate: v })} />
        </SettingRow>
        <SettingRow title={t('server.every')}>
          <Select fit aria-label={t('server.every')} value={status.everyMin} disabled={!status.autoUpdate} onChange={(e) => configure({ everyMin: Number(e.target.value) })}>
            {[...new Set([...EVERY, status.everyMin])].sort((a, b) => a - b).map((m) => (
              <option key={m} value={m}>{m < 60 ? t('server.minutes', { count: m }) : t('server.hours', { count: m / 60 })}</option>
            ))}
          </Select>
        </SettingRow>
        <SettingRow
          title={result ? t(`server.result.${result.kind}`) : t('server.result.never')}
          description={[status.lastCheckAt ? t('server.checked', { when: timeAgo(status.lastCheckAt) }) : '', status.behind ? t('server.behind', { count: status.behind }) : '', result?.detail ?? ''].filter(Boolean).join(' · ') || undefined}
        >
          <Button size="sm" variant="secondary" disabled={!!busy || status.blocked === 'not-git'} loading={busy === 'check'} onClick={() => act('check')}>{t('server.check')}</Button>
          {/* by hand, whatever the automatic updates do: it looks for new commits and pulls them in (once no bot is at work) */}
          <Button size="sm" variant={status.behind ? 'primary' : 'secondary'} disabled={!!busy || !!status.blocked && status.blocked !== 'env'} loading={busy === 'apply'} onClick={() => act('apply')}>{t('server.updateNow')}</Button>
        </SettingRow>
        {error ? <p role="alert" className="px-[13px] py-2 text-note text-danger">{error}</p> : null}
      </SettingsGroup>
    </div>
  );
}
