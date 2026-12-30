import { useState } from 'react';
import { cloudText, serverPlaces } from '@appubot/chat-core';
import { Dialog, useCopy } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { ui } from '../../lib/store';
import { addComputer, paywallStart, useCloud } from '../cloud/cloudAccount';
import { expectAddedComputer, forgetAddedComputer } from '../cloud/addedComputer';
import { ServerSetupBody, ServerSetupFooter, useServerSetup } from '../cloud/AddServer';
import { mayAddComputer } from '../cloud/cloudView';
import { OfferCards, OfferCell, PlanCards, usePlanChoice } from '../cloud/Paywall';
import { SettingsEmptyState } from '../settings/sections/shared';

/**
 * Add a computer: one more cloud computer of the person's own, for someone whose plan is live where the account sells
 * them (the rail's +, the menu under a computer's name, Billing). Billing's own plan cards for the personal plans,
 * monthly or yearly, each button adding that plan ("Add Starter"), with no trial: one more computer starts at its full
 * price. A pick opens its checkout in the browser and closes the dialog; the computer joins the rail while it is set
 * up and comes on screen once it is ready (features/cloud/addedComputer.ts).
 *
 * Where the account offers servers (`servers` in its read), the last card is Your own server, included in the plan:
 * Set up runs its two steps in this dialog (features/cloud/AddServer.tsx); with no place left on the person's plans
 * its button is Upgrade, to the plan cards in Billing.
 */
export function AddComputerDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [server, setServer] = useState(false);
  const close = () => { setServer(false); onClose(); };
  return server
    ? <ServerSetupDialog open={open} onClose={close} />
    : <PlansDialog open={open} onClose={close} onServer={() => setServer(true)} />;
}

function PlansDialog({ open, onClose, onServer }: { open: boolean; onClose: () => void; onServer: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} title={cloudText('addAComputer')} className="w-[min(1320px,calc(100vw-48px))]" bodyClassName="pb-6">
      <AddComputerCards onClose={onClose} onServer={onServer} />
    </Dialog>
  );
}

/** The dialog's cards: the personal plans (while one more cloud computer may be added), then Your own server (where the account offers servers). */
export function AddComputerCards({ onClose, onServer }: { onClose: () => void; onServer: () => void }) {
  const t = useT();
  const view = useCloud((s) => s.view);
  const busy = useCloud((s) => !!s.busy.addComputer);
  const addRefusedAt = useCloud((s) => s.addRefusedAt);
  const choice = usePlanChoice({ kind: 'personal' });
  const [picked, setPicked] = useState<string | null>(null);
  const pick = async (plan: Parameters<typeof addComputer>[0], interval: Parameters<typeof addComputer>[1]) => {
    setPicked(plan);
    expectAddedComputer();
    const ok = await addComputer(plan, interval);
    setPicked(null);
    if (ok) onClose(); else forgetAddedComputer();
  };
  const places = serverPlaces(view);
  const upgrade = () => {
    paywallStart.kind = 'personal';
    onClose();
    ui.openPlans();
  };
  const serverCard = places.show ? (
    <OfferCell
      name={t('shared.server.own')}
      price={t('shared.server.included')}
      button={places.free ? t('shared.server.setUp') : t('shared.server.upgrade')}
      onClick={places.free ? onServer : upgrade}
    />
  ) : undefined;
  if (view?.catalog && mayAddComputer(view, addRefusedAt)) {
    return <PlanCards view={view} choice={choice} layout="site" mode="add" loadingId={busy ? picked : null} onPick={(c, interval) => void pick(c.id, interval)} extra={serverCard} />;
  }
  return serverCard ? <OfferCards>{serverCard}</OfferCards> : <SettingsEmptyState>{t('billing.plansOffline')}</SettingsEmptyState>;
}

/** Your own server's steps in a dialog: the line to run, then the server found (Add a computer, Settings › Devices). */
export function ServerSetupDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const setup = useServerSetup(onClose);
  const [name, setName] = useState('');
  const [named, setNamed] = useState(false);
  const step = setup.step;
  // the Name field starts as the server's host name
  if (step.kind === 'found' && !named) { setName(step.server.hostName); setNamed(true); }
  const copying = useCopy(setup.command);
  const leave = () => { setup.leave(); onClose(); };
  return (
    <Dialog
      open={open}
      onClose={leave}
      className="w-[560px]"
      title={setup.title}
      description={setup.description}
      step={step.kind === 'loading' ? 'waiting' : step.kind}
      footer={<ServerSetupFooter step={step} copying={copying} onOpen={() => void setup.open(name)} onNotMine={setup.notMine} onNewCode={() => { setNamed(false); setup.restart(); }} />}
    >
      <ServerSetupBody step={step} command={setup.command} copying={copying} name={name} setName={setName} onSubmit={() => void setup.open(name)} />
    </Dialog>
  );
}
