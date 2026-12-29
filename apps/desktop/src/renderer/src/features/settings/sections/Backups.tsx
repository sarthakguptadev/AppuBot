// Settings › Backups: everything on the computer on screen, sealed with a password (core
// `BackupService`): when the last one ran and Back up now, the password, the schedule, how many to keep, the folder
// (this Mac only), the saved backups, and restoring one (from the list or a file).
import { useRef, useState, type ReactNode } from 'react';
import { BACKUP_EXT, BACKUP_KEEP_CHOICES, BACKUP_PASSWORD_MIN, type BackupEvery, type BackupFile, type BackupStatus } from '@appubot/protocol';
import { bytes, clockHours, intlLocale, timeAgo } from '@appubot/chat-core';
import { Button, Dialog, Field, Icon, Input, Menu, Select, cn } from '../../../components/ui';
import { Download, FolderOpen, HardDrive, KeyRound, LockKeyhole, MoreHorizontal, RotateCcw, Trash2, Upload, type IconComponent } from '../../../components/ui/icons';
import { call, confirm, toastCallError } from '../../../lib/actions';
import { errorMessage, rpc, upload } from '../../../lib/gateway';
import { remember, useRemembered } from '../../../lib/remembered';
import { useT } from '../../../lib/i18n';
import { native } from '../../../lib/native';
import { useThisComputer } from '../../cloud/thisComputer';
import { downloadRemoteFile } from '../../cloud/remoteFiles';
import { BACKUPS_SAVED_TITLE, BACKUPS_TITLE } from '../nav';
import { SETTINGS_ROW, SETTINGS_ROW_TITLE, SectionLoading, SettingRow, SettingsEmptyState, SettingsGroup, showInFolderLabel } from './shared';

