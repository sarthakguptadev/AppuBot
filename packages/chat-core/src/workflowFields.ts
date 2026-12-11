/**
 * Workflow answer fields (protocol `WorkflowField`): named values a step gives (a model or agent step's structured
 * answer, a trigger's run input) that later steps put into text as `{{name}}` and test in a condition's check.
 *
 * - The written form: a field a line (or split by `;`), `name: type`, `name?` for one that may be left out, and a
 *   choice as `high | low` or `one of high, low`. What doesn't read becomes a problem line, not a lost field.
 * - Where a step's fields come from: the steps that feed it, looking through a condition, an approval or a wait (which
 *   pass the input on) to the steps before them.
 * - A check: tests joined by `and` (all) and `or` (any group): `priority = high`, `count > 2`, `urgent` (set),
 *   `not done` (unset), `title contains refund`, `status is open`. Each test must suit its field's type.
 * - The paths: for each way a run can go (which trigger started it, which way each condition went) a step that uses a
 *   field must get it from one step, not none (unless optional) and not two.
 */
import type { WorkflowBranch, WorkflowEdge, WorkflowField, WorkflowFieldType, WorkflowNode } from '@appubot/protocol';
import { WORKFLOW_FIELDS_MAX } from '@appubot/protocol';
import { t } from './i18n';

const FIELD_NAME = /^(?!__)[A-Za-z_][A-Za-z0-9_]{0,39}$/;
const REF = /\{\{\s*([A-Za-z_][A-Za-z0-9_]{0,39})\s*\}\}/g;
/** the text's own placeholders, which are never fields */
const BUILTIN = new Set(['input', 'previous', 'date', 'time']);

const TYPE_WORDS: Record<string, WorkflowFieldType> = {
  text: 'text', string: 'text', number: 'number', float: 'number', integer: 'integer', int: 'integer',
  'yes/no': 'boolean', yesno: 'boolean', boolean: 'boolean', bool: 'boolean',
  list: 'list', 'list of text': 'list', 'text[]': 'list', 'string[]': 'list', array: 'list',
};

export type FieldSpecProblem =
  | { code: 'name'; line: string }
  | { code: 'type'; name: string; type: string }
  | { code: 'labels'; name: string }
  | { code: 'duplicate'; name: string }
  | { code: 'many' };

