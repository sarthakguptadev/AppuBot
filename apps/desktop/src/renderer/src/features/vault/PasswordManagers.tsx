/**
 * Password managers in Settings › Vault: 1Password (a service account token) and Bitwarden (the session key its CLI
 * prints), connected on this computer (core `PasswordManagersService`). Each bot picks the vaults it may use in its
 * Details (`BotPanel`'s Vaults row); their logins are typed for it the way the Vault's own are.
 */
import { useCallback, useEffect, useState } from 'react';
import { PASSWORD_MANAGER_NAMES, type PasswordManagerId, type PasswordManagerState } from '@appubot/protocol';
import { Button, Dialog, Field, Input, Skeleton, cn } from '../../components/ui';
import { call, confirm } from '../../lib/actions';
import { activeComputer } from '../../lib/gateway';
import { useT } from '../../lib/i18n';
import { SETTINGS_ROW, SETTINGS_ROW_DESCRIPTION, SETTINGS_ROW_TITLE, SettingsGroup } from '../settings/sections/shared';
import { PasswordManagerMark } from '../settings/brandLogos';
/** what each one's token field shows while empty: what it starts with, or the command that prints it */
const PLACEHOLDER: Record<PasswordManagerId, string> = { onepassword: 'ops_…', bitwarden: 'bw unlock --raw' };

/** each computer's last answer: a screen that opens again starts from it, so a row it adds (a bot's Vaults) is there at once */
const lastManagers = new Map<string, PasswordManagerState[]>();

/** The password managers as this computer has them (`null` until read), and a way to read them again. */
export function usePasswordManagers(): [PasswordManagerState[] | null, () => Promise<void>] {
  const [managers, setManagers] = useState<PasswordManagerState[] | null>(() => lastManagers.get(activeComputer()) ?? null);
  const load = useCallback(async () => {
    const from = activeComputer();
    const r = await call('vault.managers', {});
    if (!r) return;
    lastManagers.set(from, r.managers);
    setManagers(r.managers);
  }, []);
  useEffect(() => { void load(); }, [load]);
  return [managers, load];
}

/** A manager's row, laid out as the other services' (Tailscale, Telegram): its mark, its name, what it holds, its action. */
function ManagerRow({ m, onConnect, onDisconnect }: { m: PasswordManagerState; onConnect: () => void; onDisconnect: () => void }) {
  const t = useT();
  const line = !m.connected ? '' : m.error ?? [m.account, m.vaults.map((v) => v.name).join(', ')].filter(Boolean).join(' · ');
  return (
    <div className={cn(SETTINGS_ROW, 'flex items-center gap-3')}>
      <PasswordManagerMark id={m.id} />
      <div className="min-w-0 flex-1">
        <h3 className={SETTINGS_ROW_TITLE}>{PASSWORD_MANAGER_NAMES[m.id]}</h3>
        {line ? <p className={cn('mt-0.5 truncate', SETTINGS_ROW_DESCRIPTION, m.error && 'text-danger')}>{line}</p> : null}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {m.connected ? <Button size="sm" variant="ghost" onClick={onDisconnect}>{t('prefs.vault.managers.disconnect')}</Button> : null}
        {/* a locked or revoked one takes a new key in place */}
        {!m.connected || m.error ? <Button size="sm" variant="secondary" onClick={onConnect}>{t('prefs.vault.managers.connect')}</Button> : null}
      </div>
    </div>
  );
}

/** Settings › Vault's Password managers group. */
export function PasswordManagersGroup() {
  const t = useT();
  const [managers, load] = usePasswordManagers();
  const [connecting, setConnecting] = useState<PasswordManagerId | null>(null);
  const disconnect = (id: PasswordManagerId) => {
    const name = PASSWORD_MANAGER_NAMES[id];
    confirm({
      title: t('prefs.vault.managers.disconnectTitle', { name }),
      body: t('prefs.vault.managers.disconnectBody'),
      confirmLabel: t('prefs.vault.managers.disconnect'),
      danger: true,
      onConfirm: async () => {
        if (await call('vault.managers.disconnect', { id }, { errorTitle: t('prefs.vault.managers.disconnectFailed', { name }), success: t('prefs.vault.managers.disconnected', { name }) })) await load();
      },
    });
  };
  // the first read asks each connected one for its vaults: grey rows in their place meanwhile
  if (!managers) return <SettingsGroup title={t('prefs.vault.managers')}><Skeleton rows={[36, 36]} className="px-[var(--st-inset)] py-2" /></SettingsGroup>;
  // a computer that has none to offer (the account's cloud brain): no group
  if (!managers.length) return null;
  return (
    <SettingsGroup title={t('prefs.vault.managers')}>
      {managers.map((m) => <ManagerRow key={m.id} m={m} onConnect={() => setConnecting(m.id)} onDisconnect={() => disconnect(m.id)} />)}
      {connecting ? <ConnectDialog id={connecting} onClose={() => setConnecting(null)} onDone={() => { setConnecting(null); void load(); }} /> : null}
    </SettingsGroup>
  );
}

function ConnectDialog({ id, onClose, onDone }: { id: PasswordManagerId; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const name = PASSWORD_MANAGER_NAMES[id];
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const connect = async () => {
    if (!token.trim() || busy) return;
    setBusy(true);
    const r = await call('vault.managers.connect', { id, token: token.trim() }, { errorTitle: t('prefs.vault.managers.connectFailed', { name }), success: t('prefs.vault.managers.connected', { name }) });
    setBusy(false);
    if (r) onDone();
  };
  return (
    <Dialog
      open
      onClose={onClose}
      size="sm"
      title={(
        <span className="flex items-center gap-3">
          <PasswordManagerMark id={id} size={36} />
          {t('prefs.vault.managers.connectTitle', { name })}
        </span>
      )}
      footer={(
        <>
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" loading={busy} disabled={!token.trim()} onClick={() => void connect()}>{t('prefs.vault.managers.connect')}</Button>
        </>
      )}
    >
      <form onSubmit={(e) => { e.preventDefault(); void connect(); }}>
        <Field label={id === 'onepassword' ? t('prefs.vault.managers.token') : t('prefs.vault.managers.session')}>
          <Input
            type="password" autoComplete="off" spellCheck={false} autoFocus
            value={token} onChange={(e) => setToken(e.target.value)} placeholder={PLACEHOLDER[id]} className="font-mono text-copy"
          />
        </Field>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
