import { AnimatePresence, motion } from 'motion/react';
import { Cloud, RotateCw } from '../../components/ui/icons';
import { Button, Icon } from '../../components/ui';
import { machineParams, useT } from '../../lib/i18n';
import { switchComputer, useCloudLink } from './cloudClient';
import { useCloud } from './cloudAccount';
import { syncStripView } from './cloudCacheData';
import { useOwnListed, usePausedCloud } from './CloudPane';
import { cloudWords } from './cloudWords';
import { useHeldFor } from '../../lib/connectionQuiet';
import { IS_WEB } from '../../lib/platform';

/**
 * A slim line at the top of the chat card when a cloud computer's saved copy is on screen and the computer hasn't
 * answered in 30 s (cloudCacheData.ts `syncStripView`), with Try again. Everything under it stays usable: messages queue
 * (lib/outbox.ts) and say themselves when they can't go.
 */
export function CloudSyncStrip() {
  const t = useT();
  const link = useCloudLink();
  const late = useHeldFor(link.computer === 'cloud' && link.cached && !link.ready);
  const blocks = useCloud((s) => !!s.view?.networkBlocks);
  // paused by its plan, or its free week over: the chat says why (CloudStateNotice, BrainOfferNotice), and trying again can't help
  const paused = usePausedCloud() !== null;
  const listed = useOwnListed();
  const view = paused ? null : syncStripView({ ...link, late, blocks }, cloudWords);
  return (
    <AnimatePresence initial={false}>
      {view ? (
        <motion.div
          initial={{ height: 0, opacity: 0 }} animate={{ height: 32, opacity: 1 }} exit={{ height: 0, opacity: 0 }}
          transition={{ duration: 0.25, ease: [0.25, 1, 0.5, 1] }}
          role="status"
          className="hairline-b flex shrink-0 items-center justify-center gap-2 overflow-hidden bg-surface-2/60 px-4 text-note text-fg-2"
        >
          <Icon icon={Cloud} size={13} className="text-muted" />
          <span className="truncate">{view.text}</span>
          <Button size="sm" variant="ghost" icon={RotateCw} onClick={() => void switchComputer('cloud', link.team)}>{t('cloud.tryAgain')}</Button>
          {IS_WEB || listed ? null : <Button size="sm" variant="ghost" onClick={() => void switchComputer('local')}>{t('cloud.pane.back', machineParams())}</Button>}
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
