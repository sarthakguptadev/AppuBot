// Approval request docked on top of the composer: its rounded top
// continues the prompt pill. ⌘↵ allows once, Esc rejects.
// Adapted from Akeru Bot (MIT; see THIRD_PARTY_NOTICES.md).
import { motion } from 'motion/react';
import type { PermissionRequest } from '@appubot/protocol';
import { argumentRows, rawCommand, rawPath, wantsTo } from '@appubot/chat-core';
import { Check, CreditCard, ShieldCheck, ShieldQuestion, X } from '../../components/ui/icons';
import { Button, Icon, Kbd, cn, contextMenu, isDialogOpen } from '../../components/ui';
import { optimisticCall } from '../../lib/optimistic';
import { useHotkey } from '../../lib/hooks';
import { IS_MAC, shortcut } from '../../lib/platform';
import { DiffBlock } from './ToolDetails';
import { useApprovalOnScreen } from './approvalsOnScreen';
import { useT } from '../../lib/i18n';
import { Trans } from '../../lib/Trans';

const MONO = 'selectable max-h-32 overflow-auto rounded-card bg-code-bg px-3 py-2 font-mono text-note leading-[1.55] break-words whitespace-pre-wrap text-fg-2';

export function ApprovalPreview({ req }: { req: PermissionRequest }) {
  const command = rawCommand(req.rawInput);
  const diff = req.content.find((c) => c.type === 'diff');
  if (diff?.type === 'diff') return <DiffBlock path={diff.path} oldText={diff.oldText} newText={diff.newText} maxHeight={180} />;
  if (command) return <pre className={MONO}><span className="text-muted select-none">$ </span>{command}</pre>;
  const path = rawPath(req.rawInput);
  if (path) return <div className={MONO}>{path}</div>;
  const fields = argumentRows(req.rawInput);
  if (!fields.length) return null;
  // tool arguments as "name: value" lines rather than raw JSON
  return (
    <div className={cn(MONO, 'font-sans text-ui')}>
      {fields.map((f) => (
        <div key={f.name} className="flex gap-2">
          <span className="shrink-0 text-muted">{f.name}</span>
          <span className="min-w-0 text-fg-2">{f.value}</span>
        </div>
      ))}
    </div>
  );
}

/** `keys`: Enter allows and Escape refuses (off where those keys are the page's own) */
/** `from`: the chat the request comes from, when it isn't the one on screen */
export function ApprovalBar({ requests, botName, keys = true, from }: { requests: PermissionRequest[]; botName: string; keys?: boolean; from?: string }) {
  const t = useT();
  const req = requests[0]!;
  const allowOnce = req.options.find((o) => o.kind === 'allow_once') ?? req.options.find((o) => o.kind.startsWith('allow'));
  const allowAlways = req.options.find((o) => o.kind === 'allow_always');
  const reject = req.options.find((o) => o.kind === 'reject_once') ?? req.options.find((o) => o.kind.startsWith('reject'));
  useApprovalOnScreen();

  // the bar moves on the moment you answer (the next request, or away); a refused answer brings it back with an error
  const respond = (optionId: string) => {
    void optimisticCall('permissions.respond', { id: req.id, optionId }, [{ kind: 'remove', coll: 'pendingPermissions', id: req.id }], { errorTitle: t('chat.approval.sendFailed') });
  };

  useHotkey((e) => (e.metaKey || e.ctrlKey) && e.key === 'Enter' && !isDialogOpen(), () => { if (allowOnce) void respond(allowOnce.optionId); }, keys && !!allowOnce);
  useHotkey((e) => e.key === 'Escape' && !isDialogOpen(), () => { if (reject) void respond(reject.optionId); }, keys && !!reject);

  return (
    <motion.section
      key={req.id}
      role="alertdialog"
      aria-label={t('chat.approval.label')}
      // the bar's own answers, with their keys
      onContextMenu={contextMenu([
        ...(allowOnce ? [{ label: req.purchase ? t('shared.approval.confirmPurchase') : t('chat.approval.allowOnce'), icon: Check, ...(keys ? { shortcut: shortcut(IS_MAC ? '↵' : 'Enter') } : {}), onSelect: () => respond(allowOnce.optionId) }] : []),
        ...(allowAlways && !req.purchase ? [{ label: t('chat.approval.alwaysAllow'), icon: ShieldCheck, onSelect: () => respond(allowAlways.optionId) }] : []),
        ...(reject ? ['separator' as const, { label: t('chat.approval.reject'), icon: X, danger: true, ...(keys ? { shortcut: 'Esc' } : {}), onSelect: () => respond(reject.optionId) }] : []),
      ])}
      initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 4 }}
      transition={{ duration: 0.16, ease: 'easeOut' }}
      className="chat-approval squircle mb-1 w-full rounded-t-card rounded-b-md border border-b-transparent border-[color:var(--ab-surface-border)] bg-[var(--ab-composer)] px-4 pt-3 pb-2.5"
    >
      <div className="flex min-w-0 items-center gap-2 text-ui">
        <Icon icon={req.purchase ? CreditCard : ShieldQuestion} size={15} className="text-muted" />
        <p className="min-w-0 flex-1 truncate text-fg-2"><Trans k="chat.approval.wantsTo" params={{ name: <span className="font-medium text-fg">{botName}</span>, action: wantsTo(req) }} /></p>
        {from ? <span className="max-w-[40%] shrink-0 truncate text-muted" title={from}>{from}</span> : null}
        {requests.length > 1 ? <span className="shrink-0 text-muted tabular-nums">{t('chat.approval.position', { count: requests.length })}</span> : null}
      </div>
      {req.purchase ? null : <div className="mt-2"><ApprovalPreview req={req} /></div>}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {allowOnce ? (
          <Button size="sm" variant="primary" onClick={() => void respond(allowOnce.optionId)}>
            {req.purchase ? t('shared.approval.confirmPurchase') : t('chat.approval.allowOnce')}{keys ? <Kbd className="ms-0.5 h-4 bg-[color-mix(in_srgb,var(--ab-primary-fg)_16%,transparent)] text-[11px] text-primary-fg/80">{shortcut(IS_MAC ? '↵' : 'Enter')}</Kbd> : null}
          </Button>
        ) : null}
        {allowAlways && !req.purchase ? (
          <Button size="sm" variant="secondary" onClick={() => void respond(allowAlways.optionId)}>{t('chat.approval.alwaysAllow')}</Button>
        ) : null}
        {reject ? (
          <Button size="sm" variant="danger" onClick={() => void respond(reject.optionId)}>
            {t('chat.approval.reject')}{keys ? <Kbd className="ms-0.5 h-4 bg-transparent text-[11px] text-danger/80">Esc</Kbd> : null}
          </Button>
        ) : null}
      </div>
    </motion.section>
  );
}
