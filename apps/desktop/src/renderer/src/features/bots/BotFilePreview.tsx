/**
 * What a bot from a file does, before Add (a Marketplace bot's sheet, BotSheet): its look, name, author and what
 * it does, then the rows of a bot's side panel: the model it will run on (the person's own, the file's suggestion only
 * where they have it), Ask for permissions whatever the file says, computer use, the apps it works with, and its
 * routines (paused until turned on) and skills.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { offersFastMode, type AppToolkit } from '@appubot/protocol';
import { cronToHuman, type BotFileAgent } from '@appubot/chat-core';
import { AlertCircle } from '../../components/ui/icons';
import { BotAvatar, Button, EmptyState, SettingsCard, StatusOrb, Switch } from '../../components/ui';
import { rpc } from '../../lib/gateway';
import { useT } from '../../lib/i18n';
import { COMPUTER_USE } from '../../lib/platform';
import { useStore } from '../../lib/store';
import { AppLogoStack } from '../apps/AppRow';
import { ModelPicker } from '../providers/ModelPicker';
import { ROW_PICKER, Row } from './BotPanel';
import type { BotFilePreviewState } from './botFileActions';

/** The apps' names and logos, from the computer's catalogue (the ids alone until it answers). */
function useToolkits(slugs: readonly string[]): Pick<AppToolkit, 'slug' | 'name' | 'logo'>[] {
  const key = slugs.join(',');
  const [found, setFound] = useState<Pick<AppToolkit, 'slug' | 'name' | 'logo'>[]>([]);
  useEffect(() => {
    if (!slugs.length) return;
    let live = true;
    rpc('apps.catalog', { slugs: [...slugs], limit: 50 }).then((r) => { if (live) setFound(r.toolkits); }, () => undefined);
    return () => { live = false; };
  }, [key]);
  return slugs.map((s) => found.find((t) => t.slug === s) ?? { slug: s, name: s.charAt(0).toUpperCase() + s.slice(1) });
}

export function BotFilePreview({ preview, agent, onAgent, computerUse, onComputerUse, onRetry, face }: {
  preview: BotFilePreviewState;
  /** fetch a directory bot that couldn't be fetched again */
  onRetry?: () => void;
  agent: BotFileAgent;
  onAgent: (a: BotFileAgent) => void;
  computerUse: boolean;
  onComputerUse: (on: boolean) => void;
  /** sets the bot's face (drawn smaller then) on a picture of its own (the Marketplace's gradient) */
  face?: (face: ReactNode) => ReactNode;
}) {
  const t = useT();
  const defaultProviderId = useStore((s) => s.settings?.defaultProviderId ?? 'claude-code');
  const defaultModelId = useStore((s) => s.settings?.defaultModelId ?? '');
  const file = preview.file;
  const toolkits = useToolkits(file?.apps.map((a) => a.id) ?? []);

  if (preview.error) {
    return (
      <EmptyState
        icon={AlertCircle} title={preview.error} className="h-full"
        action={onRetry ? <Button size="sm" variant="secondary" onClick={onRetry}>{t('chat.failure.retry')}</Button> : undefined}
      />
    );
  }
  if (!file) return <div className="flex h-full items-center justify-center"><StatusOrb loading state="working" size={28} /></div>;

  const look = file.look;
  const size = face ? 36 : 56;
  const avatar = look.character ? <BotAvatar figure={look.character} color={look.color} accessory={look.accessory ?? null} size={size} /> : <BotAvatar shape={look.shape} color={look.color} accessory={look.accessory ?? null} size={size} />;
  return (
    <div className="flex flex-col gap-3 pb-1">
      <div className="flex items-center gap-3.5 px-0.5 pt-1 pb-1">
        {face ? face(avatar) : avatar}
        <div className="min-w-0 flex-1">
          <div dir="auto" className="truncate text-title font-semibold tracking-ui text-fg">{file.name}</div>
          {file.author ? <div dir="auto" className="truncate text-ui text-muted">{t('bots.preview.by', { name: file.author.name })}</div> : null}
        </div>
      </div>
      {file.description || file.about ? (
        <div dir="auto" className="selectable flex flex-col gap-1.5 px-0.5 text-copy">
          {file.description ? <p className="text-fg">{file.description}</p> : null}
          {file.about ? <p className="whitespace-pre-line text-muted">{file.about}</p> : null}
        </div>
      ) : null}

      <SettingsCard className="@container shrink-0">
        <Row label={t('bots.panel.model')}>
          <ModelPicker
            context="bot"
            variant="chrome"
            side="bottom"
            align="end"
            className={ROW_PICKER}
            providerId={agent.providerId}
            modelId={agent.modelId}
            effort={agent.effort ?? ''}
            fastAvailable={offersFastMode(agent.providerId)}
            onChange={(n) => {
              if (n.providerId && n.providerId !== agent.providerId) onAgent({ providerId: n.providerId, modelId: n.modelId ?? (n.providerId === defaultProviderId ? defaultModelId : '') });
              else if (n.modelId !== undefined) onAgent({ ...agent, modelId: n.modelId, effort: n.effort ?? agent.effort });
              else if (n.effort !== undefined) onAgent({ ...agent, effort: n.effort });
            }}
          />
        </Row>
        <Row label={t('bots.panel.permissions')}>
          <span className="text-ui text-muted">{t('shared.mode.ask')}</span>
        </Row>
        {COMPUTER_USE ? (
          <Row label={t('bots.panel.computerUse')}>
            <Switch checked={computerUse} onChange={onComputerUse} label={t('bots.panel.computerUse')} />
          </Row>
        ) : null}
        {toolkits.length ? (
          <Row label={t('bots.panel.apps')}>
            <span className="min-w-0 truncate text-ui text-muted">{toolkits.map((a) => a.name).join(', ')}</span>
            <AppLogoStack toolkits={toolkits} ring="var(--ab-surface)" />
          </Row>
        ) : null}
      </SettingsCard>

      {file.routines.length ? (
        <section className="flex flex-col gap-2">
          <h3 className="px-0.5 text-ui font-medium tracking-ui text-fg">{t('cloud.welcome.part.routines')}</h3>
          <SettingsCard className="shrink-0">
            {file.routines.map((r, i) => (
              <Row key={i} label={r.name}>
                <span className="min-w-0 truncate text-ui text-muted">{cronToHuman(r.schedule)}</span>
                <span className="ab-pill shrink-0 rounded-full bg-surface-2 px-2 py-0.5 text-note font-medium text-muted">{t('prefs.computer.paused')}</span>
              </Row>
            ))}
          </SettingsCard>
        </section>
      ) : null}

      {file.skills.length ? (
        <section className="flex flex-col gap-2">
          <h3 className="px-0.5 text-ui font-medium tracking-ui text-fg">{t('cloud.welcome.part.skills')}</h3>
          <SettingsCard className="shrink-0">
            {file.skills.map((s, i) => (
              <Row key={i} label={s.name}>
                {s.description ? <span className="min-w-0 truncate text-ui text-muted">{s.description}</span> : null}
              </Row>
            ))}
          </SettingsCard>
        </section>
      ) : null}
    </div>
  );
}
