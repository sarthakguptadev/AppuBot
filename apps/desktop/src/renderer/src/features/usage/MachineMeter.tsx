import { useEffect, useRef, useState } from 'react';
import { bytes, intlLocale } from '@appubot/chat-core';
import type { SystemLoad } from '@appubot/protocol';
import { ChevronRight, Cpu, HardDrive, MemoryStick, type LucideIcon } from '../../components/ui/icons';
import { Icon, Popover, cn } from '../../components/ui';
import { useThisComputer } from '../cloud/thisComputer';
import { rpc } from '../../lib/gateway';
import { tn, useT } from '../../lib/i18n';
import { ui, useStore } from '../../lib/store';
import { readings, wholePercent, type MachineReading, type MachineTone } from './machineModel';

/*
 * The Usage page header's machine meter: the processor's and memory's share in use, each as a small ring and a
 * percentage, read every 5 seconds while the page is open; a click shows both with sizes, and the disk, which
 * opens Settings › Storage. Hidden on a computer that can't say.
 */

const POLL_MS = 5_000;
const TEXT: Record<MachineTone, string> = { ok: 'text-muted', warn: 'text-attention', alert: 'text-danger' };
const FILL: Record<MachineTone, string> = { ok: 'bg-fg-2', warn: 'bg-attention', alert: 'bg-danger' };

function useMachineLoad(): SystemLoad | null {
  const connected = useStore((s) => s.conn === 'connected');
  const [load, setLoad] = useState<SystemLoad | null>(null);
  useEffect(() => {
    if (!connected) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      try {
        const v = await rpc('system.load', {}, { timeoutMs: 10_000 });
        if (!live) return;
        setLoad(v);
      } catch {
        // a computer from before the meter: nothing to show, and nothing more to ask
        if (live) setLoad(null);
        return;
      }
      if (live) timer = setTimeout(read, POLL_MS);
    };
    void read();
    return () => { live = false; if (timer) clearTimeout(timer); };
  }, [connected]);
  return load;
}

/** a 16px ring: the track faint, the share drawn clockwise from the top */
function Ring({ share, tone }: MachineReading) {
  const r = 6, c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 16 16" width={16} height={16} aria-hidden className={cn('shrink-0 -rotate-90', tone === 'ok' ? 'text-fg' : TEXT[tone])}>
      <circle cx={8} cy={8} r={r} fill="none" stroke="currentColor" strokeOpacity={0.35} strokeWidth={2} className="text-muted" />
      <circle cx={8} cy={8} r={r} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeDasharray={`${Math.max(0, Math.min(1, share)) * c} ${c}`} />
    </svg>
  );
}

function Item({ icon, reading }: { icon: LucideIcon; reading: MachineReading }) {
  return (
    <span className={cn('flex items-center gap-1.5 tabular-nums', TEXT[reading.tone])}>
      <Icon icon={icon} size={14} />
      <Ring {...reading} />
      <span className="text-copy">{wholePercent(reading.share, intlLocale())}</span>
    </span>
  );
}

function Row({ icon, name, reading, detail, more }: { icon: LucideIcon; name: string; reading: MachineReading; detail: string; more?: boolean }) {
  return (
    <span className="flex w-full min-w-0 flex-col gap-2">
      <span className="flex items-center gap-2 text-copy text-fg">
        <Icon icon={icon} size={14} className="text-muted" />
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <span className={cn('tabular-nums', reading.tone === 'ok' ? 'text-fg' : TEXT[reading.tone])}>{wholePercent(reading.share, intlLocale())}</span>
        {more ? <Icon icon={ChevronRight} size={14} className="text-muted rtl:rotate-180" /> : null}
      </span>
      <span className="h-1.5 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--ab-fg)_10%,transparent)]">
        <span className={cn('block h-full rounded-full', FILL[reading.tone])} style={{ width: `${Math.max(0, Math.min(1, reading.share)) * 100}%` }} />
      </span>
      <span className="text-ui text-muted tabular-nums">{detail}</span>
    </span>
  );
}

export function MachineMeter() {
  const t = useT();
  const load = useMachineLoad();
  const computer = useThisComputer();
  const anchor = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const levels = useStore((s) => s.settings?.storage.alerts);
  if (!load) return null;
  const r = readings(load, levels);
  const used = (x: { used: number; total: number }) => t('prefs.usage.machine.usedOf', { used: bytes(x.used), total: bytes(x.total) });
  return (
    <span ref={anchor} className="inline-flex">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t('prefs.usage.machine.label', { cpu: wholePercent(r.cpu.share, intlLocale()), memory: wholePercent(r.memory.share, intlLocale()) })}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          'flex h-7 items-center gap-3 rounded-full px-2 outline-none focus-visible:ring-2 focus-visible:ring-accent/40',
          'hover:bg-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)] active:bg-[color-mix(in_srgb,var(--ab-fg)_10%,transparent)]',
          open && 'bg-[color-mix(in_srgb,var(--ab-fg)_10%,transparent)]',
        )}
      >
        <Item icon={Cpu} reading={r.cpu} />
        <Item icon={MemoryStick} reading={r.memory} />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} align="end" label={computer.cap} className="w-[280px] p-0">
        <div className="flex flex-col">
          <div className="px-4 pt-3.5 pb-1 text-copy font-semibold text-fg">{computer.cap}</div>
          <div className="flex flex-col gap-4 px-4 py-3">
            <Row icon={Cpu} name={t('prefs.usage.machine.cpu')} reading={r.cpu} detail={tn('prefs.usage.machine.cores', load.cores)} />
            <Row icon={MemoryStick} name={t('prefs.usage.machine.memory')} reading={r.memory} detail={used(load.memory)} />
          </div>
          {r.disk ? (
            <div className="hairline-t p-1.5">
              <button
                type="button"
                onClick={() => { setOpen(false); ui.openSettings('storage'); }}
                className="squircle flex w-full rounded-[10px] px-2.5 py-2.5 text-start outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_5%,transparent)] active:bg-[color-mix(in_srgb,var(--ab-fg)_10%,transparent)] focus-visible:bg-[color-mix(in_srgb,var(--ab-fg)_5%,transparent)]"
              >
                <Row icon={HardDrive} name={t('prefs.usage.machine.disk')} reading={r.disk} detail={used(r.disk)} more />
              </button>
            </div>
          ) : null}
        </div>
      </Popover>
    </span>
  );
}
