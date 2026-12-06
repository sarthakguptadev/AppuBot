// The Dashboard in a window of its own (`?view=dashboard`, main's `electron/dashboardWindow.ts`): this computer's
// cards, kept current like the main window's page.
import { MotionConfig } from 'motion/react';
import { useGatewayBoot } from '../../lib/boot';
import { useThemeSync } from '../../lib/theme';
import { DashboardView } from './DashboardView';

export function DashboardWindowApp() {
  useGatewayBoot();
  useThemeSync();
  return (
    <MotionConfig reducedMotion="user">
      <div className="app-shell flex h-full bg-[var(--ab-content)]">
        <DashboardView standalone />
      </div>
    </MotionConfig>
  );
}
