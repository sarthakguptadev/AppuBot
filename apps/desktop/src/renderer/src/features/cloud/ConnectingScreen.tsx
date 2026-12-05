/**
 * Switching to a self-hosted computer (a VPS, another PC): it is reached first, with this screen over the app, and only
 * then put on screen (cloudClient.ts `switchComputer`, `CloudLink.connecting`). Rings pulse round its icon while its
 * health line is asked and while its channel opens; the screen goes once its client is connected. One that doesn't
 * answer says so, with Try again and Stay on this computer: the window never lands on a computer it can't reach.
 */
import { useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Button, Icon, cn } from '../../components/ui';
import { HardDrive } from '../../components/ui/icons';
import { useT } from '../../lib/i18n';
import { switchComputer, useCloudLink } from './cloudClient';

/** how long the screen waits for the client to connect once the computer answered, before leaving it to the app */
const OPEN_MAX_MS = 20_000;

export function ConnectingScreen() {
  const t = useT();
  const connecting = useCloudLink((s) => s.connecting);
  const conn = useCloudLink((s) => s.conn);
  const ready = useCloudLink((s) => s.ready);
  const onIt = useCloudLink((s) => s.computer === 'cloud' && s.team === s.connecting?.team);
  const clear = () => useCloudLink.setState({ connecting: undefined });

  // opened: gone as soon as its client is connected (or after a while, the app's own notices take over)
  useEffect(() => {
    if (connecting?.phase !== 'opening') return;
    if (onIt && (conn === 'connected' || ready)) { clear(); return; }
    const timer = setTimeout(clear, OPEN_MAX_MS);
    return () => clearTimeout(timer);
  }, [connecting?.phase, onIt, conn, ready]);
  // Escape: cancel a check, or close a failure
  useEffect(() => {
    if (!connecting || connecting.phase === 'opening') return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') clear(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [connecting]);

  const failed = connecting?.phase === 'failed';
  return (
    <AnimatePresence>
      {connecting ? (
        <motion.div
          key="connecting"
          role="dialog"
          aria-modal
          aria-live="polite"
          aria-label={failed ? t('cloud.connecting.failedTitle', { name: connecting.name }) : t('cloud.connecting.title', { name: connecting.name })}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.25 } }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-[60] grid place-items-center bg-[color-mix(in_srgb,var(--ab-bg)_82%,transparent)] backdrop-blur-md"
        >
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 380, damping: 30 }}
            className="flex w-[340px] flex-col items-center gap-5 px-6 text-center"
          >
            <span className="relative grid size-24 place-items-center">
              {!failed ? [0, 1, 2].map((k) => (
                <motion.span
                  key={k}
                  aria-hidden
                  className="absolute inset-0 rounded-full border border-[color-mix(in_srgb,var(--ab-primary)_55%,transparent)] motion-reduce:hidden"
                  initial={{ scale: 0.55, opacity: 0.8 }}
                  animate={{ scale: 1.35, opacity: 0 }}
                  transition={{ duration: 2.1, repeat: Infinity, delay: k * 0.7, ease: 'easeOut' }}
                />
              )) : null}
              <motion.span
                className={cn('relative grid size-14 place-items-center rounded-[18px] bg-surface-2 ab-edge', failed ? 'text-danger' : 'text-fg')}
                animate={failed ? { x: [0, -6, 6, -4, 4, 0] } : { y: [0, -2, 0] }}
                transition={failed ? { duration: 0.45 } : { duration: 2.2, repeat: Infinity, ease: 'easeInOut' }}
              >
                <Icon icon={HardDrive} size={24} />
                <span
                  aria-hidden
                  className={cn('absolute -end-1 -top-1 size-3 rounded-full ring-[3px] ring-[var(--ab-bg)]', failed ? 'bg-danger' : connecting.phase === 'opening' ? 'bg-warning' : 'bg-muted')}
                />
              </motion.span>
            </span>
            <div className="flex flex-col gap-1.5">
              <h2 className="text-lead font-semibold text-fg">
                {failed ? t('cloud.connecting.failedTitle', { name: connecting.name }) : t('cloud.connecting.title', { name: connecting.name })}
              </h2>
              <AnimatePresence mode="wait" initial={false}>
                <motion.p
                  key={connecting.phase}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.16 }}
                  className="text-ui text-muted"
                >
                  {failed ? connecting.error : connecting.phase === 'checking' ? t('cloud.connecting.checking') : t('cloud.connecting.opening')}
                </motion.p>
              </AnimatePresence>
            </div>
            {failed ? (
              <div className="flex items-center gap-2">
                <Button variant="ghost" onClick={clear}>{t('cloud.connecting.stay')}</Button>
                <Button variant="primary" onClick={() => { const team = connecting.team; clear(); void switchComputer('cloud', team); }}>{t('cloud.connecting.retry')}</Button>
              </div>
            ) : connecting.phase === 'checking' ? (
              <Button variant="ghost" onClick={clear}>{t('common.cancel')}</Button>
            ) : null}
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
