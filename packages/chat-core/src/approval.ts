/** What an approval request says, on any client: "<bot> wants to run a command" and the tool's arguments. */
import type { PermissionRequest } from '@appubot/protocol';
import { basename } from './format';
import { t } from './i18n';
import { rawPath } from './toolText';

const lowerFirst = (s: string) => (s ? s.charAt(0).toLowerCase() + s.slice(1) : s);

/** The end of "<bot> wants to …": "run a command", "edit invoice.ts", "use your computer (click …)". */
export function wantsTo(req: Pick<PermissionRequest, 'kind' | 'title' | 'content' | 'rawInput' | 'purchase'>): string {
  // a press that spends money (the purchase gate): "press “Place order”"
  if (req.purchase) return t('shared.approval.purchase', { label: purchaseLabel(req) });
  const diff = req.content.find((c) => c.type === 'diff');
  const path = rawPath(req.rawInput) ?? (diff?.type === 'diff' ? diff.path : undefined);
  // "create invoice.ts" (`key`), or "create a file" (`key` + "File") when it names none
  const onFile = (key: string) => (path ? t(key, { name: basename(path) }) : t(`${key}File`));
  switch (req.kind) {
    case 'execute': return t('shared.approval.run');
    case 'edit': return onFile(diff?.type === 'diff' && diff.oldText === null ? 'shared.approval.create' : 'shared.approval.edit');
    case 'delete': return onFile('shared.approval.delete');
    case 'move': return onFile('shared.approval.move');
    case 'read': return onFile('shared.approval.read');
    case 'fetch': return t('shared.approval.fetch');
    case 'computer': return t('shared.approval.computer', { action: lowerFirst(req.title) });
    default: return req.title === 'Ask you' ? t('shared.approval.ask') : lowerFirst(req.title) || t('shared.approval.something');
  }
}

/** The control a purchase request would press ("Place order"): its `label`, else the request's title. */
export function purchaseLabel(req: Pick<PermissionRequest, 'title' | 'rawInput'>): string {
  const label = (req.rawInput as { label?: unknown } | undefined)?.label;
  return typeof label === 'string' && label.trim() ? label.trim() : req.title;
}

/** One argument value as text (lists of plain values joined, anything else as JSON). */
export function fieldText(v: unknown): string {
  if (typeof v === 'string') return v;
  if (Array.isArray(v) && v.every((x) => typeof x !== 'object')) return v.join(', ');
  return JSON.stringify(v);
}

/** Tool arguments as "name: value" rows rather than raw JSON. */
export function argumentRows(rawInput: unknown): { name: string; value: string }[] {
  const fields = Object.entries(rawInput && typeof rawInput === 'object' ? (rawInput as Record<string, unknown>) : {});
  return fields.map(([k, v]) => ({ name: k.replace(/_/g, ' '), value: fieldText(v) }));
}
