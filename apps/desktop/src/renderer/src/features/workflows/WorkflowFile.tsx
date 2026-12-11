// Export and import (chat-core workflowFile.ts). Export saves the workflow as one file wherever the person picks, or
// says in one line why it can't (something that looks like a secret, naming each step and field; too large). Import
// reads a file the person picks and shows the import dialog: the file's name, that the copy starts paused, and each
// bot the file names with the bot here to use (matched by name, else Choose later). A file that can't be used says
// why in one line: not a workflow file, damaged, or from a newer app (with the version and the unknown steps).
import { useState } from 'react';
import type { Bot, Workflow } from '@appubot/protocol';
import { decodeWorkflowFile, encodeWorkflowFile, matchBots, workflowFromFile, type WorkflowExportProblem, type WorkflowFile, type WorkflowImportProblem } from '@appubot/chat-core';
import { Button, Dialog, FIELD_LABEL, Select } from '../../components/ui';
import { browserSave } from '../cloud/remoteFiles';
import { native } from '../../lib/native';
import { pushToast } from '../../lib/store';
import { t as tr, useT } from '../../lib/i18n';
import { createWorkflow } from './workflowsClient';

type T = ReturnType<typeof useT>;
const appVersion = (): string => native().version;

export function exportProblemText(t: T, p: WorkflowExportProblem): string {
  if (p.kind === 'too-large') return t('workflows.file.tooLarge');
  const fields = p.fields.map((f) => (f.node ? `${f.step} (${f.field})` : f.field)).join(', ');
  return t('workflows.file.secret', { fields });
}

export function importProblemText(t: T, p: WorkflowImportProblem): string {
  if (p.kind === 'not-file') return t('workflows.file.notFile');
  if (p.kind === 'invalid') return t('workflows.file.damaged');
  const head = p.minAppVersion ? t('workflows.file.newer', { version: p.minAppVersion }) : t('workflows.file.newerAny');
  return p.steps.length ? `${head} ${t('workflows.file.unknownSteps', { steps: p.steps.join(', ') })}` : head;
}

/** saves the workflow as a file (the system asks where), or says in one line why it can't */
export function exportWorkflow(w: Workflow, bots: readonly Pick<Bot, 'id' | 'name'>[]): void {
  try {
    const names = new Map(bots.map((b) => [b.id, b.name]));
    const out = encodeWorkflowFile(w, { appVersion: appVersion(), botName: (id) => names.get(id) });
    if (!out.ok) { pushToast({ title: exportProblemText(tr, out.problem), level: 'error' }); return; }
    browserSave(new TextEncoder().encode(out.text), out.name, 'application/json');
  } catch {
    pushToast({ title: tr('workflows.file.exportFailed'), level: 'error' });
  }
}

/** asks for a file, reads it, and gives back what's in it (or says in one line why it can't be used) */
export function pickWorkflowFile(onFile: (file: WorkflowFile) => void): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.onchange = () => {
    const f = input.files?.[0];
    if (!f) return;
    f.text().then((text) => {
      const r = decodeWorkflowFile(text, appVersion());
      if (r.ok) onFile(r.file);
      else pushToast({ title: importProblemText(tr, r.problem), level: 'error' });
    }, () => pushToast({ title: tr('workflows.file.importFailed'), level: 'error' }));
  };
  input.click();
}

export function ImportDialog({ file, bots, onClose, onImported }: { file: WorkflowFile; bots: readonly Pick<Bot, 'id' | 'name'>[]; onClose: () => void; onImported: (w: Workflow) => void }) {
  const t = useT();
  const [choices, setChoices] = useState<Record<string, string>>(() => matchBots(file, bots));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refs = Object.entries(file.bots);
  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      const w = await createWorkflow({ ...workflowFromFile(file, choices), enabled: false });
      if (w) { onImported(w); onClose(); } else setError(t('workflows.file.importFailed'));
    } catch {
      setError(t('workflows.file.importFailed'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      size="sm"
      title={t('workflows.file.importTitle', { name: file.name })}
      description={t('workflows.file.paused')}
      footer={(
        <>
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void confirm()}>{t('workflows.file.import')}</Button>
        </>
      )}
    >
      <div className="flex flex-col gap-4">
        {refs.length ? (
          <section className="flex flex-col gap-2">
            <h3 className={FIELD_LABEL}>{t('workflows.file.bots')}</h3>
            {refs.map(([key, ref]) => (
              <div key={key} className="flex items-center gap-3">
                <span className="min-w-0 flex-1 truncate text-copy text-fg">{ref.name}</span>
                <Select
                  aria-label={ref.name}
                  className="w-[180px] shrink-0"
                  value={choices[key] ?? ''}
                  onChange={(e) => setChoices((c) => ({ ...c, [key]: e.target.value }))}
                >
                  <option value="">{t('workflows.file.later')}</option>
                  {bots.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </Select>
              </div>
            ))}
          </section>
        ) : null}
        {error ? <p role="alert" className="text-note text-danger">{error}</p> : null}
      </div>
    </Dialog>
  );
}