const EVERY: BackupEvery[] = ['off', 'day', 'week'];
const when = (at: number): string => new Date(at).toLocaleString(intlLocale(), { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', ...clockHours() });
const inFolder = (folder: string, name: string): string => `${folder}${folder.includes('\\') && !folder.includes('/') ? '\\' : '/'}${name}`;

/** a folder by its last two names ("AppuBot/backups"); the whole path shows on hover */
const shortPath = (p: string): string => p.split(/[\\/]/).filter(Boolean).slice(-2).join('/');

/** what Restore works on: a backup in the folder, a file on this Mac, or one picked to send to the computer on screen */
type Source = { label: string; size?: number } & ({ id: string } | { path: string } | { file: File });

/** a backup's tile: the lock on the card's grey, the size of Devices' tiles */
function BackupTile() {
  return (
    <span className="ab-pill squircle flex size-9 shrink-0 items-center justify-center rounded-control bg-surface-2 text-fg-2">
      <Icon icon={LockKeyhole} size={17} />
    </span>
  );
}

/** a dialog's title with its tile, as Vault's dialogs head theirs */
function DialogTitle({ icon, children }: { icon: IconComponent; children: ReactNode }) {
  return (
    <span className="flex items-center gap-3">
      <span className="ab-pill flex size-9 shrink-0 items-center justify-center rounded-control-lg bg-accent-soft text-accent-strong"><Icon icon={icon} size={18} /></span>
      {children}
    </span>
  );
}

/** One backup as a row: its tile, when it was made, how big it is, and (in the list) its menu. */
function BackupRow({ title, size, children }: { title: string; size?: number; children?: ReactNode }) {
  return (
    <div className={cn(SETTINGS_ROW, 'flex items-center gap-3.5')}>
      <BackupTile />
      <h3 className={cn(SETTINGS_ROW_TITLE, 'min-w-0 flex-1 truncate')}>{title}</h3>
      {size !== undefined ? <span className="shrink-0 text-copy font-medium text-fg tabular-nums">{bytes(size)}</span> : null}
      {children}
    </div>
  );
}

/** When the last backup ran, as a row's value: how long ago (the date on hover), or that one is running or failed. */
function LastValue({ st }: { st: BackupStatus }) {
  const t = useT();
  if (st.running) return <>{t('prefs.backup.running')}</>;
  if (st.lastError) return <span className="text-danger" title={st.lastError}>{t('prefs.backup.failed')}</span>;
  if (!st.lastAt) return <>{t('prefs.backup.never')}</>;
  const ago = timeAgo(st.lastAt);
  const figure = ago === t('shared.time.now')
    ? t('prefs.backup.justNow')
    : ago === new Date(st.lastAt).toLocaleDateString(intlLocale(), { month: 'short', day: 'numeric' }) ? ago : t('prefs.backup.ago', { ago });
  return <span title={when(st.lastAt)}>{figure}</span>;
}

/** A row's grey value before its controls. */
function Value({ children }: { children: ReactNode }) {
  return <span className="min-w-0 truncate text-copy text-muted tabular-nums">{children}</span>;
}

export function BackupsSection() {
  const t = useT();
  const { remote, name } = useThisComputer();
  const { data: st } = useRemembered<BackupStatus>('backup', () => call('backup.status'));
  /** the password dialog, and what to do once a password is set (a backup or a schedule asked for one first) */
  const [password, setPassword] = useState<{ then?: () => void } | null>(null);
  const [restoring, setRestoring] = useState<Source | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  if (!st) return <SectionLoading />;

  const configure = async (p: { every?: BackupEvery; keep?: number; folder?: string }) => {
    const r = await call('backup.configure', p);
    if (r) remember('backup', r);
  };
  const runNow = async () => {
    remember('backup', { ...st, hasPassword: true, running: true });
    const r = await call('backup.run', {}, { errorTitle: t('prefs.backup.failed'), timeoutMs: 6 * 3600_000 });
    if (r) remember('backup', r); else void call('backup.status').then((s) => s && remember('backup', s));
  };
  const chooseFolder = async () => {
    const [dir] = await native().pickFiles({ directories: true });
    if (dir) await configure({ folder: dir });
  };
  const fromFile = async () => {
    if (remote) { picker.current?.click(); return; }
    const [path] = await native().pickFiles({ filters: [{ name: 'AppuBot', extensions: [BACKUP_EXT.slice(1)] }] });
    if (path) setRestoring({ path, label: path.split(/[\\/]/).pop() ?? path });
  };
  const remove = (b: BackupFile) => confirm({
    title: t('prefs.backup.deleteTitle'),
    body: when(b.createdAt),
    confirmLabel: t('common.delete'),
    danger: true,
    onConfirm: async () => {
      const r = await call('backup.delete', { id: b.id });
      if (r) remember('backup', r);
    },
  });
  const download = async (b: BackupFile) => {
    const f = await call('backup.download', { id: b.id }, { timeoutMs: 600_000 });
    if (f) await downloadRemoteFile(f);
  };

  const needPassword = (then: () => void) => { if (st.hasPassword) then(); else setPassword({ then }); };

  return (
    <div>
      <SettingsGroup title={BACKUPS_TITLE}>
        <SettingRow title={t('prefs.backup.last')} controlClassName="min-w-0">
          <Value><LastValue st={st} /></Value>
          <Button size="sm" variant="secondary" icon={HardDrive} loading={st.running} onClick={() => needPassword(() => void runNow())}>{t('prefs.backup.now')}</Button>
        </SettingRow>
        <SettingRow title={t('prefs.backup.password')}>
          <Button size="sm" variant="secondary" icon={KeyRound} onClick={() => setPassword({})}>{st.hasPassword ? t('prefs.backup.change') : t('prefs.backup.set')}</Button>
        </SettingRow>
        <SettingRow title={t('prefs.backup.every')}>
          <Select aria-label={t('prefs.backup.every')} fit value={st.every} onChange={(e) => { const every = e.target.value as BackupEvery; if (every === 'off') void configure({ every }); else needPassword(() => void configure({ every })); }}>
            {EVERY.map((e) => <option key={e} value={e}>{t('prefs.backup.every.' + e)}</option>)}
          </Select>
        </SettingRow>
        <SettingRow title={t('prefs.backup.keep')}>
          <Select aria-label={t('prefs.backup.keep')} fit value={st.keep} onChange={(e) => void configure({ keep: Number(e.target.value) })}>
            {[...new Set([...BACKUP_KEEP_CHOICES, st.keep])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{t('prefs.backup.keepN', { n })}</option>)}
          </Select>
        </SettingRow>
        {remote ? null : (
          <SettingRow title={t('prefs.backup.folder')} controlClassName="min-w-0">
            <Value><span title={st.folder}>{shortPath(st.folder)}</span></Value>
            <Button size="icon-sm" variant="secondary" icon={FolderOpen} aria-label={showInFolderLabel()} title={showInFolderLabel()} onClick={() => void native().showInFolder(st.folder)} />
            <Button size="sm" variant="secondary" onClick={() => void chooseFolder()}>{t('prefs.backup.change')}</Button>
          </SettingRow>
        )}
      </SettingsGroup>

      <SettingsGroup
        title={BACKUPS_SAVED_TITLE}
        action={st.canRestore ? <Button size="sm" variant="secondary" icon={Upload} onClick={() => void fromFile()}>{t('prefs.backup.fromFile')}</Button> : undefined}
        bare={!st.backups.length}
      >
        {st.backups.length ? st.backups.map((b) => (
          <BackupRow key={b.id} title={when(b.createdAt)} size={b.size}>
            <Menu
              align="end"
              items={[
                ...(st.canRestore ? [{ label: t('prefs.backup.restore'), icon: RotateCcw, onSelect: () => setRestoring({ id: b.id, label: when(b.createdAt), size: b.size }) }] : []),
                remote
                  ? { label: t('prefs.backup.download'), icon: Download, onSelect: () => void download(b) }
                  : { label: showInFolderLabel(), icon: FolderOpen, onSelect: () => void native().showInFolder(inFolder(st.folder, b.id)) },
                'separator' as const,
                { label: t('common.delete'), icon: Trash2, danger: true, onSelect: () => remove(b) },
              ]}
              trigger={(p) => <Button {...p} size="icon-sm" variant="ghost" icon={MoreHorizontal} aria-label={when(b.createdAt)} />}
            />
          </BackupRow>
        )) : <SettingsEmptyState>{t('prefs.backup.none')}</SettingsEmptyState>}
      </SettingsGroup>

      <input
        ref={picker} type="file" accept={BACKUP_EXT} className="hidden"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) setRestoring({ file: f, label: f.name, size: f.size }); }}
      />
      {password ? <PasswordDialog onClose={() => setPassword(null)} onSaved={password.then} /> : null}
      {restoring ? <RestoreDialog source={restoring} where={name} onClose={() => setRestoring(null)} /> : null}
    </div>
  );
}

