// The answer fields' rows: the written form (a field a line) as rows of name, type and choices, and back. A text that
// rows can't hold (a line with no valid type) has no rows, so it is edited as text.
import type { WorkflowFieldType } from '@appubot/protocol';
import { parseFieldsText } from '@appubot/chat-core';

export interface AnswerRow { name: string; type: WorkflowFieldType; labels: string; optional: boolean }

const splitLabels = (text: string): string[] => text.replace(/^one of\s+/i, '').split(text.includes('|') ? '|' : ',').map((l) => l.replace(/[;\n]/g, ' ').trim().replace(/^["']|["']$/g, '')).filter(Boolean);
const labelsText = (labels: readonly string[]): string => labels.join(labels.some((l) => l.includes(',')) ? ' | ' : ', ');

/** the written form as rows, or null when a line isn't one */
export function rowsOf(text: string): AnswerRow[] | null {
  const rows: AnswerRow[] = [];
  for (const line of text.split(/[\n;]/).map((l) => l.trim()).filter(Boolean)) {
    const colon = line.indexOf(':');
    const head = (colon < 0 ? line : line.slice(0, colon)).trim();
    const optional = head.endsWith('?');
    const name = optional ? head.slice(0, -1).trim() : head;
    const written = colon < 0 ? '' : line.slice(colon + 1).trim();
    const { fields, problems } = parseFieldsText(`field: ${written}`);
    const f = fields[0];
    if (f) { rows.push({ name, type: f.type, labels: labelsText(f.labels), optional }); continue; }
    if (problems[0]?.code !== 'labels') return null;
    rows.push({ name, type: 'choice', labels: labelsText(splitLabels(written)), optional });
  }
  return rows;
}

/** rows as the written form (a row with no name is left out) */
export function textOf(rows: readonly AnswerRow[]): string {
  return rows.flatMap((r) => {
    const name = r.name.replace(/[:;\n?]/g, '').trim();
    if (!name) return [];
    const labels = splitLabels(r.labels);
    const type = r.type === 'choice' ? (labels.length > 1 ? labels.join(' | ') : `${labels[0] ?? ''}|`) : r.type === 'boolean' ? 'yes/no' : r.type;
    return [`${name}${r.optional ? '?' : ''}: ${type}`];
  }).join('\n');
}