const unquote = (s: string): string => s.trim().replace(/^["']|["']$/g, '');

/** a type as written: one of the type words, or a choice's labels */
function typeOf(text: string): { type: WorkflowFieldType; labels: string[] } | null {
  const word = text.toLowerCase().replace(/\s+/g, ' ').trim() || 'text';
  if (Object.hasOwn(TYPE_WORDS, word)) return { type: TYPE_WORDS[word]!, labels: [] };
  const oneOf = word.startsWith('one of ');
  const body = oneOf ? text.trim().slice(7) : text;
  const sep = body.includes('|') ? '|' : oneOf ? ',' : null;
  if (!sep) return null;
  return { type: 'choice', labels: [...new Set(body.split(sep).map(unquote).filter(Boolean))] };
}

/** The written form read: its fields (at most `WORKFLOW_FIELDS_MAX`), and what doesn't read. */
export function parseFieldsText(text: string): { fields: WorkflowField[]; problems: FieldSpecProblem[] } {
  const fields: WorkflowField[] = [];
  const problems: FieldSpecProblem[] = [];
  for (const line of text.split(/[\n;]/).map((l) => l.trim()).filter(Boolean)) {
    const colon = line.indexOf(':');
    const head = (colon < 0 ? line : line.slice(0, colon)).trim();
    const optional = head.endsWith('?');
    const name = optional ? head.slice(0, -1).trim() : head;
    if (!FIELD_NAME.test(name)) { problems.push({ code: 'name', line }); continue; }
    if (fields.some((f) => f.name === name)) { problems.push({ code: 'duplicate', name }); continue; }
    const written = colon < 0 ? '' : line.slice(colon + 1).trim();
    const type = typeOf(written);
    if (!type) { problems.push({ code: 'type', name, type: written }); continue; }
    if (type.type === 'choice' && type.labels.length < 2) { problems.push({ code: 'labels', name }); continue; }
    fields.push({ name, optional, ...type });
  }
  if (fields.length > WORKFLOW_FIELDS_MAX) problems.push({ code: 'many' });
  return { fields: fields.slice(0, WORKFLOW_FIELDS_MAX), problems };
}

/** a field as one line of the written form */
export function fieldLine(f: WorkflowField): string {
  const type = f.type === 'choice' ? f.labels.join(' | ') : f.type === 'boolean' ? 'yes/no' : f.type;
  return `${f.name}${f.optional ? '?' : ''}: ${type}`;
}

/** the kinds that can declare answer fields */
export const givesAnswer = (n: Pick<WorkflowNode, 'kind'>): boolean => n.kind === 'agent' || n.kind === 'trigger' || (n.kind as string) === 'llm';
/** the fields a step declares */
export const fieldsOf = (n: WorkflowNode): WorkflowField[] => {
  const text = givesAnswer(n) && 'answer' in n && typeof n.answer === 'string' ? n.answer : '';
  return text.trim() ? parseFieldsText(text).fields : [];
};

/* ---------------------------------------------------------------- values */

export type FieldValue = string | number | boolean | string[];
export type FieldValues = Record<string, FieldValue>;
export type ValueProblem = { name: string; problem: 'missing' | 'empty' | 'type' | 'label' | 'unknown' | 'json' };

const DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function valueAs(f: WorkflowField, raw: unknown): FieldValue | 'type' | 'label' {
  switch (f.type) {
    case 'text': return typeof raw === 'string' ? raw.trim() : typeof raw === 'number' || typeof raw === 'boolean' ? String(raw) : 'type';
    case 'number':
    case 'integer': {
      const n = typeof raw === 'number' ? raw : typeof raw === 'string' && DECIMAL.test(raw.trim()) ? Number(raw) : NaN;
      return (f.type === 'integer' ? Number.isSafeInteger(n) : Number.isFinite(n)) ? n : 'type';
    }
    case 'boolean': {
      if (typeof raw === 'boolean') return raw;
      const w = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
      return w === 'true' || w === 'yes' ? true : w === 'false' || w === 'no' ? false : 'type';
    }
    case 'list': {
      if (!Array.isArray(raw)) return 'type';
      const items = raw.flatMap((x) => (typeof x === 'string' ? [x.trim()] : typeof x === 'number' ? [String(x)] : []));
      return items.length === raw.length ? items.filter(Boolean) : 'type';
    }
    case 'choice': {
      if (typeof raw !== 'string') return 'type';
      return f.labels.find((l) => l.toLowerCase() === raw.trim().toLowerCase()) ?? 'label';
    }
  }
}

/**
 * An object read against fields. `extra`: keys that aren't fields are let be, refused, or refused only when they
 * differ from a field by case; `emptyList`: an empty list given for a field that must be there counts as given.
 */
export function fieldValues(fields: readonly WorkflowField[], value: unknown, extra: 'ignore' | 'refuse' | 'miscased' = 'ignore', emptyList = false): { values: FieldValues; problems: ValueProblem[] } {
  const obj = isRecord(value) ? value : {};
  const names = new Set(fields.map((f) => f.name));
  const lower = new Set(fields.map((f) => f.name.toLowerCase()));
  const problems: ValueProblem[] = extra === 'ignore' ? [] : Object.keys(obj).filter((k) => !names.has(k) && (extra === 'refuse' || lower.has(k.toLowerCase()))).map((name) => ({ name, problem: 'unknown' as const }));
  const values: FieldValues = {};
  for (const f of fields) {
    const raw = Object.hasOwn(obj, f.name) ? obj[f.name] : undefined;
    const absent = raw === undefined || raw === null;
    const v = absent || raw === '' ? undefined : valueAs(f, raw);
    if (v === 'type' || v === 'label') problems.push({ name: f.name, problem: v });
    else if (v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)) values[f.name] = v;
    else if (f.optional) continue;
    else if (emptyList && Array.isArray(raw) && !raw.length) values[f.name] = [];
    else problems.push({ name: f.name, problem: absent ? 'missing' : 'empty' });
  }
  return { values, problems };
}

/** where a value problem is, for the person: `a is missing; b has the wrong type` */
export function valueProblemsText(problems: readonly ValueProblem[]): string {
  return problems.map((p) => t(`shared.workflow.value.${p.problem}`, { name: p.name })).join('; ');
}
/** the same, for a model asked to answer again (it reads English) */
const MODEL_PROBLEM: Record<ValueProblem['problem'], string> = {
  missing: '{name} is missing', empty: '{name} is empty', type: '{name} has the wrong type', label: '{name} is not one of its labels',
  unknown: '{name} is not one of the fields (names are case-sensitive)', json: 'there is no JSON object in the reply',
};
const modelProblems = (problems: readonly ValueProblem[]) => problems.map((p) => MODEL_PROBLEM[p.problem].replace('{name}', p.name)).join('; ');

/** the last whole JSON object in a text (braces matched, strings minded), or null */
export function lastJsonObject(text: string): Record<string, unknown> | null {
  let found: Record<string, unknown> | null = null;
  let from = text.indexOf('{');
  while (from >= 0) {
    let depth = 0;
    let quoted = false;
    let escaped = false;
    let end = -1;
    for (let i = from; i < text.length && end < 0; i++) {
      const c = text[i];
      if (quoted) { if (escaped) escaped = false; else if (c === '\\') escaped = true; else if (c === '"') quoted = false; }
      else if (c === '"') quoted = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) end = i;
    }
    let parsed: unknown = null;
    if (end >= 0) { try { parsed = JSON.parse(text.slice(from, end + 1)); } catch { parsed = null; } }
    if (isRecord(parsed)) { found = parsed; from = text.indexOf('{', end + 1); } else from = text.indexOf('{', from + 1);
  }
  return found;
}

