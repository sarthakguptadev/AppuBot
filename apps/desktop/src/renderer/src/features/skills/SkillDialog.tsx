import { useEffect, useState } from 'react';
import type { Skill } from '@appubot/protocol';
import { Trash2 } from '../../components/ui/icons';
import { Badge, Button, Dialog, Field, Input, MarkdownEditor, StatusOrb } from '../../components/ui';
import { call, confirm } from '../../lib/actions';
import { setState, upsertBy } from '../../lib/store';
import { skillKey } from './SkillsPanel';
import { t, useT } from '../../lib/i18n';

export const SKILL_NAME_RE = /^[a-z0-9][a-z0-9-]{1,40}$/;

/** a new skill's starting text, in the interface's language */
const template = (): string => t('skills.template');

/** View / edit a skill's SKILL.md (or write a new one). */
export function SkillDialog({ open, onClose, botId, name }: { open: boolean; onClose: () => void; botId: string; name?: string }) {
  const t = useT();
  const isNew = !name;
  const [skill, setSkill] = useState<Skill | null>(null);
  const [skillName, setSkillName] = useState('');
  const [description, setDescription] = useState('');
  const [body, setBody] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [touched, setTouched] = useState(false);
  /** what it held when it opened: anything else is an edit Cancel asks about */
  const [start, setStart] = useState({ name: '', description: '', body: '' });
  /** closing with edits not saved: the footer asks first */
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setTouched(false);
    setSaving(false);
    setAsking(false);
    setSkill(null);
    if (!name) {
      setSkillName('');
      setDescription('');
      setBody(template());
      setStart({ name: '', description: '', body: template() });
      setLoading(false);
      return;
    }
    setSkillName(name);
    setDescription('');
    setBody('');
    setStart({ name, description: '', body: '' });
    setLoading(true);
    void call('skills.get', { botId, name }, { errorTitle: t('skills.error.loadOne') }).then((k) => {
      if (!alive) return;
      setLoading(false);
      // a skill that couldn't be read is never shown as an empty one to edit (saving it would wipe it)
      if (!k) { onClose(); return; }
      setSkill(k);
      setDescription(k.description);
      setBody(k.body ?? '');
      setStart({ name, description: k.description, body: k.body ?? '' });
    });
    return () => { alive = false; };
  }, [open, botId, name]);

  const edited = !loading && (skillName !== start.name || description !== start.description || body !== start.body);
  const close = () => { if (edited && !saving) setAsking(true); else onClose(); };

  const trimmedName = skillName.trim();
  const nameValid = SKILL_NAME_RE.test(trimmedName);
  const showNameError = isNew && touched && trimmedName.length > 0 && !nameValid;
  const canSave = nameValid && body.trim().length > 0 && !loading;

  const save = async () => {
    setTouched(true);
    if (!canSave || saving) return;
    setSaving(true);
    const saved = await call(
      'skills.save',
      { botId, name: trimmedName, description: description.trim(), body },
      { errorTitle: t('skills.error.save'), success: isNew ? t('skills.created') : t('app.toast.skillSaved') },
    );
    setSaving(false);
    if (!saved) return;
    setState((s) => ({ skills: upsertBy(s.skills, saved, skillKey) }));
    onClose();
  };

  const remove = () => {
    if (!name) return;
    confirm({
      title: t('routines.delete.title', { name }),
      body: t('skills.delete.body'),
      confirmLabel: t('skills.delete.confirm'),
      danger: true,
      onConfirm: async () => {
        const res = await call('skills.delete', { botId, name }, { errorTitle: t('skills.error.delete') });
        if (!res) return;
        setState((s) => ({ skills: s.skills.filter((k) => !(k.name === name && (k.botId ?? '') === botId)) }));
        onClose();
      },
    });
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      size="lg"
      title={
        isNew ? t('skills.new') : (
          <span className="flex items-center gap-2">
            <span className="font-mono text-[18px]">{name}</span>
            {skill?.source === 'taught' ? <Badge tone="accent">{t('skills.source.taught')}</Badge> : skill?.source === 'bundled' ? <Badge>{t('skills.source.bundled')}</Badge> : skill?.marketplace ? <Badge tone="success">{t('marketplace.title')}</Badge> : null}
          </span>
        )
      }
      description={isNew ? t('skills.new.desc') : skill?.path ? <span className="font-mono text-note select-text">{skill.path}</span> : undefined}
      footer={asking ? (
        <>
          <span className="me-auto text-copy text-fg">{t('skills.discard.title')}</span>
          <Button variant="ghost" onClick={() => setAsking(false)}>{t('skills.discard.keep')}</Button>
          <Button variant="danger" data-autofocus onClick={onClose}>{t('skills.discard.confirm')}</Button>
        </>
      ) : (
        <>
          {!isNew && skill?.source !== 'bundled' ? (
            <Button variant="danger" icon={Trash2} onClick={remove} className="me-auto" disabled={loading}>{t('common.delete')}</Button>
          ) : null}
          <Button variant="ghost" onClick={close}>{t('common.cancel')}</Button>
          <Button variant="primary" loading={saving} disabled={!canSave} onClick={() => void save()}>
            {isNew ? t('skills.create') : t('routines.dialog.save')}
          </Button>
        </>
      )}
    >
      {loading ? (
        <div className="flex h-64 items-center justify-center"><StatusOrb loading state="working" size={28} /></div>
      ) : (
        <div className="flex flex-col gap-4">
          {isNew ? (
            <Field
              label={t('routines.dialog.name')}
              hint={showNameError
                ? <span className="text-danger">{t('skills.name.invalid')}</span>
                : t('skills.name.hint')}
            >
              <Input
                autoFocus
                data-autofocus
                value={skillName}
                onChange={(e) => setSkillName(e.target.value.toLowerCase().replace(/\s+/g, '-'))}
                onBlur={() => setTouched(true)}
                placeholder="file-monthly-invoices"
                className="font-mono text-copy"
                aria-invalid={showNameError}
                maxLength={41}
              />
            </Field>
          ) : null}
          <Field label={t('skills.description')} hint={t('skills.description.hint')}>
            <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t('skills.description.placeholder')} />
          </Field>
          <MarkdownEditor
            value={body}
            onChange={setBody}
            label="SKILL.md"
            ariaLabel="SKILL.md"
            className="max-h-[480px] min-h-[320px]"
          />
        </div>
      )}
    </Dialog>
  );
}
