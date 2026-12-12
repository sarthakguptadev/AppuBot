// The Library's side panel, pure: which bots it lists and in what order, and the workflows'.

/** a bot's files in the Library: how many, and when its newest came */
export interface BotFiles { botId: string; count: number; latest: number }

/** bots listed before the rest go behind All bots */
export const SIDE_BOTS = 6;

/**
 * The bots in order: those with files first, newest file first, then the rest as they come. With more than `max`,
 * only the first `max` are listed, plus any of `keep` (the one open, the ones just picked) wherever they fall.
 */
export function sideBots<B extends { id: string }>(bots: readonly B[], files: readonly BotFiles[], keep: ReadonlySet<string>, max = SIDE_BOTS): { ordered: B[]; shown: B[] } {
  const latest = new Map(files.map((f) => [f.botId, f.latest]));
  const ordered = bots
    .map((b, n) => ({ b, n, at: latest.get(b.id) }))
    .sort((x, y) => (x.at !== undefined && y.at !== undefined ? y.at - x.at : x.at !== undefined ? -1 : y.at !== undefined ? 1 : x.n - y.n))
    .map((x) => x.b);
  if (ordered.length <= max) return { ordered, shown: ordered };
  return { ordered, shown: ordered.filter((b, n) => n < max || keep.has(b.id)) };
}

/** The place open is a bot's (or one of its folders), and that bot is gone from the computer: the Library goes back to All. */
export function placeBotGone(place: { kind: string; botId?: string }, bots: readonly { id: string }[]): boolean {
  return (place.kind === 'bot' || place.kind === 'folder') && !!place.botId && !bots.some((b) => b.id === place.botId);
}

/** a workflow's outputs in the Library: how many, and its name ('' for none) */
export interface WorkflowFiles { workflowId: string; name: string; count: number }

/** the workflows with outputs, by name (one with none first), then by id */
export function sideWorkflows(list: readonly WorkflowFiles[]): WorkflowFiles[] {
  return [...list].sort((a, b) => a.name.localeCompare(b.name) || (a.workflowId < b.workflowId ? -1 : a.workflowId > b.workflowId ? 1 : 0));
}