/** what a model or a bot is told when its step has answer fields */
export function fieldsPrompt(fields: readonly WorkflowField[]): string {
  const hint = (f: WorkflowField) => (f.type === 'choice' ? `one of ${f.labels.map((l) => JSON.stringify(l)).join(', ')}` : f.type === 'boolean' ? 'true or false' : f.type === 'list' ? 'list of text' : f.type);
  return ['Answer with only one JSON object, with no other text, with these fields:', ...fields.map((f) => `- ${f.name}: ${hint(f)}${f.optional ? ', optional' : ''}`)].join('\n');
}

/** what a model is told when its answer didn't fit, to answer again once */
export function fieldsFixPrompt(fields: readonly WorkflowField[], problems: readonly ValueProblem[]): string {
  return `Your answer did not fit: ${modelProblems(problems)}. Send only the corrected JSON object.\n\n${fieldsPrompt(fields)}`;
}

/** A model's answer read: its values, or what doesn't fit. A lone `{ "answer": { … } }` is looked inside. */
export function readAnswer(fields: readonly WorkflowField[], reply: string): { values: FieldValues } | { problems: ValueProblem[] } {
  const obj = lastJsonObject(reply);
  if (!obj) return { problems: [{ name: fields.map((f) => f.name).join(', '), problem: 'json' }] };
  const inner = Object.keys(obj).length === 1 && isRecord(obj.answer) && !fields.some((f) => f.name === 'answer') ? obj.answer : obj;
  const { values, problems } = fieldValues(fields, inner, 'refuse', true);
  return problems.length ? { problems } : { values };
}

/** A run's input read against its trigger's fields: what doesn't fit (none when the trigger has no fields). */
export function inputProblems(fields: readonly WorkflowField[], input: string | undefined): { values: FieldValues; problems: ValueProblem[] } {
  if (!fields.length) return { values: {}, problems: [] };
  const obj = lastJsonObject(input ?? '');
  if (!obj) return { values: {}, problems: [{ name: fields.map((f) => f.name).join(', '), problem: 'json' }] };
  return fieldValues(fields, Object.hasOwn(obj, 'data') ? obj.data : obj, 'miscased');
}

