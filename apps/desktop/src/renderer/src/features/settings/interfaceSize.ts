// Settings › Appearance › Interface size: the window's zoom as a choice of sizes. The View menu's ⌘+ / ⌘− and the
// window's own saved zoom are the same zoom, so the choice reads it back whenever it changes (the window's CSS size
// changes with it).
import { useEffect, useState } from 'react';
import { native } from '../../lib/native';

/** the sizes on offer, in percent */
export const INTERFACE_SIZES = [67, 75, 80, 90, 100, 110, 125, 150, 175, 200] as const;

/** The size on the list nearest a zoom factor (the View menu's steps land between some of them). */
export function nearestSize(factor: number): number {
  const pct = factor * 100;
  return INTERFACE_SIZES.reduce((best, s) => (Math.abs(s - pct) < Math.abs(best - pct) ? s : best), 100);
}

/** The size the window is at now, and a way to change it. */
export function useInterfaceSize(): [number, (pct: number) => void] {
  const read = () => nearestSize(native().zoom.get());
  const [size, setSize] = useState(read);
  useEffect(() => {
    const again = () => setSize(read());
    window.addEventListener('resize', again);
    return () => window.removeEventListener('resize', again);
  }, []);
  const choose = (pct: number) => { native().zoom.set(pct / 100); setSize(pct); };
  return [size, choose];
}
