// New / edit folder (the sidebar's + › New folder, a folder's menu, a row's Move to folder › New folder…): its name
// and what is in it, a checklist of the bots and the groups like the group editor's. A new folder needs one pick to
// be made; editing one may empty it — the folder then stays, empty, until its menu removes it (folders.ts).
import { useEffect, useState, type FormEvent } from 'react';
import { FOLDER_NAME_MAX } from '@appubot/protocol';
import { BotAvatar, Button, CardSection, Dialog, FIELD_HINT, Switch, TitleTag, cn } from '../../components/ui';
import { GroupTile } from '../../components/layout/Sidebar';
import { useStore } from '../../lib/store';
import { useT } from '../../lib/i18n';
import { saveFolder } from './folders';

export function FolderDialog({ modal, onClose }: { modal: { name?: string; withBotId?: string; withGroupId?: string } | null; onClose: () => void }) {
  const t = useT();
  const bots = useStore((s) => s.bots);
  const groups = useStore((s) => (s.groupsSupported ? s.groups : []));
  const [name, setName] = useState('');
  const [botIds, setBotIds] = useState<ReadonlySet<string>>(new Set());
  const [groupIds, setGroupIds] = useState<ReadonlySet<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const editing = modal?.name;
  useEffect(() => {
    if (!modal) return;
    setName(modal.name ?? '');
    setBotIds(new Set(modal.name !== undefined ? bots.filter((b) => b.folder === modal.name).map((b) => b.id) : modal.withBotId ? [modal.withBotId] : []));
    setGroupIds(new Set(modal.name !== undefined ? groups.filter((g) => g.folder === modal.name).map((g) => g.id) : modal.withGroupId ? [modal.withGroupId] : []));
  }, [modal]); // eslint-disable-line react-hooks/exhaustive-deps
  const flip = (set: ReadonlySet<string>, id: string): ReadonlySet<string> => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  };
  const picked = botIds.size + groupIds.size;
  // a new folder needs a first member; editing one may empty it (it stays, empty, until removed from its menu)
  const ready = !!name.trim() && (editing !== undefined || picked > 0);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setSaving(true);
    await saveFolder(editing, name.replace(/\s+/g, ' ').trim(), botIds, groupIds);
    setSaving(false);
    onClose();
  };
  const row = 'flex cursor-default items-center gap-3 px-4 py-2.5 hover:bg-fg/[.025]';
  return (
    <Dialog
      open={!!modal}
      onClose={onClose}
      size="md"
      title={editing !== undefined ? t('folders.edit') : t('folders.new')}
      description={t('folders.desc')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" type="submit" form="folder-editor" loading={saving} disabled={!ready}>{editing !== undefined ? t('folders.save') : t('folders.make')}</Button>
        </>
      }
    >
      <form id="folder-editor" onSubmit={(e) => void submit(e)} className="flex flex-col gap-5">
        <CardSection title={t('folders.name')}>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('folders.namePlaceholder')}
            aria-label={t('folders.name')}
            autoFocus
            data-autofocus
            maxLength={FOLDER_NAME_MAX}
            className="block w-full bg-transparent px-4 py-3 text-copy text-fg outline-none placeholder:text-muted/60"
          />
        </CardSection>
        <CardSection title={t('folders.inside')} action={<span className="text-note text-muted tabular-nums">{t('folders.count', { picked, total: bots.length + groups.length })}</span>}>
          {bots.map((b) => (
            <div key={b.id} onClick={() => setBotIds((s) => flip(s, b.id))} className={row}>
              <BotAvatar bot={b} size={26} still />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex min-w-0 items-center gap-1.5 text-copy font-medium text-fg">
                  <span className="truncate">{b.name}</span>
                  {b.title ? <TitleTag title={b.title} /> : null}
                </span>
                {b.folder && b.folder !== editing ? <span className="truncate text-note text-muted">{t('folders.inOther', { name: b.folder })}</span> : null}
              </span>
              <span onClick={(e) => e.stopPropagation()}><Switch checked={botIds.has(b.id)} onChange={() => setBotIds((s) => flip(s, b.id))} label={t('folders.put', { name: b.name })} /></span>
            </div>
          ))}
          {groups.map((g) => (
            <div key={g.id} onClick={() => setGroupIds((s) => flip(s, g.id))} className={row}>
              <span className="grid size-[26px] shrink-0 place-items-center"><GroupTile members={g.botIds.map((id) => bots.find((b) => b.id === id)).filter((b): b is NonNullable<typeof b> => !!b)} size={26} /></span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-copy font-medium text-fg">{g.name}</span>
                {g.folder && g.folder !== editing ? <span className="truncate text-note text-muted">{t('folders.inOther', { name: g.folder })}</span> : null}
              </span>
              <span onClick={(e) => e.stopPropagation()}><Switch checked={groupIds.has(g.id)} onChange={() => setGroupIds((s) => flip(s, g.id))} label={t('folders.put', { name: g.name })} /></span>
            </div>
          ))}
          {!bots.length && !groups.length ? <div className={cn('px-4 py-3', FIELD_HINT)}>{t('sidebar.noBots')}</div> : null}
        </CardSection>
      </form>
    </Dialog>
  );
}
