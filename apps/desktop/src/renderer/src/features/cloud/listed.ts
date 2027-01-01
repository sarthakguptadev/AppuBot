import { IS_WEB } from '../../lib/platform';
import { useStore } from '../../lib/store';
import { useCloud } from './cloudAccount';
import { useCloudLink } from './cloudClient';
import { useComputers, type Computers } from './ComputerMenu';
import { hidesComputers, listedComputers, places, type ComputerEntry } from './computers';
import { oneListOn, oneListPlaces, oneListed, realBots, useBotsHome } from './oneList';
import { MAC, useRosters } from './rosters';

/**
 * The computers the sidebar lists the bots of (`listed`), and what its computers button switches between (`places`; no
 * button for none). `plain`: one list of bots (oneList.ts, and the web app's), so no row says which computer it is on.
 */
export function useListed(): Computers & { listed: ComputerEntry[]; places: ComputerEntry[]; one: boolean; plain: boolean; home: 'account' | 'here' } {
  const all = useComputers();
  const view = useCloud((s) => s.view);
  const home = useBotsHome();
  const one = oneListOn(view);
  const local = useCloudLink((s) => s.computer === 'local');
  const botsHere = useStore((s) => local && realBots(s.bots).length > 0);
  const kept = useRosters((s) => realBots(s.lists[MAC]?.bots ?? []).length > 0);
  if (one) return { ...all, listed: oneListed(view, all.computers, { home, botsHere: botsHere || (!local && kept) }), places: oneListPlaces(view, all.computers), one, plain: true, home };
  const listed = listedComputers(all.computers);
  return { ...all, listed, places: IS_WEB ? places(view, all.computers) : all.computers, one, plain: hidesComputers(view, listed), home };
}
