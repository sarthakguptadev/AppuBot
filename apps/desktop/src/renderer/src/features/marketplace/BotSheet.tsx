// A Marketplace bot before Add: its file from appu.bot, shown as New bot shows one (BotFilePreview: the person's own
// agent and model, Ask, its apps, routines paused). Add makes it and opens its chat (botFileActions.ts). Once a bot was
// added from it, the sheet opens that bot's chat instead of making a second one.
import { useEffect, useState, type ReactNode } from 'react';
import type { BotFile } from '@appubot/protocol';
import { botFileAgent, type BotFileAgent } from '@appubot/chat-core';
import { Button, Dialog } from '../../components/ui';
import { directoryBot } from '../../lib/directory';
import { useT } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { openBot } from '../../lib/actions';
import { botsFromMarket } from './marketplaceStore';
import { BotFilePreview } from '../bots/BotFilePreview';
import { Art, useBotLook } from './CardArt';
import { addFromBotFile, type BotFilePreviewState } from '../bots/botFileActions';

export function BotSheet({ slug, onClose }: { slug: string | null; onClose: () => void }) {
  const t = useT();
  const providers = useStore((s) => s.providers);
  const catalogs = useStore((s) => s.catalogs);
  const settings = useStore((s) => s.settings);
  const [preview, setPreview] = useState<BotFilePreviewState | null>(null);
  const [agent, setAgent] = useState<BotFileAgent>({ providerId: 'claude-code', modelId: '' });
  const [computerUse, setComputerUse] = useState(false);
  const [adding, setAdding] = useState(false);
  const bots = useStore((s) => s.bots);
  const added = slug ? botsFromMarket(bots, slug)[0] : undefined;

  useEffect(() => {
    if (!slug) { setPreview(null); return; }
    let live = true;
    setAdding(false);
    setPreview({ slug, loading: true });
    directoryBot(slug).then(
      (file: BotFile) => {
        if (!live) return;
        setAgent(botFileAgent(file, { providers, catalogs, defaultProviderId: settings?.defaultProviderId ?? 'claude-code', defaultModelId: settings?.defaultModelId ?? '' }));
        setComputerUse(file.computerUse);
        setPreview({ slug, file });
      },
      () => { if (live) setPreview({ slug, error: t('bots.import.fetchFailed') }); },
    );
    return () => { live = false; };
  }, [slug]); // eslint-disable-line react-hooks/exhaustive-deps

  const file = preview?.file;
  const add = async () => {
    if (!file || !slug || adding) return;
    setAdding(true);
    const ok = await addFromBotFile({ ...file, computerUse }, agent, slug);
    setAdding(false);
    if (ok) onClose();
  };

  return (
    <Dialog
      open={!!slug}
      onClose={onClose}
      size="sm"
      className="w-[520px]"
      title={t('marketplace.bot')}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          {added && !adding
            ? <Button variant="primary" onClick={() => { openBot(added.id); onClose(); }}>{t('ctx.open')}</Button>
            : <Button variant="primary" disabled={!file} loading={adding} onClick={() => void add()}>{t('prefs.common.add')}</Button>}
        </>
      )}
    >
      <div className="min-h-[220px]">
        {preview ? <BotFilePreview preview={preview} agent={agent} onAgent={setAgent} computerUse={computerUse} onComputerUse={setComputerUse} face={(face) => <BotTile slug={slug ?? ''} color={preview.file?.look.color ?? ''}>{face}</BotTile>} /> : null}
      </div>
    </Dialog>
  );
}

/** the bot's face on its gradient */
function BotTile({ slug, color, children }: { slug: string; color: string; children: ReactNode }) {
  const look = useBotLook(slug, color);
  return <Art seed={slug} look={look} tile>{children}</Art>;
}
