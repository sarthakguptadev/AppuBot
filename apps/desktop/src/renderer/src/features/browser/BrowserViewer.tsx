import { useEffect } from 'react';
import { controlNote, controlPill } from '@appubot/chat-core';
import type { ScreenControl } from '@appubot/protocol';
import { Spinner } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { ScreenViewerBody, ScreenViewerShell } from '../cloud/ScreenViewerShell';
import { Doing, InputLayer, isPage } from './BrowserPanel';
import { closeBrowserViewer, handBackBrowser, openBrowserViewer, takeBrowser, useBrowser, useBrowserViewer, watchBrowser } from './browserSession';

/*
 * A bot's own browser filling the window: the computer screen's full-page viewer (`ScreenViewerShell`), grown out of
 * the Browser tab's picture. Watching / Take control under the page; while this window has control the page takes its
 * pointer, wheel and keys and the bot's steps wait. Leaving (✕, or Esc while watching) gives control back to the bot.
 * It closes by itself when the browser has no page left to show.
 */

/** dev: \`?browserview=1\` opens the selected bot's browser full page in the mock */
const PREVIEW = import.meta.env.VITE_APPUBOT_MOCK === '1' && typeof location !== 'undefined' && new URLSearchParams(location.search).has('browserview');

/** Closes it, handing the browser back to its bot if the person had it. */
function close(): void {
  const { botId } = useBrowserViewer.getState();
  if (botId && useBrowser.getState().view?.mine) void handBackBrowser(botId);
  closeBrowserViewer();
}

export function BrowserViewer() {
  const t = useT();
  const open = useBrowserViewer((s) => s.open);
  const botId = useBrowserViewer((s) => s.botId);
  const from = useBrowserViewer((s) => s.from);
  const bot = useStore((s) => s.bots.find((b) => b.id === botId));
  const view = useBrowser((s) => (s.botId === botId ? s.view : undefined));
  const page = view?.state === 'on' && isPage(view.tabs.find((x) => x.active)?.url);

  useEffect(() => {
    if (!PREVIEW) return;
    const id = setTimeout(() => { const b = useStore.getState().selectedBotId; if (b) openBrowserViewer(b); }, 400);
    return () => clearTimeout(id);
  }, []);
  useEffect(() => { if (open && botId) void watchBrowser(botId); }, [open, botId]);
  useEffect(() => { if (open && view && !page) closeBrowserViewer(); }, [open, view, page]);

  return (
    <ScreenViewerShell open={open && !!bot} onClose={close} from={from} label={bot ? t('browser.pageAria', { bot: bot.name }) : ''}>
      {bot ? <Page botId={bot.id} label={t('browser.pageAria', { bot: bot.name })} /> : null}
    </ScreenViewerShell>
  );
}

function Page({ botId, label }: { botId: string; label: string }) {
  const view = useBrowser((s) => (s.botId === botId ? s.view : undefined));
  const frame = useBrowser((s) => (s.botId === botId ? s.frame : undefined));
  const mine = !!view?.control && !!view.mine;
  const live = !!frame;

  // Esc closes it, unless you're in control: then the key is the page's (✕ still works)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || useBrowser.getState().view?.mine) return;
      e.preventDefault();
      e.stopPropagation();
      closeBrowserViewer();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // the browser's control has no idle countdown: the bot's steps wait while it's held
  const control: ScreenControl | null = view?.control
    ? { id: botId, name: view.control.name, via: 'browser', since: view.control.since, expiresAt: Number.MAX_SAFE_INTEGER, left: Number.MAX_SAFE_INTEGER }
    : null;
  const pill = controlPill({ control, mine, canControl: live, now: Date.now() });

  return (
    <ScreenViewerBody
      botId={botId}
      onClose={close}
      fb={frame ? { w: frame.width, h: frame.height } : undefined}
      boxClassName={live ? 'bg-white' : 'bg-white/[0.04]'}
      surface={live ? <img src={frame.src} alt="" draggable={false} className="pointer-events-none absolute inset-0 size-full select-none object-cover object-top" /> : null}
      overlay={live ? (
        <>
          {mine ? <InputLayer botId={botId} label={label} /> : null}
          {view?.busy && view.last && !view.control ? <Doing text={view.last} /> : null}
        </>
      ) : (
        <div className="absolute inset-0 flex items-center justify-center" role="status"><Spinner size={18} /></div>
      )}
      control={live ? { pill, onAction: () => void (pill.action?.kind === 'give' ? handBackBrowser(botId) : takeBrowser(botId)), note: controlNote(pill) ?? undefined } : null}
    />
  );
}
