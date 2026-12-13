/**
 * Claude Code's model list. Claude Code lists Default and the newest model of each family (Fable, Opus, Sonnet,
 * Haiku) by itself, so a new model appears without a release. `CLAUDE_MODEL_CATALOG` adds the older versions still on
 * offer, newest first. A model that runs at two context windows has a row for each, the wider one's id ending in
 * `[1m]`; the pickers show the pair as one model with a Context Window choice (`agentModels.ts`).
 *
 * The catalog reaches Claude Code through `claudeSessionSettings`, as the `modelPicker` setting every Claude session
 * starts with (agent-runtime `providerSessionMeta`; nothing is written to disk). Claude Code puts those rows after its
 * own, leaves out any its own rows already cover (Opus 5.5 is its `opus`) and any the account can't use. Versions
 * before 2.1.242 ignore the setting and list only the rows they come with.
 *
 * `tidyModels` names and orders a list as an agent reports it; `modelDisplayName` names a model id seen on its own.
 */
import { labelFreeModels } from './freeModels';

export const CLAUDE_MODEL_CATALOG: readonly { model: string; label: string }[] = [
  { model: 'claude-fable-5-1', label: 'Fable 5.1' },
  { model: 'claude-fable-5', label: 'Fable 5' },
  { model: 'claude-opus-5-5', label: 'Opus 5.5' },
  { model: 'claude-opus-5', label: 'Opus 5' },
  { model: 'claude-opus-4-8', label: 'Opus 4.8' },
  { model: 'claude-opus-4-7', label: 'Opus 4.7' },
  { model: 'claude-opus-4-6', label: 'Opus 4.6' },
  { model: 'claude-opus-4-6[1m]', label: 'Opus 4.6 (1M)' },
  { model: 'claude-opus-4-5', label: 'Opus 4.5' },
  { model: 'claude-sonnet-5', label: 'Sonnet 5' },
  { model: 'claude-sonnet-4-6', label: 'Sonnet 4.6' },
  { model: 'claude-sonnet-4-6[1m]', label: 'Sonnet 4.6 (1M)' },
  { model: 'claude-haiku-4-5', label: 'Haiku 4.5' },
];

/**
 * The settings a Claude Code session starts with: the catalog's rows as extra picker rows, narrowed by `keep`
 * (AppuBot AI keeps the Sonnet and Haiku rows its launch bonus pays for).
 */
export function claudeSessionSettings(keep: (model: string) => boolean = () => true): { modelPicker: { options: { model: string; label: string }[] } } {
  const options = CLAUDE_MODEL_CATALOG.filter((row) => keep(row.model)).map((row) => ({ ...row }));
  return { modelPicker: { options } };
}

/** Claude's model families, strongest first: the order the pickers list them in. */
const FAMILIES = ['fable', 'opus', 'sonnet', 'haiku'];

/** Claude Code's alias ids and what it calls them (`default` is its "Default" row). */
const ALIASES = new Map([
  ['default', 'Default'],
  ['fable', 'Fable'],
  ['opus', 'Opus'],
  ['sonnet', 'Sonnet'],
  ['haiku', 'Haiku'],
  ['opusplan', 'Opus Plan'],
]);

interface VersionedId {
  family: string;
  major: string;
  minor?: string;
}

/** "claude-opus-4-6" -> opus 4.6; undefined for anything not shaped claude-<family>-<n>[-<n>]. */
function readVersionedId(id: string): VersionedId | undefined {
  const parts = /^claude-([a-z]+)-(\d+)(?:-(\d+))?$/.exec(id);
  if (!parts) return undefined;
  return { family: parts[1]!, major: parts[2]!, ...(parts[3] !== undefined ? { minor: parts[3] } : {}) };
}

/** opus 4.6 -> "Opus 4.6" */
function versionLabel({ family, major, minor }: VersionedId): string {
  const name = family.charAt(0).toUpperCase() + family.slice(1);
  return minor === undefined ? `${name} ${major}` : `${name} ${major}.${minor}`;
}

/**
 * The model an alias row runs, from its description ("Sonnet 5.5 · Efficient for routine tasks" -> "Sonnet 5.5"),
 * when the description leads with the alias's own family and a version.
 */
function describedVersion(description: unknown, alias: string): string | undefined {
  if (typeof description !== 'string') return undefined;
  const lead = description.split(' · ')[0]!.trim();
  if (!lead.startsWith(`${alias} `)) return undefined;
  return /^\d+(\.\d+)?$/.test(lead.slice(alias.length + 1)) ? lead : undefined;
}

