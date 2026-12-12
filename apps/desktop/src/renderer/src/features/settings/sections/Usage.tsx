import { useEffect } from 'react';
import { ui } from '../../../lib/store';

/** Settings › Usage is the Usage page (features/usage/UsagePage.tsx): landing here opens it. */
export function UsageSection() {
  useEffect(() => { ui.openSettings('usage'); }, []);
  return null;
}
