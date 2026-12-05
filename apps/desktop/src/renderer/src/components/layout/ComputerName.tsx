import { useState } from 'react';
import { useT } from '../../lib/i18n';
import { cloudText } from '@appubot/chat-core';
import { ChevronDown, CreditCard, Pencil, Plus, Settings, Smartphone } from '../ui/icons';
import { Icon, Menu, Tooltip, cn, type MenuItem } from '../ui';
import { ui } from '../../lib/store';
import { useCloud } from '../../features/cloud/cloudAccount';
import { useComputers } from '../../features/cloud/ComputerMenu';
import { RenameComputerDialog, RenameDialog } from '../../features/cloud/CloudTeams';
import { addComputer } from '../../features/cloud/computers';
import { computerMenuRows } from './computerMenu';

/**
 * The name's button: a quiet pill as tall as the strip's round buttons, with their fills (a light one under the
 * pointer, the darker one while pressed or while its menu is open) and their focus ring for the keyboard.
 */
const NAME_BUTTON = 'ab-press ab-pill squircle no-drag flex h-[35px] max-w-full min-w-0 items-center gap-1 rounded-control ps-2.5 pe-2 text-lead font-semibold tracking-ui text-fg outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_7.5%,transparent)] active:bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)] focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]';
const NAME_BUTTON_ON = 'bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)] hover:bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)]';

/**
 * The computer on screen, by name, at the left of the sidebar's top strip: "This Mac", "Cloud", a team's name (cut
 * with an ellipsis where the strip is narrow; the whole name is in its tooltip and the rail's). Shown once the rail
 * lists two computers or more. Its menu holds what belongs to that computer: Rename (a team's, for who manages the
 * team; the person's own cloud computers', where the account lists more of them), Plan (a cloud computer's, with the
 * plan's name; its card in Billing), Devices and Settings; then Add a computer, while one more may be added.
 */
export function ComputerName() {
  const t = useT();
  const { computers } = useComputers();
  const view = useCloud((s) => s.view);
  const addRefusedAt = useCloud((s) => s.addRefusedAt);
  const [renaming, setRenaming] = useState(false);
  const on = computers.find((c) => c.current);
  if (!on || computers.length < 2) return null;
  const rows = computerMenuRows(on, view, addRefusedAt);
  const items: (MenuItem | 'separator')[] = [
    ...(rows.rename || rows.renameComputer ? [{ label: t('common.rename'), icon: Pencil, onSelect: () => setRenaming(true) }] : []),
    ...(rows.plan ? [{ label: t('cloud.teams.fact.plan'), icon: CreditCard, hint: rows.plan.name ? <span className="text-note text-muted">{rows.plan.name}</span> : undefined, onSelect: () => ui.openBilling(rows.plan!.target) }] : []),
    { label: t('settings.page.devices'), icon: Smartphone, onSelect: () => ui.openSettings('devices') },
    { label: t('common.settings'), icon: Settings, onSelect: () => ui.openSettings(rows.settings ?? 'general') },
    ...(rows.add ? ['separator' as const, { label: cloudText('addAComputer'), icon: Plus, onSelect: addComputer }] : []),
  ];
  return (
    <>
      <Menu
        align="start"
        anchorClassName="me-auto flex min-w-0"
        items={items}
        trigger={(p) => (
          <Tooltip label={on.name}>
            <button {...p} type="button" aria-label={on.name} className={cn(NAME_BUTTON, p['aria-expanded'] && NAME_BUTTON_ON)}>
              <span className="min-w-0 truncate">{on.short}</span>
              <Icon icon={ChevronDown} size={13} className="shrink-0 text-muted" />
            </button>
          </Tooltip>
        )}
      />
      {rows.rename ? <RenameDialog t={rows.rename} open={renaming} onClose={() => setRenaming(false)} /> : null}
      {rows.renameComputer ? <RenameComputerDialog computer={rows.renameComputer} open={renaming} onClose={() => setRenaming(false)} /> : null}
    </>
  );
}
