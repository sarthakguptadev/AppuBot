/**
 * Add a device: a computer that stays (its size, disk and name, and what it uses an hour before it is made), or a
 * laptop, which is added from the app on it. Without a paid plan the first opens the plans.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { deviceSize, devicePrice, diskChoices, newDeviceName, serverPlaces, shapeShort, sizeCores } from '@appubot/chat-core';
import { newId, siteUrl, type WorkDeviceOffer, type WorkDevices } from '@appubot/protocol';
import { ChevronRight } from '../../components/ui/icons';
import { Button, Dialog, FIELD_LABEL, Field, Icon, Input, SETTINGS_ROW, SETTINGS_ROW_BUTTON, SETTINGS_ROW_DESCRIPTION, SETTINGS_ROW_TITLE, SettingsCard, SettingsSegmented, cn } from '../../components/ui';
import { errorMessage, GatewayError } from '../../lib/gateway';
import { machineParams, useT } from '../../lib/i18n';
import { Trans } from '../../lib/Trans';
import { useMacName } from '../../lib/macName';
import { native } from '../../lib/native';
import { ui } from '../../lib/store';
import { ServerSetupDialog } from '../billing/AddComputer';
import { LockedMark } from '../billing/Locked';
import { useCloud } from '../cloud/cloudAccount';
import { DeviceTile } from './WorkDevices';
import { addThisLaptop, useThisLaptop } from './ThisLaptop';
import { makeDevice, useWorkDevices } from './deviceStore';

export function AddDeviceDialog({ onClose, onAdded }: { onClose: () => void; onAdded: (id: string) => void }) {
  const t = useT();
  const [server, setServer] = useState(false);
  if (server) return <ServerSetupDialog open onClose={onClose} />;
  return <StaysDialog title={t('devices.add')} onClose={onClose} onAdded={onAdded} first={(p) => <Pick {...p} onClose={onClose} onAdded={onAdded} onServer={() => setServer(true)} />} />;
}

/** A first step of its own (`first`), and a computer that stays's form as the second. */
export function StaysDialog({ title, first, onClose, onAdded }: { title: string; first: (p: { list: WorkDevices | null; onStays: () => void }) => ReactNode; onClose: () => void; onAdded: (id: string) => void }) {
  const t = useT();
  const [step, setStep] = useState<'pick' | 'stays'>('pick');
  const list = useWorkDevices((s) => s.list);
  const [footer, setFooter] = useState<HTMLDivElement | null>(null);
  const stays = step === 'stays' && !!list?.offers.length;
  // one dialog whose contents change; what was pressed goes with its step, so the focus is given to the next one's first control
  const body = useRef<HTMLDivElement>(null);
  const was = useRef(stays);
  useEffect(() => {
    if (was.current === stays) return;
    was.current = stays;
    (stays ? body.current?.closest('[role="dialog"]') : body.current)?.querySelector('button')?.focus();
  }, [stays]);
  return (
    <Dialog
      open onClose={onClose} size="md" title={stays ? t('devices.stays') : title} step={stays ? 'stays' : 'pick'}
      {...(stays ? { onBack: () => setStep('pick'), footer: <div ref={setFooter} className="contents" /> } : { bodyClassName: 'pb-6' })}
    >
      <div ref={body}>
        {stays ? <StaysForm list={list} footer={footer} onClose={onClose} onAdded={onAdded} /> : first({ list, onStays: () => setStep('stays') })}
      </div>
    </Dialog>
  );
}