/** Setting or changing the password every backup is sealed with from now on. */
function PasswordDialog({ onClose, onSaved }: { onClose: () => void; onSaved?: () => void }) {
  const t = useT();
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (busy) return;
    if (password.length < BACKUP_PASSWORD_MIN) { setError(t('prefs.backup.tooShort', { n: BACKUP_PASSWORD_MIN })); return; }
    if (password !== again) { setError(t('prefs.backup.mismatch')); return; }
    setBusy(true);
    const r = await call('backup.configure', { password });
    setBusy(false);
    if (r) { remember('backup', r); onClose(); onSaved?.(); }
  };
  return (
    <Dialog
      open onClose={() => { if (!busy) onClose(); }} size="sm" title={<DialogTitle icon={KeyRound}>{t('prefs.backup.passwordTitle')}</DialogTitle>}
      footer={(
        <>
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>{t('prefs.common.save')}</Button>
        </>
      )}
    >
      <form className="flex flex-col gap-3.5" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Field label={t('prefs.backup.password')}>
          <Input type="password" value={password} autoFocus autoComplete="new-password" onChange={(e) => { setPassword(e.target.value); setError(undefined); }} />
        </Field>
        <Field label={t('prefs.backup.confirm')} hint={error ? <span className="text-danger">{error}</span> : undefined}>
          <Input type="password" value={again} autoComplete="new-password" onChange={(e) => { setAgain(e.target.value); setError(undefined); }} />
        </Field>
        <button type="submit" className="hidden" />
      </form>
    </Dialog>
  );
}

/** Restoring: the backup's password, then the computer restarts into it. A wrong password shows here and changes nothing. */
function RestoreDialog({ source, where, onClose }: { source: Source; where: string; onClose: () => void }) {
  const t = useT();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const restore = async () => {
    if (!password || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const params = 'id' in source ? { id: source.id } : 'path' in source ? { path: source.path } : { fileId: (await upload(source.file, source.file.name)).id };
      await rpc('backup.restore', { ...params, password }, { timeoutMs: 6 * 3600_000 });
      onClose();
    } catch (e) {
      // a wrong password or a file that isn't a backup: said here, the dialog stays for another try
      const code = (e as { code?: string }).code;
      if (code === 'invalid_params' || code === 'not_found') setError(errorMessage(e));
      else { toastCallError(e, t('prefs.backup.restoreFailed')); onClose(); }
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open onClose={() => { if (!busy) onClose(); }} size="sm" title={<DialogTitle icon={RotateCcw}>{t('prefs.backup.restoreTitle')}</DialogTitle>}
      description={t('prefs.backup.restoreWarn', { name: where })}
      footer={(
        <>
          <Button variant="ghost" disabled={busy} onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="danger" loading={busy} disabled={!password} onClick={() => void restore()}>{t('prefs.backup.restore')}</Button>
        </>
      )}
    >
      <form className="flex flex-col gap-3.5" onSubmit={(e) => { e.preventDefault(); void restore(); }}>
        <div className="overflow-hidden rounded-card border border-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)] bg-[color-mix(in_srgb,var(--ab-fg)_1.5%,transparent)]">
          <BackupRow title={source.label} size={source.size} />
        </div>
        <Field label={t('prefs.backup.password')} hint={error ? <span className="text-danger">{error}</span> : undefined}>
          <Input type="password" value={password} autoFocus autoComplete="off" onChange={(e) => { setPassword(e.target.value); setError(undefined); }} />
        </Field>
        <button type="submit" className="hidden" />
      </form>
    </Dialog>
  );
}