/** a value as a person reads it */
export const valueText = (v: FieldValue | undefined): string => (v === undefined ? '' : typeof v === 'boolean' ? (v ? 'yes' : 'no') : Array.isArray(v) ? v.join(', ') : String(v));
/** a value as it goes into a model's text: text and lists quoted, so they read as one value */
export const modelValueText = (f: WorkflowField, v: FieldValue | undefined): string => (v === undefined ? '' : f.type === 'text' || f.type === 'list' ? JSON.stringify(v) : valueText(v));
/** values as lines, `name: value`: how an answer reads as a next step's input */
export const valueLines = (values: FieldValues): string => Object.entries(values).map(([k, v]) => `${k}: ${valueText(v)}`).join('\n');

/* ---------------------------------------------------------------- checks */

export const CHECK_OPS = ['=', '!=', '>', '>=', '<', '<=', 'contains', 'set', 'unset'] as const;
export type CheckOp = (typeof CHECK_OPS)[number];
export interface CheckTest { name: string; op: CheckOp; value: string }
/** groups joined by `or`, each a list of tests joined by `and` */
export type Check = CheckTest[][];

/** the text split at a word (`and`, `or`) that stands between spaces, outside quotes; [] when a part is empty */
function splitAt(text: string, word: string): string[] {
  const parts: string[] = [];
  const sep = new RegExp(`^\\s+${word}\\s+`, 'i');
  let quote = '';
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quote) { if (c === quote) quote = ''; continue; }
    if ((c === '"' || c === "'") && (i === 0 || /[\s=<>!]/.test(text[i - 1]!))) { quote = c; continue; }
    const m = sep.exec(text.slice(i));
    if (m) { parts.push(text.slice(start, i).trim()); i += m[0].length - 1; start = i + 1; }
  }
  parts.push(text.slice(start).trim());
  return parts.every(Boolean) ? parts : [];
}

function readTest(text: string): CheckTest | null {
  const bare = /^(not\s+)?([A-Za-z_][A-Za-z0-9_]{0,39})$/i.exec(text);
  if (bare) return { name: bare[2]!, op: bare[1] ? 'unset' : 'set', value: '' };
  const cmp = /^([A-Za-z_][A-Za-z0-9_]{0,39})\s*(!=|>=|<=|==|=|>|<)\s*([^\s=<>!].*)$/.exec(text);
  if (cmp) return { name: cmp[1]!, op: (cmp[2] === '==' ? '=' : cmp[2]) as CheckOp, value: unquote(cmp[3]!) };
  const word = /^([A-Za-z_][A-Za-z0-9_]{0,39})\s+(contains|is not|is)\s+(.+)$/i.exec(text);
  if (word) { const w = word[2]!.toLowerCase(); return { name: word[1]!, op: w === 'contains' ? 'contains' : w === 'is' ? '=' : '!=', value: unquote(word[3]!) }; }
  return null;
}

/** A check read, or null when it doesn't read. */
export function parseCheck(text: string): Check | null {
  const groups = splitAt(text.trim(), 'or').map((g) => splitAt(g, 'and'));
  if (!groups.length || groups.some((g) => !g.length)) return null;
  const check: Check = [];
  for (const g of groups) {
    const tests = g.map(readTest);
    if (tests.some((x) => !x)) return null;
    check.push(tests as CheckTest[]);
  }
  return check;
}

/** the fields a check tests, each once */
export const checkFields = (text: string): string[] => [...new Set((parseCheck(text) ?? []).flat().map((x) => x.name))];

