// Settings › API: the bots reached from outside the app (protocol `outside.ts`). A key per bot (made, shown once,
// revoked), the MCP mode's switch and the config an MCP client takes, and whether keys count over Tailscale too.
import { useEffect, useState } from 'react';
import type { ApiStatus, Bot } from '@appubot/protocol';
import { BotAvatar, Button, CopyBlock, CopyButton, Dialog, Switch, cn, useCopy } from '../../../components/ui';
import { ExternalLink, KeyRound } from '../../../components/ui/icons';
import { call, confirm } from '../../../lib/actions';
import { rpc } from '../../../lib/gateway';
import { native } from '../../../lib/native';
import { useStore } from '../../../lib/store';
import { useT } from '../../../lib/i18n';
import { LockedSwitch, useReachLocked } from '../../billing/Locked';
import { API_DOCS_URL, API_KEYS_TITLE, API_MCP_TITLE } from '../nav';
import { SETTINGS_ROW, SETTINGS_ROW_DESCRIPTION, SETTINGS_ROW_TITLE, InfoRow, SectionLoading, SettingRow, SettingsError, SettingsGroup } from './shared';

/** The MCP config's Copy, on its row. */
function CopyConfig({ text }: { text: string }) {
  const copying = useCopy(text);
  return <CopyButton size="sm" variant="outline" copying={copying} />;
}

/** One bot: its key's last characters and Revoke, or Create key. */
function BotKeyRow({ bot, hint, onCreate, onRevoke }: { bot: Bot; hint?: string; onCreate: () => void; onRevoke: () => void }) {
  const t = useT();
  return (
    <div className={cn(SETTINGS_ROW, 'flex items-center gap-3')}>
      <BotAvatar bot={bot} size={36} still />
      <div className="min-w-0 flex-1">
        <h3 className={cn(SETTINGS_ROW_TITLE, 'truncate')}>{bot.name}</h3>
        {hint ? <p className={cn('selectable mt-0.5 font-mono text-note', SETTINGS_ROW_DESCRIPTION)}>{hint}</p> : null}
      </div>
      {hint ? (
        <Button size="sm" variant="danger" onClick={onRevoke}>{t('prefs.devices.revoke')}</Button>
      ) : (
        <Button size="sm" variant="outline" icon={KeyRound} onClick={onCreate}>{t('prefs.api.create')}</Button>
      )}
    </div>
  );
}

export function ApiSection() {
  const t = useT();
  const bots = useStore((s) => s.bots);
  const [status, setStatus] = useState<ApiStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  /** a key just made: shown once, here */
  const [made, setMade] = useState<{ bot: Bot; key: string } | null>(null);
  const copyingKey = useCopy(made?.key ?? '');

  useEffect(() => {
    let live = true;
    rpc('api.status', {}).then((s) => { if (live) { setStatus(s); setFailed(false); } }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [attempt]);

  const create = async (bot: Bot) => {
    const grant = await call('api.createKey', { botId: bot.id }, { errorTitle: t('prefs.api.failed') });
    if (!grant) return;
    setStatus(grant.status);
    setMade({ bot, key: grant.key });
  };
  const revoke = (bot: Bot) => confirm({
    title: t('prefs.api.revokeTitle', { name: bot.name }),
    body: t('prefs.api.revokeBody'),
    confirmLabel: t('prefs.devices.revoke'),
    danger: true,
    onConfirm: async () => {
      const s = await call('api.revokeKey', { botId: bot.id }, { errorTitle: t('prefs.api.failed') });
      if (s) setStatus(s);
    },
  });
  const locked = useReachLocked();
  const set = async (p: { mcp?: boolean; tailscale?: boolean }) => {
    setBusy(true);
    const s = await call('api.set', p, { errorTitle: t('prefs.api.failed') });
    setBusy(false);
    if (s) setStatus(s);
  };

  if (!status && failed) return <SettingsError onRetry={() => { setFailed(false); setAttempt((n) => n + 1); }}>{t('prefs.api.loadFailed')}</SettingsError>;
  if (!status) return <SectionLoading />;
  const hints = new Map(status.keys.map((k) => [k.botId, k.hint]));
  return (
    <div className="space-y-6">
      <SettingsGroup
        title={API_KEYS_TITLE}
        action={<Button size="xs" variant="outline" icon={ExternalLink} onClick={() => void native().openExternal(API_DOCS_URL)}>{t('prefs.api.docs')}</Button>}
      >
        {bots.map((b) => <BotKeyRow key={b.id} bot={b} hint={hints.get(b.id)} onCreate={() => void create(b)} onRevoke={() => revoke(b)} />)}
        <InfoRow label={t('prefs.api.address')} mono>{status.url}</InfoRow>
        <SettingRow title={t('prefs.api.tailscale')} description={t(locked ? 'shared.server.paidPlan' : 'prefs.api.tailscale.desc')}>
          {locked ? <LockedSwitch label={t('prefs.api.tailscale')} /> : <Switch checked={status.tailscale} disabled={busy} onChange={(v) => void set({ tailscale: v })} label={t('prefs.api.tailscale')} />}
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup title={API_MCP_TITLE}>
        <SettingRow title={t('prefs.api.mcpServer')} description={t('prefs.api.mcpServer.desc')}>
          <Switch checked={status.mcp} disabled={busy} onChange={(v) => void set({ mcp: v })} label={t('prefs.api.mcpServer')} />
        </SettingRow>
        {status.mcp && status.mcpConfig ? (
          <SettingRow title={t('prefs.api.config')}>
            <CopyConfig text={status.mcpConfig} />
          </SettingRow>
        ) : null}
      </SettingsGroup>
      <Dialog
        open={!!made}
        onClose={() => setMade(null)}
        size="md"
        title={made ? <span className="flex items-center gap-3"><BotAvatar bot={made.bot} size={32} still />{t('prefs.api.keyTitle', { name: made.bot.name })}</span> : undefined}
        description={t('prefs.api.shownOnce')}
        footer={<><Button variant="ghost" onClick={() => setMade(null)}>{t('prefs.common.done')}</Button><CopyButton variant="primary" copying={copyingKey} data-autofocus /></>}
      >
        {made ? <CopyBlock text={made.key} onCopy={copyingKey.copy} /> : null}
      </Dialog>
    </div>
  );
}
