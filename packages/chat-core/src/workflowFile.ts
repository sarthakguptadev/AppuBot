/**
 * A workflow as one portable file (`<name>.appubot-workflow.json`): its board, with each bot an agent step uses
 * written by name (`bots`) instead of this computer's id, and the files its file steps hold (`assets`, by key, in
 * base64). Exporting refuses a board with something in it that looks like a secret, naming each step and field, a
 * file step whose file couldn't be read or is too large to carry, and a board too large as a whole. Reading a file says why it can't be used: not a workflow file, damaged, or made by a newer app
 * (the version it needs, and the step kinds this one doesn't know). On import each bot is matched by name, or left
 * for the person to choose, and the files are uploaded to this computer for the new copy's file steps (a step whose
 * file isn't in the file, or couldn't be uploaded, waits for one); the copy starts paused.
 */
import { WORKFLOW_ANNOTATIONS_MAX, type FileAttachment, WORKFLOW_NODE_KINDS, WORKFLOW_NAME_MAX, WORKFLOW_NODES_MAX, WORKFLOW_STROKES_MAX, WorkflowAnnotationSchema, WorkflowEdgeSchema, WorkflowGroupSchema, WorkflowNodeSchema, WorkflowStrokeSchema, type Workflow, type WorkflowNode } from '@appubot/protocol';
import { compareVersions } from './whatsNew';

export const WORKFLOW_FILE_FORMAT = 'appubot.workflow';
export const WORKFLOW_FILE_VERSION = 1;
export const WORKFLOW_FILE_EXTENSION = 'appubot-workflow.json';
/** a file larger than this isn't read or written */
export const WORKFLOW_FILE_MAX_BYTES = 96 * 1024 * 1024;
/** a file step's file larger than this isn't carried */
export const WORKFLOW_FILE_ASSET_MAX_BYTES = 25 * 1024 * 1024;

export interface WorkflowFileBot { kind: 'bot'; name: string }
export interface WorkflowFileAsset { name: string; type: string; data: string }
export interface WorkflowFile {
  format: typeof WORKFLOW_FILE_FORMAT;
  version: number;
  minAppVersion: string;
  name: string;
  nodes: WorkflowNode[];
  edges: Workflow['edges'];
  groups: Workflow['groups'];
  annotations: Workflow['annotations'];
  strokes: Workflow['strokes'];
  bots: Record<string, WorkflowFileBot>;
  assets: Record<string, WorkflowFileAsset>;
}

/** a field that looks like a secret: the step or mark (its id and name) and the field */
export interface SecretField { node: string; step: string; field: string }
export type WorkflowExportProblem = { kind: 'secret'; fields: SecretField[] } | { kind: 'asset-too-large'; steps: string[] } | { kind: 'asset-missing'; steps: string[] } | { kind: 'too-large' };
export type WorkflowImportProblem = { kind: 'not-file' } | { kind: 'invalid' } | { kind: 'newer'; minAppVersion: string | null; steps: string[] };

