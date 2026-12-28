/** What the rows of Settings › Devices share, a computer's paired ones and the places signed in to a cloud: a name changed in place, and a phone's notifications. */
import { useState } from 'react';
import type { Device } from '@appubot/protocol';
import { Button, Input } from '../../components/ui';
import { Check, X } from '../../components/ui/icons';
import { t, useT } from '../../lib/i18n';
import { optimisticCall } from '../../lib/optimistic';

export function DeviceNameForm({ device: d, onDone }: { device: Device; onDone: () => void }) {
  const t = useT();
  const [name, setName] = useState(d.name);
  const save = (): void => {
    const next = name.trim();
    onDone();
    // the new name shows at once; a refusal puts the old one back
    if (next && next !== d.name) {
      void optimisticCall('devices.rename', { id: d.id, name: next }, [{ kind: 'patch', coll: 'devices', id: d.id, fields: { name: next } }], {
        errorTitle: t('prefs.devices.renameFailed'), answered: (x) => ({ coll: 'devices', entity: x }),
      });
    }
  };
  return (
    <form className="flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); save(); }} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onDone(); } }}>
      <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} beside="sm" className="max-w-64" aria-label={t('prefs.devices.name')} />
      <Button type="submit" size="icon-sm" variant="ghost" icon={Check} aria-label={t('prefs.devices.saveName')} />
      <Button size="icon-sm" variant="ghost" icon={X} aria-label={t('common.cancel')} onClick={onDone} />
    </form>
  );
}

export function setDeviceNotifications(d: Device, on: boolean): void {
  void optimisticCall('devices.setNotifications', { id: d.id, on }, [{ kind: 'patch', coll: 'devices', id: d.id, fields: { pushOn: on, pushOff: on ? undefined : true } }], {
    errorTitle: t('prefs.devices.notificationsFailed'), answered: (x) => ({ coll: 'devices', entity: x }),
  });
}
