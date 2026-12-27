// The Dashboard with no cards yet, in the middle of the page: a drawing of what goes on it (a chart, a number, a note),
// and a button that opens the chat of the bot last open with a request in the message box, left for the person to send.
import { ArtCard, EmptyPage } from '../../components/layout/EmptyPage';
import { Button } from '../../components/ui';
import { Plus } from '../../components/ui/icons';
import { openBot } from '../../lib/actions';
import { native } from '../../lib/native';
import { getState, isSideView, ui, useStore } from '../../lib/store';
import { useT } from '../../lib/i18n';
import { drafts } from '../chat/attachments';
import { TemplatePicks } from './TemplatePicks';

/** opens a bot's chat with `text` in the message box after what's already typed there (once, however often it's asked) */
export function draftTo(botId: string, text: string): void {
  openBot(botId);
  const thread = getState().selectedThreadId;
  const key = thread ? `thread:${thread}` : `bot:${botId}`;
  const typed = (drafts.get(key) ?? '').trimEnd();
  if (typed.endsWith(text)) return;
  drafts.set(key, typed ? `${typed}\n\n${text}` : text);
}

/** opens the bot's chat with `draft` left in its box; with no bot, New bot. The Dashboard's own window has no chat in it: the main window comes forward with it */
export function askFor(botId: string | undefined, draft: string): void {
  if (!botId) { if (isSideView()) native().openInApp({ newBot: true }); else ui.openModal({ kind: 'new-bot' }); return; }
  if (isSideView()) native().openInApp({ botId }); else draftTo(botId, draft);
}
/** the bot a new board is asked of: the one last open */
export const useBoardBot = () => useStore((s) => s.bots.find((b) => b.id === s.selectedBotId) ?? s.bots[0]);

export function DashboardStart() {
  const t = useT();
  const bot = useBoardBot();
  const ask = () => askFor(bot?.id, t('dashboard.start.draft'));
  return (
    <EmptyPage art={<Drawing />} title={t('dashboard.start.title')} line={t('dashboard.empty')}>
      <Button variant="primary" size="xl" icon={bot ? undefined : Plus} onClick={ask} className="max-w-full">
        <span className="truncate leading-normal">{bot ? t('groups.ask', { name: bot.name }) : t('sidebar.newBot')}</span>
      </Button>
      <TemplatePicks onPick={(draft) => askFor(bot?.id, draft)} />
    </EmptyPage>
  );
}

const LINE = 'M0,66 C14,62 22,46 38,48 C54,50 60,64 76,58 C94,51 98,26 116,28 C132,30 138,42 154,36 C172,29 180,8 200,6';

/** three cards with shapes for words: the number between the chart and the note is only "123" */
function Drawing() {
  return (
    <>
      <ArtCard at="left"><i data-title /><b className="dash-art-number">123</b><i /></ArtCard>
      <ArtCard at="right"><i data-title /><i /><i /><i /><i /></ArtCard>
      <ArtCard at="middle">
        <i data-title />
        <svg viewBox="0 0 200 80" preserveAspectRatio="none" className="dash-art-chart">
          <defs>
            <linearGradient id="dash-art-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--empty-ink)" stopOpacity="0.32" /><stop offset="1" stopColor="var(--empty-ink)" stopOpacity="0" /></linearGradient>
          </defs>
          {[20, 40, 60].map((y) => <line key={y} className="dash-gridline" x1="0" x2="200" y1={y} y2={y} />)}
          <g className="dash-art-plot">
            <path d={`${LINE} L200,80 L0,80 Z`} fill="url(#dash-art-fill)" />
            <path d={LINE} className="dash-art-curve" />
          </g>
        </svg>
      </ArtCard>
    </>
  );
}