function Pick({ list, onClose, onStays, onAdded, onServer }: { list: WorkDevices | null; onClose: () => void; onStays: () => void; onAdded: (id: string) => void; onServer: () => void }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // this app is on a computer that isn't one of the devices yet
  const thisOne = useThisLaptop((s) => !!s.status && !list?.devices.some((d) => d.linkId && s.status!.links.some((l) => l.id === d.linkId)));
  const macName = useMacName();
  const lend = async (): Promise<void> => {
    setBusy(true);
    setError('');
    try { onAdded(await addThisLaptop(macName)); } catch (e) { setError(errorMessage(e) || t('devices.addFailed')); setBusy(false); }
  };
  return (
    <>
      <SettingsCard>
        <StaysChoice title={t('devices.stays')} list={list} onClose={onClose} onStays={onStays} />
        {list?.laptops === 'plan' ? <Choice kind="laptop" title={t('devices.laptop')} locked onClick={() => { onClose(); ui.openPlans(); }} /> : <div className={cn(SETTINGS_ROW, 'flex items-center gap-3')}>
          <DeviceTile kind="laptop" />
          <span className="min-w-0 flex-1">
            <span className={cn('block', SETTINGS_ROW_TITLE)}>{thisOne ? t('prefs.devices.thisMachine', machineParams()) : t('devices.laptop')}</span>
            <span className={cn('mt-0.5 block', SETTINGS_ROW_DESCRIPTION)}>{thisOne ? macName : t('devices.laptop.web')}</span>
          </span>
          {thisOne ? <Button size="sm" variant="secondary" loading={busy} onClick={() => void lend()}>{t('devices.addIt')}</Button>
            : <Button size="sm" variant="secondary" onClick={() => void native().openExternal(siteUrl('/download'))}>{t('devices.laptop.get')}</Button>}
        </div>}
        <ServerChoice onClose={onClose} onServer={onServer} />
      </SettingsCard>
      {error ? <p role="alert" className="mt-3 text-ui text-danger">{error}</p> : null}
    </>
  );
}

/** The way to the form; on a plan with no computers that stay, to the plans. */
export function StaysChoice({ kind = 'stays', title, list, onClose, onStays }: { kind?: string; title: string; list: WorkDevices | null; onClose: () => void; onStays: () => void }) {
  const t = useT();
  const locked = list?.refused === 'plan';
  const plans = (): void => { onClose(); ui.openPlans(); };
  return <Choice kind={kind} title={title} desc={t('devices.stays.desc')} locked={locked} onClick={locked ? plans : onStays} disabled={!locked && !list?.offers.length} />;
}

/** Your own server, where the account offers them: to its setup; with no place left, or on Free, to the plans. */
function ServerChoice({ onClose, onServer }: { onClose: () => void; onServer: () => void }) {
  const t = useT();
  const places = serverPlaces(useCloud((s) => s.view));
  if (!places.show) return null;
  const locked = !places.slots;
  const plans = (): void => { onClose(); ui.openPlans(); };
  return <Choice kind="server" title={t('shared.server.own')} locked={locked} upgrade={!locked && !places.free} onClick={places.free ? onServer : plans} />;
}

/** `locked`: what comes with a paid plan, without one. */
function Choice({ kind, title, desc: about, upgrade, locked, disabled, onClick }: { kind: string; title: string; desc?: string; upgrade?: boolean; locked?: boolean; disabled?: boolean; onClick: () => void }) {
  const t = useT();
  const desc = locked ? t('shared.server.paidPlan') : about;
  return (
    <button type="button" disabled={disabled} onClick={onClick} className={cn(SETTINGS_ROW, SETTINGS_ROW_BUTTON, 'disabled:opacity-50')}>
      <DeviceTile kind={kind} />
      <span className="min-w-0 flex-1">
        <span className={cn('block', SETTINGS_ROW_TITLE)}>{title}</span>
        {desc ? <span className={cn('mt-0.5 block', SETTINGS_ROW_DESCRIPTION)}>{desc}</span> : null}
      </span>
      {upgrade ? <span className="shrink-0 text-ui text-muted">{t('shared.server.upgrade')}</span> : null}
      {locked ? <LockedMark size={15} /> : <Icon icon={ChevronRight} size={15} className="shrink-0 text-muted rtl:-scale-x-100" />}
    </button>
  );
}

const sizeId = (o: WorkDeviceOffer): string => `${o.cpu}x${o.memory}`;