const SECRET_PATTERNS: RegExp[] = [
  /\bsk-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_-]{20,}/,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}/,
  /\bgithub_pat_[A-Za-z0-9_]{40,}/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{35}\b/,
  /\b(?:rk|pk|sk)_live_[0-9A-Za-z]{20,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
  /\bBearer\s+[A-Za-z0-9._~+/-]{24,}/i,
  /\b(?:api[_-]?key|access[_-]?token|secret|password|passwd)\b\s*[:=]\s*["']?[^\s"']{8,}/i,
];
/** whether some text has what looks like a key, a token or a password in it */
export const looksSecret = (text: string): boolean => SECRET_PATTERNS.some((re) => re.test(text));

/** a file name made safe for every system, ending in the workflow extension */
export function workflowFileName(name: string): string {
  const safe = Array.from(name, (c) => (c < ' ' || '\\/:*?"<>|'.includes(c) ? '-' : c)).join('').trim().slice(0, 80).trim();
  return `${safe || 'workflow'}.${WORKFLOW_FILE_EXTENSION}`;
}

const stepLabel = (n: WorkflowNode): string => n.name?.trim() || n.kind;
/** the text fields of a step a person typed (where a secret could be pasted) */
const TEXT_FIELDS = ['name', 'task', 'text', 'question', 'title', 'message', 'rule', 'check'] as const;

/** the files a board's file steps hold, each once (what an export reads, by id; those too large aren't worth reading) */
export function workflowFiles(nodes: readonly WorkflowNode[]): FileAttachment[] {
  const seen = new Map<string, FileAttachment>();
  for (const n of nodes) if (n.kind === 'asset' && n.file && !seen.has(n.file.id)) seen.set(n.file.id, n.file);
  return [...seen.values()];
}

/** `files`: each file step's file in base64 by its id, null when it couldn't be read */
export function encodeWorkflowFile(w: Pick<Workflow, 'name' | 'nodes' | 'edges' | 'groups' | 'annotations' | 'strokes'>, o: { appVersion: string; botName: (id: string) => string | undefined; files?: Readonly<Record<string, string | null>> }):
  { ok: true; text: string; name: string } | { ok: false; problem: WorkflowExportProblem } {
  const secrets: SecretField[] = [
    ...(looksSecret(w.name) ? [{ node: '', step: '', field: 'name' }] : []),
    ...w.nodes.flatMap((n) => TEXT_FIELDS.flatMap((f) => {
      const v = (n as Record<string, unknown>)[f];
      return typeof v === 'string' && v && looksSecret(v) ? [{ node: n.id, step: stepLabel(n), field: f }] : [];
    })),
    ...(w.annotations ?? []).flatMap((a) => (a.text && looksSecret(a.text) ? [{ node: a.id, step: a.kind, field: 'text' }] : [])),
  ];
  if (secrets.length) return { ok: false, problem: { kind: 'secret', fields: secrets } };
  const withFile = w.nodes.filter((n): n is Extract<WorkflowNode, { kind: 'asset' }> & { file: FileAttachment } => n.kind === 'asset' && !!n.file);
  const big = withFile.filter((n) => n.file.size > WORKFLOW_FILE_ASSET_MAX_BYTES).map(stepLabel);
  if (big.length) return { ok: false, problem: { kind: 'asset-too-large', steps: big } };
  const missing = withFile.filter((n) => typeof o.files?.[n.file.id] !== 'string').map(stepLabel);
  if (missing.length) return { ok: false, problem: { kind: 'asset-missing', steps: missing } };
  const assets: Record<string, WorkflowFileAsset> = {};
  const fileKeys = new Map<string, string>();
  const keys = new Map<string, string>();
  const named: Record<string, WorkflowFileBot> = {};
  const nodes = w.nodes.map((n) => {
    if (n.kind === 'asset' && n.file) {
      let key = fileKeys.get(n.file.id);
      if (!key) { key = `file-${fileKeys.size + 1}`; fileKeys.set(n.file.id, key); assets[key] = { name: n.file.name, type: n.file.mimeType, data: o.files![n.file.id]! }; }
      return { ...n, file: { id: key, name: n.file.name, mimeType: n.file.mimeType, size: n.file.size, url: '' } };
    }
    if (n.kind !== 'agent' || !n.botId) return n;
    const name = o.botName(n.botId);
    const { botId, ...rest } = n;
    if (!name) return rest as WorkflowNode;
    let key = keys.get(botId);
    if (!key) { key = `bot-${keys.size + 1}`; keys.set(botId, key); named[key] = { kind: 'bot', name }; }
    return { ...rest, botId: key } as WorkflowNode;
  });
  const file: WorkflowFile = { format: WORKFLOW_FILE_FORMAT, version: WORKFLOW_FILE_VERSION, minAppVersion: o.appVersion, name: w.name, nodes, edges: w.edges, groups: w.groups ?? [], annotations: w.annotations ?? [], strokes: w.strokes ?? [], bots: named, assets };
  const text = `${JSON.stringify(file, null, 2)}\n`;
  if (text.length > WORKFLOW_FILE_MAX_BYTES) return { ok: false, problem: { kind: 'too-large' } };
  return { ok: true, text, name: workflowFileName(w.name) };
}

const isRecord = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

export function decodeWorkflowFile(text: string, appVersion: string): { ok: true; file: WorkflowFile } | { ok: false; problem: WorkflowImportProblem } {
  if (text.length > WORKFLOW_FILE_MAX_BYTES) return { ok: false, problem: { kind: 'invalid' } };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { ok: false, problem: { kind: 'not-file' } }; }
  if (!isRecord(raw) || raw.format !== WORKFLOW_FILE_FORMAT) return { ok: false, problem: { kind: 'not-file' } };
  const min = typeof raw.minAppVersion === 'string' && raw.minAppVersion.length <= 32 ? raw.minAppVersion : null;
  const known = new Set<string>(WORKFLOW_NODE_KINDS);
  const unknown = [...new Set((Array.isArray(raw.nodes) ? raw.nodes : []).flatMap((n) => (isRecord(n) && typeof n.kind === 'string' && !known.has(n.kind) ? [n.kind] : [])))];
  if (typeof raw.version !== 'number' || raw.version > WORKFLOW_FILE_VERSION || unknown.length)
    return { ok: false, problem: { kind: 'newer', minAppVersion: min && compareVersions(min, appVersion) > 0 ? min : null, steps: unknown } };
  if (typeof raw.name !== 'string' || !raw.name.trim() || raw.name.length > WORKFLOW_NAME_MAX || !Array.isArray(raw.nodes) || raw.nodes.length > WORKFLOW_NODES_MAX) return { ok: false, problem: { kind: 'invalid' } };
  const nodes = raw.nodes.map((n) => WorkflowNodeSchema.safeParse(n));
  const edges = (Array.isArray(raw.edges) ? raw.edges : []).map((e) => WorkflowEdgeSchema.safeParse(e));
  const groups = (Array.isArray(raw.groups) ? raw.groups : []).map((g) => WorkflowGroupSchema.safeParse(g));
  const rawMarks = Array.isArray(raw.annotations) ? raw.annotations : [];
  const rawStrokes = Array.isArray(raw.strokes) ? raw.strokes : [];
  if (rawMarks.length > WORKFLOW_ANNOTATIONS_MAX || rawStrokes.length > WORKFLOW_STROKES_MAX) return { ok: false, problem: { kind: 'invalid' } };
  const annotations = rawMarks.map((a) => WorkflowAnnotationSchema.safeParse(a));
  const strokes = rawStrokes.map((x) => WorkflowStrokeSchema.safeParse(x));
  if ([...nodes, ...edges, ...groups, ...annotations, ...strokes].some((r) => !r.success)) return { ok: false, problem: { kind: 'invalid' } };
  const named: Record<string, WorkflowFileBot> = {};
  for (const [k, v] of Object.entries(isRecord(raw.bots) ? raw.bots : {})) {
    if (!isRecord(v) || v.kind !== 'bot' || typeof v.name !== 'string') return { ok: false, problem: { kind: 'invalid' } };
    named[k] = { kind: 'bot', name: v.name.slice(0, WORKFLOW_NAME_MAX) };
  }
  const assets: Record<string, WorkflowFileAsset> = {};
  for (const [k, v] of Object.entries(isRecord(raw.assets) ? raw.assets : {})) {
    if (!isRecord(v) || typeof v.name !== 'string' || typeof v.type !== 'string' || typeof v.data !== 'string') return { ok: false, problem: { kind: 'invalid' } };
    assets[k] = { name: v.name, type: v.type, data: v.data };
  }
  const file: WorkflowFile = {
    format: WORKFLOW_FILE_FORMAT, version: raw.version, minAppVersion: min ?? '', name: raw.name.trim(),
    nodes: nodes.map((r) => r.data as WorkflowNode), edges: edges.map((r) => r.data as Workflow['edges'][number]), groups: groups.map((r) => r.data as Workflow['groups'][number]),
    annotations: annotations.map((r) => r.data as Workflow['annotations'][number]), strokes: strokes.map((r) => r.data as Workflow['strokes'][number]),
    bots: named, assets,
  };
  const ids = new Set(file.nodes.map((n) => n.id));
  if (ids.size !== file.nodes.length || file.edges.some((e) => !ids.has(e.from) || !ids.has(e.to))) return { ok: false, problem: { kind: 'invalid' } };
  if (file.nodes.some((n) => n.kind === 'agent' && n.botId && !named[n.botId])) return { ok: false, problem: { kind: 'invalid' } };
  return { ok: true, file };
}

