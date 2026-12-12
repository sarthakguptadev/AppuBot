// The Dashboard in a window of its own (`?view=dashboard`, main's electron/dashboardWindow.ts): this computer's board
// and nothing else, its header at the window's edge (clear of macOS's traffic lights and the other systems' window
// buttons), on the main window's glass or solid background. It talks to this computer only.
import { MotionConfig } from 'motion/react';
import { Splash } from '../../components/layout/Connection';
import { Toaster } from '../notifications/Toaster';
import { TooltipHost } from '../../components/ui/Tooltip';
import { ContextMenuHost } from '../../components/ui/ContextMenu';
import { useEffect } from 'react';
import { useGatewayBoot } from '../../lib/boot';
import { useThemeSync } from '../../lib/theme';
import { useAppearance } from '../../lib/appearance';
import { useI18n } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { watchWindowChrome } from '../../lib/windowChrome';
import { DashboardView } from './DashboardView';

export function DashboardWindowApp() {
  const { error } = useGatewayBoot();
  useThemeSync();
  useAppearance();
  useI18n();
  useEffect(() => watchWindowChrome(), []);
  const hydrated = useStore((s) => s.hydrated);
  return (
    <MotionConfig reducedMotion="user">
      <div className="dash-window flex h-full">
        {hydrated ? <DashboardView /> : <Splash error={error} />}
      </div>
      <Toaster />
      <TooltipHost />
      <ContextMenuHost />
    </MotionConfig>
  );
}