const ORDERED = new Set<CheckOp>(['>', '>=', '<', '<=']);
function compare(op: CheckOp, a: number, b: number): boolean {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  return op === '=' ? a === b : op === '!=' ? a !== b : op === '>' ? a > b : op === '>=' ? a >= b : op === '<' ? a < b : op === '<=' ? a <= b : false;
}
const isSet = (v: FieldValue | undefined): boolean => (v === undefined ? false : typeof v === 'boolean' ? v : typeof v === 'number' ? v !== 0 : Array.isArray(v) ? v.length > 0 : v.trim().length > 0);

function passes(x: CheckTest, v: FieldValue | undefined): boolean {
  if (x.op === 'set') return isSet(v);
  if (x.op === 'unset') return !isSet(v);
  if (v === undefined) return false;
  const want = x.value.trim();
  const low = want.toLowerCase();
  if (Array.isArray(v)) {
    const items = v.map((i) => i.toLowerCase());
    if (x.op === 'contains') return items.some((i) => i.includes(low));
    if (x.op === '=') return items.includes(low);
    if (x.op === '!=') return !items.includes(low);
    return compare(x.op, v.length, Number(want));
  }
  if (typeof v === 'number') return x.op === 'contains' ? String(v).includes(want) : compare(x.op, v, Number(want));
  if (typeof v === 'boolean') {
    const flag = low === 'true' || low === 'yes';
    return x.op === '=' ? v === flag : x.op === '!=' ? v !== flag : false;
  }
  const s = v.trim().toLowerCase();
  if (x.op === 'contains') return s.includes(low);
  if (x.op === '=') return s === low;
  if (x.op === '!=') return s !== low;
  return compare(x.op, Number(v), Number(want));
}

/** a check's answer over these values: some group whose every test passes */
export const checkPasses = (check: Check, values: FieldValues): boolean => check.some((g) => g.every((x) => passes(x, Object.hasOwn(values, x.name) ? values[x.name] : undefined)));

/** a test suits its field: numbers compare, yes/no is = or != yes/no, a choice is = or != one of its labels, text and lists match */
function testFits(x: CheckTest, f: WorkflowField): boolean {
  if (x.op === 'set' || x.op === 'unset') return true;
  const v = x.value.trim().toLowerCase();
  switch (f.type) {
    case 'number':
    case 'integer': return Number.isFinite(Number(v)) || (x.op === 'contains' && v.length > 0);
    case 'boolean': return (x.op === '=' || x.op === '!=') && ['yes', 'no', 'true', 'false'].includes(v);
    case 'choice': return (x.op === '=' || x.op === '!=') && f.labels.some((l) => l.toLowerCase() === v);
    case 'list': return ORDERED.has(x.op) ? Number.isFinite(Number(v)) : v.length > 0;
    case 'text': return !ORDERED.has(x.op) && v.length > 0;
  }
}

/* ----------------------------------------------------------------- paths */

/** the step kinds that pass the input on, so the fields before them reach the step after */
const PASSES_ON = new Set<string>(['condition', 'approval', 'wait']);

/** the steps whose fields reach `id`: what feeds it, and through a step that passes its input on, what feeds that */
export function fieldSources(nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[], id: string): { node: WorkflowNode; fields: WorkflowField[] }[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const out: { node: WorkflowNode; fields: WorkflowField[] }[] = [];
  const seen = new Set([id]);
  const visit = (at: string) => {
    for (const e of edges) {
      if (e.to !== at || seen.has(e.from)) continue;
      seen.add(e.from);
      const n = byId.get(e.from);
      if (!n) continue;
      const fields = fieldsOf(n);
      if (fields.length) out.push({ node: n, fields });
      else if (PASSES_ON.has(n.kind)) visit(n.id);
    }
  };
  visit(id);
  return out;
}

/** the fields that reach `id`, by name (a name given by several steps lists each) */
export function fieldsInto(nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[], id: string): Map<string, { node: WorkflowNode; field: WorkflowField }[]> {
  const out = new Map<string, { node: WorkflowNode; field: WorkflowField }[]>();
  for (const s of fieldSources(nodes, edges, id)) for (const field of s.fields) out.set(field.name, [...(out.get(field.name) ?? []), { node: s.node, field }]);
  return out;
}