/** each bot the file names, matched to the one bot here of that name (case and spaces aside), else none */
export function matchBots(file: WorkflowFile, bots: readonly { id: string; name: string }[]): Record<string, string> {
  const norm = (s: string) => s.trim().toLocaleLowerCase();
  const out: Record<string, string> = {};
  for (const [key, ref] of Object.entries(file.bots)) {
    const same = bots.filter((b) => norm(b.name) === norm(ref.name));
    if (same.length === 1) out[key] = same[0]!.id;
  }
  return out;
}

/** the files the file's steps use, by key (what import uploads) */
export function fileUploads(file: WorkflowFile): { key: string; asset: WorkflowFileAsset }[] {
  const keys = new Set(file.nodes.flatMap((n) => (n.kind === 'asset' && n.file && file.assets[n.file.id] ? [n.file.id] : [])));
  return [...keys].map((key) => ({ key, asset: file.assets[key]! }));
}

/**
 * The board to create from a file: each bot as chosen (none chosen: the step waits for one), and each file step with
 * its file as uploaded here (`files`, by key; not uploaded: the step waits for a file).
 */
export function workflowFromFile(file: WorkflowFile, bots: Readonly<Record<string, string>>, files: Readonly<Record<string, FileAttachment>> = {}): Pick<Workflow, 'name' | 'nodes' | 'edges' | 'groups' | 'annotations' | 'strokes'> {
  const nodes = file.nodes.map((n) => {
    if (n.kind === 'asset' && n.file) {
      const here = files[n.file.id];
      return { ...n, file: here } as WorkflowNode;
    }
    if (n.kind !== 'agent' || !n.botId) return n;
    const { botId, ...rest } = n;
    const id = bots[botId];
    return (id ? { ...rest, botId: id } : rest) as WorkflowNode;
  });
  return { name: file.name, nodes, edges: file.edges, groups: file.groups, annotations: file.annotations, strokes: file.strokes };
}
