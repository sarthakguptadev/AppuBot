/** What an approval request says, on any client: "<bot> wants to run a command" and the tool's arguments. */
import type { PermissionRequest } from '@appubot/protocol';
import { basename, joinList } from './format';
import { t } from './i18n';
import { bridgeTool, rawPath, rawToolWords } from './toolText';
import { appsOfCall } from './workTrail';

const lowerFirst = (s: string) => (s ? s.charAt(0).toLowerCase() + s.slice(1) : s);
const upperFirst = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** "use Gmail", "use one of your apps", "use a tool" for a tool known only by its raw id; undefined for any other title. */
function rawToolAction(title: string, rawInput: unknown): string | undefined {
  const bridge = bridgeTool(title);
  if (!bridge && !rawToolWords(title)) return undefined;
  if (bridge !== 'apps_execute') return t('shared.approval.useTool');
  const apps = appsOfCall({ rawInput });
  return apps.length ? t('shared.approval.useApp', { app: joinList(apps) }) : t('shared.approval.useAnApp');
}

/**
 * A request's title as a person reads it (its notification, the row that needs you): a tool's raw id
 * (`mcp__appubot__apps_execute`, `mcp.appubot.mac_files_get`, `mcp__linear__create_issue`) in words ("Use Gmail",
 * "Use a tool"); any other title as it is.
 */
export function approvalTitle(title: string, rawInput?: unknown): string {
  const action = rawToolAction(title, rawInput);
  return action ? upperFirst(action) : title;
}

type Asked = Pick<PermissionRequest, 'kind' | 'title' | 'content' | 'rawInput' | 'purchase' | 'device'>;

/** The end of "<bot> wants to …": "run a command", "run a command on Studio", "edit invoice.ts", "use your computer (click …)". */
export function wantsTo(req: Asked): string {
  const { device } = req;
  if (!device) return doing(req);
  const end = ` on ${device}`;
  const title = req.title.endsWith(end) ? req.title.slice(0, -end.length) : req.title;
  if (req.kind === 'computer' && !req.purchase) return t('shared.approval.computerOn', { device, action: lowerFirst(title) });
  return t('shared.approval.on', { device, action: doing({ ...req, title }) });
}

function doing(req: Asked): string {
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
    default: return req.title === 'Ask you' ? t('shared.approval.ask') : rawToolAction(req.title, req.rawInput) ?? (lowerFirst(req.title) || t('shared.approval.something'));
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
