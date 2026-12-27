// A routine's options as rows of one card, the same in its dialog and in Planning's card for a day.
import { useId, type ReactNode } from 'react';
import type { Routine } from '@appubot/protocol';
import { CardRow, Icon, SETTINGS_CARD, SETTINGS_ROW_BUTTON, Select, SettingsCard, Switch, cn } from '../../components/ui';
import { ChevronDown } from '../../components/ui/icons';
import { useT } from '../../lib/i18n';
import { IS_WEB } from '../../lib/platform';
import { useBrainComputer } from '../brain/brainSandbox';
import { useCloudLink } from '../cloud/cloudClient';

/** On the web with a bot in the cloud: it runs whether the app is open or not, so what to do after it was closed isn't asked. */
export function useNeverClosed(): boolean {
  const team = useCloudLink((s) => s.team);
  return useBrainComputer(team) && IS_WEB;
}

export interface Options { deliverTo: Routine['deliverTo']; onLimit: 'wait' | 'skip'; onMissed: 'skip' | 'once'; newThread: boolean; /** absent: not asked (a new routine for a day runs) */ enabled?: boolean }

/**
 * The web's card of options: two columns every row shares, so the choices are one width in any language, and one row
 * height. Where the card is as narrow as a phone's, a choice has a line of its own.
 */
const OPTIONS = cn(SETTINGS_CARD, 'grid grid-cols-[minmax(0,1fr)_fit-content(54%)] gap-x-3 border-[length:var(--ab-hair)] border-[var(--ab-hairline)] shadow-none');
const LINE = 'border-t border-[color-mix(in_srgb,var(--ab-fg)_5%,transparent)]';
const OPTION = 'col-span-2 min-h-13 py-2';
const CHOICE = 'grid grid-cols-subgrid [&>:last-child]:min-w-0 @max-[340px]:flex @max-[340px]:flex-col @max-[340px]:items-stretch @max-[340px]:gap-1.5 @max-[340px]:py-3';

/** What few people change, folded under one quiet row at the foot of the card. */
function MoreOptions({ open, onToggle, children }: { open: boolean; onToggle: () => void; children: ReactNode }) {
  const t = useT();
  const id = useId();
  return (
    <>
      <button type="button" data-more-options aria-expanded={open} aria-controls={id} onClick={onToggle} className={cn(SETTINGS_ROW_BUTTON, LINE, 'col-span-2 h-control-xl ps-pad pe-6 text-copy text-muted hover:text-fg')}>
        <span className="min-w-0 flex-1 truncate">{t('routines.dialog.more')}</span>
        <Icon icon={ChevronDown} size={14} className={cn('shrink-0 transition-transform duration-200 ease-rare motion-reduce:transition-none', open && 'rotate-180')} />
      </button>
      <div
        id={id}
        inert={!open}
        // in a low window or on a phone they open below what is in sight
        onTransitionEnd={(e) => { if (open && e.target === e.currentTarget) e.currentTarget.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }}
        className={cn('col-span-2 grid grid-cols-subgrid transition-[grid-template-rows,opacity] ease-rare motion-reduce:transition-none', open ? 'grid-rows-[1fr] opacity-100 duration-200' : 'grid-rows-[0fr] opacity-0 duration-150')}
      >
        <div className="col-span-2 grid min-h-0 grid-cols-subgrid overflow-hidden">{children}</div>
      </div>
    </>
  );
}

/** `once`: it runs one time, so no usage limit is waited for. `more`: the fold is open (the web's). */
export function RoutineOptions({ options: o, onChange, once, more, onMore }: {
  options: Options; onChange: (o: Partial<Options>) => void; once: boolean; more: boolean; onMore: (open: boolean) => void;
}) {
  const t = useT();
  const neverClosed = useNeverClosed();
  const choice = cn(IS_WEB && OPTION, IS_WEB && CHOICE);
  const under = cn(IS_WEB && OPTION, IS_WEB && LINE);
  const deliver = (
    <CardRow title={t('routines.dialog.deliver')} description={IS_WEB ? undefined : t('routines.dialog.deliverDesc')} className={choice}>
      <Select fit={!IS_WEB} aria-label={t('routines.dialog.deliver')} value={o.deliverTo} onChange={(e) => onChange({ deliverTo: e.target.value === 'thread' ? 'thread' : 'notify' })}>
        <option value="notify">{t('routines.dialog.notify')}</option>
        <option value="thread">{t('routines.dialog.thread')}</option>
      </Select>
    </CardRow>
  );
  const rest = (
    <>
      {once ? null : (
        <CardRow title={t('planning.create.onLimit')} className={cn(under, choice)}>
          <Select fit={!IS_WEB} aria-label={t('planning.create.onLimit')} value={o.onLimit} onChange={(e) => onChange({ onLimit: e.target.value === 'skip' ? 'skip' : 'wait' })}>
            <option value="wait">{t('planning.create.onLimit.wait')}</option>
            <option value="skip">{t('planning.create.onLimit.skip')}</option>
          </Select>
        </CardRow>
      )}
      {neverClosed ? null : (
        <CardRow title={t('planning.create.onMissed')} className={cn(under, choice)}>
          <Select fit={!IS_WEB} aria-label={t('planning.create.onMissed')} value={o.onMissed} onChange={(e) => onChange({ onMissed: e.target.value === 'once' ? 'once' : 'skip' })}>
            <option value="skip">{t('planning.create.onMissed.skip')}</option>
            <option value="once">{t('planning.create.onMissed.once')}</option>
          </Select>
        </CardRow>
      )}
      <CardRow title={t('planning.create.newThread')} className={under}>
        <Switch checked={o.newThread} onChange={(newThread) => onChange({ newThread })} label={t('planning.create.newThread')} />
      </CardRow>
      {o.enabled === undefined ? null : (
        <CardRow title={t('routines.dialog.enabled')} description={IS_WEB ? undefined : t('routines.dialog.enabledDesc')} className={under}>
          <Switch checked={o.enabled} onChange={(enabled) => onChange({ enabled })} label={t('routines.dialog.enabled')} />
        </CardRow>
      )}
    </>
  );
  if (!IS_WEB) return <SettingsCard>{deliver}{rest}</SettingsCard>;
  return (
    <div className="@container">
      <div className={OPTIONS}>
        {deliver}
        <MoreOptions open={more} onToggle={() => onMore(!more)}>{rest}</MoreOptions>
      </div>
    </div>
  );
}
