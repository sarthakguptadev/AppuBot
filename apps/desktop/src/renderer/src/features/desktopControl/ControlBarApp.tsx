// The page of the bar shown while a bot on another of the person's computers uses this one (`?view=controlbar`,
// electron/controlBar.ts; core services/desktopControl.ts): which bot, doing what, and Stop. It talks to this
// computer's own gateway only, never the store the main window keeps, so it changes nothing of that window's.
import { useEffect, useState } from 'react';
import { BOT_COLORS, type BotShape, type MacControlStatus } from '@appubot/protocol';
import { BotAvatar, Button, cn } from '../../components/ui';
import { Stop } from '../../components/ui/icons';
import { initGateway } from '../../lib/gateway';
import { native } from '../../lib/native';
import { t, useT } from '../../lib/i18n';
import s from './ControlBar.module.css';

export function ControlBarApp() {
  const tr = useT();
  const [control, setControl] = useState<MacControlStatus | null>(null);
  const [stopping, setStopping] = useState(false);

  useEffect(() => {
    document.documentElement.dataset.view = 'controlbar';
    document.title = t('controlBar.title');
    const api = native();
    void api.getNativeTheme().then((d) => document.documentElement.classList.toggle('dark', d)).catch(() => undefined);
    return api.onNativeTheme((d) => document.documentElement.classList.toggle('dark', d));
  }, []);

  useEffect(() => {
    let offs: (() => void)[] = [];
    let alive = true;
    void initGateway().then((g) => {
      if (!alive) return;
      const read = () => void g.call('macLink.status', {}).then((m) => setControl(m.control ?? null)).catch(() => undefined);
      offs = [
        g.onAny((event, payload) => { if (event === 'macLink.control') setControl(payload as MacControlStatus); }),
        g.onState((s) => { if (s === 'connected') read(); }),
      ];
      if (g.state === 'connected') read();
      else if (g.state === 'idle' || g.state === 'closed') g.connect();
    });
    return () => { alive = false; for (const off of offs) off(); };
  }, []);

  const a = control?.active;
  if (!a) return null;
  const stop = () => {
    setStopping(true);
    void initGateway().then((g) => g.call('macLink.stopControl', {})).then((m) => setControl(m.control ?? null)).catch(() => undefined).finally(() => setStopping(false));
  };

  return (
    <div className={s.stage}>
      <div role="status" aria-label={tr('controlBar.using', { bot: a.botName, computer: a.computer })} className={cn(s.bar, 'ab-pill')}>
        <BotAvatar shape={(a.botShape as BotShape | undefined) ?? 'circle'} color={a.botColor ?? BOT_COLORS[1]} size={24} mood={a.busy ? 'tool' : undefined} />
        <span className="flex min-w-0 flex-1 items-baseline gap-2">
          <span className="shrink-0 text-copy font-medium tracking-ui" title={a.computer}>{a.botName}</span>
          <span className={cn('min-w-0 truncate text-ui text-muted', a.kind === 'run' && 'font-mono text-note')} title={a.what}>{a.what}</span>
        </span>
        <Button size="xs" variant="danger" icon={Stop} loading={stopping} onClick={stop}>{tr('controlBar.stop')}</Button>
      </div>
    </div>
  );
}
