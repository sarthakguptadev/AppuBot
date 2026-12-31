import { useCallback, useEffect, useState } from 'react';
import { useCloud } from '../cloud/cloudAccount';
import { cloudFirst, rememberCloudFirst, rememberedCloudFirst, saysCloudFirst } from './firstRunFlow';
import { startSetupAt } from './setupStep';

/**
 * Which first run the window shows (App.tsx) while `setup` is due. `on`: the one where the bots live in the cloud;
 * `up`: it is drawn, also for the moment it takes to leave over the app. The setup from before stays once someone is
 * past its first screen, or once an account needs its screens (`toSetup`).
 */
export function useFirstRun(setup: boolean) {
  const view = useCloud((s) => s.view);
  const [remembered] = useState(rememberedCloudFirst);
  const [kept, setKept] = useState(false);
  const [up, setUp] = useState(false);
  const says = saysCloudFirst(view);
  useEffect(() => { if (says !== null) rememberCloudFirst(says); }, [says]);
  const on = setup && !kept && cloudFirst(view, remembered);
  if (on && !up) setUp(true);
  const keepSetup = useCallback(() => setKept(true), []);
  const gone = useCallback(() => setUp(false), []);
  const toSetup = useCallback(() => { startSetupAt('cloud'); setKept(true); setUp(false); }, []);
  return { on, up: up || on, keepSetup, gone, toSetup };
}
