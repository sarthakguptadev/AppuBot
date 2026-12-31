// The Dashboard in a window of its own (main's electron/dashboardWindow.ts): offered by the menus of its tab and its
// button in the rail, in the desktop app's main window only, while this computer is on screen (never in the web app or in that
// window itself).
import { IS_WEB } from '../../lib/platform';
import { native } from '../../lib/native';
import { useCloudLink } from '../cloud/cloudClient';

/** opens the board's window (or brings it forward), or null where it isn't offered */
export function useWindowEntry(): (() => void) | null {
  const here = useCloudLink((s) => s.computer === 'local');
  const mainWindow = !new URLSearchParams(globalThis.location?.search ?? '').has('view');
  return here && !IS_WEB && mainWindow ? () => native().openDashboardWindow() : null;
}