/**
 * A row with a name people can read: an alias named by its family alone ("Sonnet") takes the version its description
 * names; a row still named by its raw id (`claude-opus-4-6`) becomes "Opus 4.6". Anything else is left as it is.
 */
function withReadableName<T extends { id: string; name: string }>(row: T): T {
  if (ALIASES.get(row.id) === row.name) {
    const version = describedVersion((row as { description?: unknown }).description, row.name);
    if (version) return { ...row, name: version };
  }
  if (row.name !== row.id) return row;
  const versioned = readVersionedId(row.id);
  return versioned ? { ...row, name: versionLabel(versioned) } : row;
}

/** Where a row of Claude's goes: its family, its version as a number (4.6 -> 4.06) and whether it is a wider-context row. */
interface FamilyPlace {
  family: number;
  version: number;
  wider: boolean;
}

/**
 * A family row's place, from its id (with or without a context-window suffix such as `[1m]`) or, for an alias id
 * (`opus`), the version in its name ("Opus 5.5"). Undefined for rows outside the four families.
 */
function familyPlace(row: { id: string; name: string }): FamilyPlace | undefined {
  const base = row.id.replace(/\[[^\]]*\]$/, '');
  const versioned = readVersionedId(base);
  const family = FAMILIES.indexOf(versioned ? versioned.family : base);
  if (family < 0) return undefined;
  const [major, minor] = versioned ? [versioned.major, versioned.minor] : (/(\d+)(?:\.(\d+))?/.exec(row.name)?.slice(1, 3) ?? []);
  return { family, version: Number(major ?? 0) + Number(minor ?? 0) / 100, wider: base !== row.id };
}

const byPlace = (a: FamilyPlace, b: FamilyPlace): number => a.family - b.family || b.version - a.version || Number(a.wider) - Number(b.wider);

/**
 * Tidies a model list as an agent reports it. Rows get readable names (`withReadableName`). In Claude's list (one with
 * family rows) the family rows follow everything else (Default): Fable, Opus, Sonnet, Haiku, newest first, a model's
 * wider-context row right after its own. Other agents' lists stay in order; OpenCode's free models are labelled
 * and put first (`freeModels.ts`).
 */
export function tidyModels<T extends { id: string; name: string }>(models: T[]): T[] {
  const withFree = labelFreeModels(models);
  if (withFree !== models) return withFree;
  const named = models.map((row) => withReadableName(row));
  const placed = named.map((row) => ({ row, place: familyPlace(row) }));
  if (placed.every((p) => !p.place)) return named;
  const rest = placed.filter((p) => !p.place).map((p) => p.row);
  const family = placed
    .filter((p): p is { row: T; place: FamilyPlace } => !!p.place)
    .sort((a, b) => byPlace(a.place, b.place))
    .map((p) => p.row);
  return [...rest, ...family];
}

/** What an id may carry around the model's own name: a Bedrock/Vertex prefix, a version tag, a date. */
const ID_DECORATIONS = [/^(?:[a-z]{2,4}\.)?anthropic\./, /-v\d+(?::\d+)?$/, /@\d{8}$/, /-\d{8}$/];
const WIDE_SUFFIX = /\[1m\]$/i;

/**
 * A model's name for people when no list names it (a model set before the list arrived, one the account's list
 * leaves out, AppuBot AI's `claude-haiku-5-5`): the catalog's label; else a Claude id read as family and version
 * (`claude-haiku-5-5` -> "Haiku 5.5", also with a date, a `[1m]` suffix or a Bedrock/Vertex prefix); else an alias's
 * name ("sonnet" -> "Sonnet"). Any other id comes back unchanged.
 */
export function modelDisplayName(id: string): string {
  const listed = CLAUDE_MODEL_CATALOG.find((row) => row.model === id);
  if (listed) return listed.label;
  const wide = WIDE_SUFFIX.test(id) ? ' (1M)' : '';
  const bare = ID_DECORATIONS.reduce((rest, decoration) => rest.replace(decoration, ''), id.replace(WIDE_SUFFIX, ''));
  const alias = ALIASES.get(bare);
  if (alias !== undefined) return alias + wide;
  const versioned = readVersionedId(bare);
  if (versioned && FAMILIES.includes(versioned.family)) return versionLabel(versioned) + wide;
  return id;
}