/** the `{{name}}` fields a step's text uses, each with the text it is in */
export function textRefs(n: WorkflowNode): { name: string; where: string }[] {
  const texts: [string, string][] = n.kind === 'agent' ? [['task', n.task]]
    : n.kind === 'approval' ? [['question', n.question]]
    : n.kind === 'output' ? [['title', n.title], ['message', n.message]]
    : 'prompt' in n && 'system' in n ? [['prompt', String(n.prompt ?? '')], ['system', String(n.system ?? '')]] : [];
  const out: { name: string; where: string }[] = [];
  for (const [where, s] of texts) for (const m of s.matchAll(REF)) if (!BUILTIN.has(m[1]!.toLowerCase()) && !out.some((x) => x.name === m[1])) out.push({ name: m[1]!, where });
  return out;
}

/** the fields a step uses: in its text, and a condition's check */
export const fieldRefs = (n: WorkflowNode): string[] => [...new Set([...textRefs(n).map((x) => x.name), ...(n.kind === 'condition' && n.check.trim() ? checkFields(n.check) : [])])];

export type FieldProblem =
  | { code: 'spec'; spec: FieldSpecProblem }
  | { code: 'check' }
  | { code: 'missing'; name: string }
  | { code: 'test'; name: string }
  | { code: 'conflict'; name: string }
  | { code: 'path'; name: string }
  | { code: 'repeated'; name: string };

/** how many ways through the board the path checks walk, at most (triggers × the two ways of each condition) */
const WAYS_MAX = 256;

/** for each way a run can go, which steps run: a trigger only when it started the run, another step when some input ran and went its way */
function waysToRun(nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[], id: string): ((at: string) => boolean)[] | null {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const up = new Set([id]);
  for (const next = [id]; next.length;) { const at = next.pop()!; for (const e of edges) if (e.to === at && !up.has(e.from)) { up.add(e.from); next.push(e.from); } }
  const conditions = [...up].filter((x) => x !== id && byId.get(x)?.kind === 'condition');
  const triggers = [...up].filter((x) => byId.get(x)?.kind === 'trigger');
  const starts: (string | null)[] = triggers.length ? triggers : [null];
  if (starts.length * 2 ** conditions.length > WAYS_MAX) return null;
  const ways: ((at: string) => boolean)[] = [];
  for (const start of starts) {
    for (let mask = 0; mask < 2 ** conditions.length; mask++) {
      const went = new Map<string, WorkflowBranch>(conditions.map((c, i) => [c, mask & (1 << i) ? 'yes' : 'no']));
      const memo = new Map<string, boolean>();
      const runs = (at: string): boolean => {
        const known = memo.get(at);
        if (known !== undefined) return known;
        memo.set(at, false);
        const n = byId.get(at);
        const ins = edges.filter((e) => e.to === at);
        const ok = !!n && (n.kind === 'trigger' ? at === start : !ins.length || ins.some((e) => runs(e.from) && (byId.get(e.from)?.kind !== 'condition' || e.branch === went.get(e.from))));
        memo.set(at, ok);
        return ok;
      };
      ways.push(runs);
    }
  }
  return ways;
}

const sameKind = (a: WorkflowField, b: WorkflowField) => (a.type === 'integer' ? 'number' : a.type) === (b.type === 'integer' ? 'number' : b.type) && a.labels.join('|') === b.labels.join('|');

/**
 * What is wrong with step `id`'s fields: its own answer that doesn't read; a check that doesn't read or a test that
 * doesn't suit its field; a field it uses that no step before it gives, or that two give as different types; and, with
 * `paths`, a way to it on which no step gives a field it must have, or on which two steps both give one.
 */