function StaysForm({ list, footer, onClose, onAdded }: { list: WorkDevices; footer: HTMLElement | null; onClose: () => void; onAdded: (id: string) => void }) {
  const t = useT();
  const [offer, setOffer] = useState(list.offers[0]!);
  const [disk, setDisk] = useState(list.offers[0]!.disk.min);
  const [name, setName] = useState(() => newDeviceName(list.devices.map((d) => d.name)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // the same for a second press: it makes one
  const [requestId] = useState(() => newId('dev'));
  const shape = { cpu: offer.cpu, memory: offer.memory, disk };
  const price = devicePrice(shape, list.rates);
  const disks = diskChoices(offer);
  const full = list.devices.filter((d) => d.kind === 'stays').length >= list.max;
  const refusal = (code: string | undefined): string => (code === 'no_credits' ? t('credits.out') : code === 'at_limit' ? t('devices.atLimit') : '');
  const said = error || (full ? t('devices.atLimit') : refusal(list.refused));
  const add = async (): Promise<void> => {
    setBusy(true);
    setError('');
    try {
      onAdded((await makeDevice({ requestId, name: name.trim(), shape })).id);
    } catch (e) {
      if (e instanceof GatewayError && e.code === 'plan') { onClose(); ui.openPlans(); return; }
      setError((e instanceof GatewayError && refusal(e.code)) || errorMessage(e) || t('devices.addFailed'));
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-4">
      <Field label={t('bots.name')}>
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="off" spellCheck={false} />
      </Field>
      <Group label={t('devices.size')} end={sizeCores(offer)}>
        <SettingsSegmented
          fill label={t('devices.size')} value={sizeId(offer)}
          onChange={(id) => { const o = list.offers.find((x) => sizeId(x) === id)!; setOffer(o); setDisk((d) => Math.min(o.disk.max, Math.max(o.disk.min, d))); }}
          options={list.offers.map((o) => ({ value: sizeId(o), label: t('devices.gb', { count: o.memory }), name: shapeShort(o) }))}
        />
      </Group>
      <Group label={t('devices.disk')}>
        <SettingsSegmented fill label={t('devices.disk')} value={String(disks.includes(disk) ? disk : disks[0]!)} onChange={(v) => setDisk(Number(v))} options={disks.map((d) => ({ value: String(d), label: t('devices.gb', { count: d }) }))} />
      </Group>
      <div className="flex flex-col gap-2">
        <div className="rounded-form border-[length:var(--ab-hair)] border-[var(--ab-hairline)] px-pad py-3">
          <PriceRow label={t('devices.awake')} credits={price.awake} main />
          <PriceRow label={t('devices.state.asleep')} credits={price.asleep} />
        </div>
        <p className={cn('text-ui', said ? 'text-danger' : 'text-muted')} role={said ? 'alert' : undefined} title={deviceSize(shape)}>
          {said || `${t('devices.asItRuns')} ${t('devices.stays.desc')}`}
        </p>
      </div>
      {footer ? createPortal(<Button variant="primary" loading={busy} disabled={!name.trim() || full || !!refusal(list.refused)} onClick={() => void add()}>{t('devices.addIt')}</Button>, footer) : null}
    </div>
  );
}

/** `end`: a quiet word on the label's line about what is chosen; its choice says it to a screen reader. */
function Group({ label, end, children }: { label: string; end?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className={FIELD_LABEL}>{label}</span>
        {end ? <span aria-hidden className="text-note text-muted tabular-nums">{end}</span> : null}
      </div>
      {children}
    </div>
  );
}

/** What it uses an hour, the number apart from its words. `main`: the one the chosen size sets, larger. */
function PriceRow({ label, credits, main }: { label: string; credits: string; main?: boolean }) {
  return (
    <div className={cn('flex items-baseline justify-between gap-4', !main && 'mt-1.5')}>
      <span className={cn('text-copy', main ? 'text-fg' : 'text-muted')}>{label}</span>
      <span className="text-ui text-muted">
        <Trans k="devices.perHour" params={{ credits: <span className={cn('tabular-nums', main ? 'text-title font-semibold tracking-ui text-fg' : 'text-copy text-fg-2')}>{credits}</span> }} />
      </span>
    </div>
  );
}
