// The chat page with no bots yet: a bot and a chat with it, drawn, and New bot.
import { ArtCard, ArtFace, EmptyPage } from '../../components/layout/EmptyPage';
import { Button } from '../../components/ui';
import { Plus } from '../../components/ui/icons';
import { useT } from '../../lib/i18n';
import { ui } from '../../lib/store';
import './firstBot.css';

export function FirstBot() {
  const t = useT();
  return (
    <EmptyPage art={<Drawing />} title={t('chat.firstBot.title')} line={t('chat.firstBot.body')}>
      <Button variant="primary" size="xl" icon={Plus} onClick={() => ui.openModal({ kind: 'new-bot' })} className="max-w-full">
        <span className="truncate leading-normal">{t('chat.firstBot.new')}</span>
      </Button>
    </EmptyPage>
  );
}

/** a bot, a chat with it, and what it remembers */
function Drawing() {
  return (
    <>
      <ArtCard at="left"><i data-title /><ArtFace ink="var(--page-fg)" className="first-art-bot" /></ArtCard>
      <ArtCard at="right"><i data-title /><i /><i /><i /><i /></ArtCard>
      <ArtCard at="middle">
        <div className="first-art-row"><ArtFace className="first-art-face" /><div className="first-art-said"><i /><i /></div></div>
        <div className="first-art-row" data-mine><div className="first-art-said"><i /></div></div>
        <div className="first-art-row"><ArtFace className="first-art-face" /><div className="first-art-said"><b /><b /><b /></div></div>
      </ArtCard>
    </>
  );
}