export function fieldProblems(nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[], id: string, paths = true): FieldProblem[] {
  const node = nodes.find((n) => n.id === id);
  if (!node) return [];
  const out: FieldProblem[] = [];
  const answer = givesAnswer(node) && 'answer' in node && typeof node.answer === 'string' ? node.answer : '';
  if (answer.trim()) for (const spec of parseFieldsText(answer).problems) out.push({ code: 'spec', spec });
  const check = node.kind === 'condition' ? node.check.trim() : '';
  const refs = textRefs(node);
  if (!check && !refs.length) return out;
  const into = fieldsInto(nodes, edges, id);
  const clashed = new Set<string>();
  const known = (name: string): WorkflowField | undefined => {
    const given = into.get(name) ?? [];
    if (given.every((g) => sameKind(g.field, given[0]!.field))) return given[0]?.field;
    if (!clashed.has(name)) { clashed.add(name); out.push({ code: 'conflict', name }); }
    return undefined;
  };
  for (const r of refs) { if (!into.has(r.name)) out.push({ code: 'missing', name: r.name }); else known(r.name); }
  const parsed = check ? parseCheck(check) : null;
  if (check && !parsed) out.push({ code: 'check' });
  const tests = parsed?.flat() ?? [];
  for (const x of tests) {
    if (!into.has(x.name)) { if (!out.some((p) => p.code === 'missing' && p.name === x.name)) out.push({ code: 'missing', name: x.name }); continue; }
    const f = known(x.name);
    if (f && !testFits(x, f)) out.push({ code: 'test', name: x.name });
  }
  if (!paths) return out;
  const used = [...new Set([...refs.map((r) => r.name), ...tests.map((x) => x.name)])].filter((n) => into.has(n) && !clashed.has(n));
  if (!used.length) return out;
  const ways = waysToRun(nodes, edges, id);
  if (!ways) return out;
  const sources = fieldSources(nodes, edges, id);
  const found = new Map<string, 'path' | 'repeated'>();
  for (const runs of ways) {
    if (!runs(id)) continue;
    for (const name of used) {
      const giving = sources.filter((s) => s.fields.some((f) => f.name === name) && runs(s.node.id));
      const must = (into.get(name) ?? []).some((g) => !g.field.optional);
      if (giving.length > 1) found.set(name, 'repeated');
      else if (!giving.length && must && !found.has(name)) found.set(name, 'path');
    }
  }
  for (const [name, code] of found) out.push({ code, name });
  return out;
}

/** a field problem as one line for the person */
export function fieldProblemText(p: FieldProblem): string {
  if (p.code === 'spec') {
    const s = p.spec;
    return s.code === 'name' ? t('shared.workflow.field.name', { line: s.line })
      : s.code === 'type' ? t('shared.workflow.field.type', { name: s.name })
      : s.code === 'labels' ? t('shared.workflow.field.labels', { name: s.name })
      : s.code === 'duplicate' ? t('shared.workflow.field.duplicate', { name: s.name })
      : t('shared.workflow.field.many', { max: WORKFLOW_FIELDS_MAX });
  }
  if (p.code === 'check') return t('shared.workflow.check.invalid');
  return t(`shared.workflow.field.${p.code}`, { name: p.name });
}

/**
 * The values a step's text is filled with: every field that reaches it ('' until a step gave it), from the newest
 * answers of the steps that give them (`valuesOf`), as a model reads them (quoted) or as a person does.
 */
export function fieldTexts(nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[], id: string, valuesOf: (id: string) => FieldValues | undefined, forModel: boolean): Record<string, string> {
  const out: Record<string, string> = {};
  const sources = fieldSources(nodes, edges, id);
  for (const s of sources) for (const f of s.fields) out[f.name] = '';
  for (const s of sources) {
    const values = valuesOf(s.node.id);
    if (!values) continue;
    for (const f of s.fields) if (Object.hasOwn(values, f.name)) out[f.name] = forModel ? modelValueText(f, values[f.name]) : valueText(values[f.name]);
  }
  return out;
}

/** the values that reach a step, by name (for a check) */
export function valuesInto(nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[], id: string, valuesOf: (id: string) => FieldValues | undefined): FieldValues {
  const out: FieldValues = {};
  for (const s of fieldSources(nodes, edges, id)) Object.assign(out, valuesOf(s.node.id) ?? {});
  return out;
}
