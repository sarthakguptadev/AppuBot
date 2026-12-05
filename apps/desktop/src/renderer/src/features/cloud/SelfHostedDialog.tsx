/**
 * "Your computers" (the computer menu's Add a computer…): the self-hosted AppuBots this app is paired with, each to
 * forget, and pairing a new one from its link (`appubot://pair?…`, which the headless server prints and
 * `pnpm server:pair` prints again). Paired, it comes on screen at once.
 */
import { useEffect, useState } from 'react';
import { selfHostedTarget } from '@appubot/protocol';
import { Button, Dialog, Field, Icon, Input, Textarea, cn } from '../../components/ui';
import { SettingsCard, SETTINGS_ROW } from '../../components/ui/SettingsCard';
import { HardDrive } from '../../components/ui/icons';
import { errorMessage } from '../../lib/gateway';
import { useT } from '../../lib/i18n';
import { pushToast, ui } from '../../lib/store';
import { switchComputer, useCloudLink } from './cloudClient';
import { addSelfHosted, loadSelfHosted, removeSelfHosted, useSelfHosted } from './selfHosted';

export function SelfHostedDialog({ open }: { open: boolean }) {
  const t = useT();
  const computers = useSelfHosted((s) => s.computers);
  const [link, setLink] = useState('');
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [pairing, setPairing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forgetting, setForgetting] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setLink(''); setUrl(''); setName(''); setError(null); setPairing(false);
    void loadSelfHosted();
  }, [open]);

  const pair = async (): Promise<void> => {
    setPairing(true);
    setError(null);
    try {
      const c = await addSelfHosted({ link: link.trim(), ...(url.trim() ? { url: url.trim() } : {}), ...(name.trim() ? { name: name.trim() } : {}) });
      ui.closeModal();
      pushToast({ title: t('cloud.self.added', { name: c.name }), level: 'success' });
      void switchComputer('cloud', selfHostedTarget(c.id));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPairing(false);
    }
  };

  const forget = async (id: string): Promise<void> => {
    setForgetting(id);
    try {
      // on screen: back to this computer first
      const link = useCloudLink.getState();
      if (link.computer === 'cloud' && link.team === selfHostedTarget(id)) await switchComputer('local');
      await removeSelfHosted(id);
    } catch (e) {
      pushToast({ title: t('cloud.self.forgetFailed'), body: errorMessage(e), level: 'error' });
    } finally {
      setForgetting(null);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={ui.closeModal}
      size="md"
      title={t('cloud.self.title')}
      description={t('cloud.self.body')}
      footer={(
        <>
          <Button variant="ghost" onClick={ui.closeModal}>{t('common.cancel')}</Button>
          <Button variant="primary" loading={pairing} disabled={!link.trim()} onClick={() => void pair()}>{t('cloud.self.pair')}</Button>
        </>
      )}
    >
      <div className="space-y-4">
        {computers.length ? (
          <SettingsCard>
            {computers.map((c) => (
              <div key={c.id} className={cn(SETTINGS_ROW, 'flex items-center gap-3')}>
                <div className="ab-pill squircle flex size-9 shrink-0 items-center justify-center rounded-control bg-surface-2 text-fg-2">
                  <Icon icon={HardDrive} size={18} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-copy font-semibold tracking-ui text-fg">{c.name}</div>
                  <div className="truncate text-ui text-muted">{c.publicUrl}</div>
                </div>
                <Button variant="secondary" size="sm" loading={forgetting === c.id} disabled={!!forgetting && forgetting !== c.id} onClick={() => void forget(c.id)}>{t('cloud.self.forget')}</Button>
              </div>
            ))}
          </SettingsCard>
        ) : null}
        <Field label={t('cloud.self.link')}>
          <Textarea minRows={2} value={link} onChange={(e) => setLink(e.target.value)} placeholder="appubot://pair?h=…" spellCheck={false} autoFocus />
        </Field>
        <Field label={t('cloud.self.address')} hint={t('cloud.self.addressHint')}>
          <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://203.0.113.5:7890" spellCheck={false} />
        </Field>
        <Field label={t('cloud.self.name')}>
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
        </Field>
        {error ? <p className="text-ui leading-relaxed text-danger">{error}</p> : null}
      </div>
    </Dialog>
  );
}
