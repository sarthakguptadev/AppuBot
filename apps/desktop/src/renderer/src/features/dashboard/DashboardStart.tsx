// The Dashboard with no cards yet, in the middle of the page: a drawing of what goes on it (a chart, a number, a note),
// and a button that opens the chat of the bot last open with a request in the message box, left for the person to send.
import { Button } from '../../components/ui';
import { Plus } from '../../components/ui/icons';
import { openBot } from '../../lib/actions';
import { native } from '../../lib/native';
import { getState, isSideView, ui, useStore } from '../../lib/store';
import { useT } from '../../lib/i18n';
import { drafts } from '../chat/attachments';

/** opens a bot's chat with `text` in the message box after what's already typed there (once, however often it's asked) */
export function draftTo(botId: string, text: string): void {
  openBot(botId);
  const thread = getState().selectedThreadId;
  const key = thread ? `thread:${thread}` : `bot:${botId}`;
  const typed = (drafts.get(key) ?? '').trimEnd();
  if (typed.endsWith(text)) return;
  drafts.set(key, typed ? `${typed}\n\n${text}` : text);
}

export function DashboardStart() {
  const t = useT();
  const bot = useStore((s) => s.bots.find((b) => b.id === s.selectedBotId) ?? s.bots[0]);
  // the Dashboard's own window has no chat in it: the main window comes forward with the bot's chat, or a new bot
  const ask = () => {
    if (!bot) { if (isSideView()) native().openInApp({ newBot: true }); else ui.openModal({ kind: 'new-bot' }); return; }
    if (isSideView()) native().openInApp({ botId: bot.id }); else draftTo(bot.id, t('dashboard.start.draft'));
  };
  return (
    <div className="dash-start">
      <Drawing />
      <div className="dash-start-text">
        <h2 className="dash-start-title">{t('dashboard.start.title')}</h2>
        <p className="dash-start-line">{t('dashboard.empty')}</p>
      </div>
      <Button variant="primary" size="xl" icon={bot ? undefined : Plus} onClick={ask} className="max-w-full">
        <span className="truncate leading-normal">{bot ? t('groups.ask', { name: bot.name }) : t('sidebar.newBot')}</span>
      </Button>
    </div>
  );
}

const LINE = 'M0,66 C14,62 22,46 38,48 C54,50 60,64 76,58 C94,51 98,26 116,28 C132,30 138,42 154,36 C172,29 180,8 200,6';

/** three cards with shapes for words: the number between the chart and the note is only "123" */
function Drawing() {
  return (
    <div className="dash-start-art" dir="ltr" aria-hidden>
      <div className="dash-start-tile" data-tile="number"><i data-title /><b>123</b><i /></div>
      <div className="dash-start-tile" data-tile="note"><i data-title /><i /><i /><i /><i /></div>
      <div className="dash-start-tile" data-tile="chart">
        <i data-title />
        <svg viewBox="0 0 200 80" preserveAspectRatio="none">
          <defs>
            <linearGradient id="dash-start-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--dash-start-ink)" stopOpacity="0.32" /><stop offset="1" stopColor="var(--dash-start-ink)" stopOpacity="0" /></linearGradient>
          </defs>
          {[20, 40, 60].map((y) => <line key={y} className="dash-gridline" x1="0" x2="200" y1={y} y2={y} />)}
          <g className="dash-start-plot">
            <path d={`${LINE} L200,80 L0,80 Z`} fill="url(#dash-start-fill)" />
            <path d={LINE} className="dash-start-curve" />
          </g>
        </svg>
      </div>
    </div>
  );
}
