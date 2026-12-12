/**
 * The bot directory in the browser preview: an index in the shape appu.bot/directory/index.json has, and the bot
 * files it points at.
 */
const AUTHOR = { name: 'AppuBot', x: 'AppuBot_', url: null, official: true };
const at = '2026-12-06T14:00:00Z';
const entry = (slug: string, name: string, description: string, category: string, shape: string, color: string, apps: string[], routines: { name: string; schedule: string }[], adds: number) => ({
  slug, name, description, category, tags: [], look: { shape, color }, author: AUTHOR, version: '1.0.0', routines, apps, approval: 'ask', adds,
  publishedAt: at, updatedAt: at, page: 'https://appu.bot/directory/' + slug, file: 'https://appu.bot/directory/' + slug + '.appubot', sha256: '', cover: null,
});

export const MOCK_DIRECTORY_INDEX = {
  version: 1,
  updatedAt: '2026-12-06T15:00:00Z',
  categories: [
    { id: 'productivity', name: 'Productivity', count: 2 }, { id: 'email', name: 'Email', count: 1 }, { id: 'research', name: 'Research', count: 2 },
    { id: 'finance', name: 'Finance', count: 1 }, { id: 'shopping', name: 'Shopping', count: 1 }, { id: 'careers', name: 'Careers', count: 1 },
    { id: 'marketing', name: 'Marketing', count: 0 }, { id: 'developer', name: 'Developer', count: 1 }, { id: 'personal', name: 'Personal', count: 1 },
  ],
  bots: [
    entry('news-brief', 'News Brief', 'A short brief of the news you care about, every morning.', 'research', 'hex', '#1FBFAE', [], [{ name: 'Morning brief', schedule: '0 8 * * *' }], 1240),
    entry('inbox-cleaner', 'Inbox Cleaner', 'Labels, archives and sums up your inbox twice a day.', 'email', 'squircle', '#2E8EFF', ['gmail'], [{ name: 'Tidy inbox', schedule: '0 9,17 * * 1-5' }], 860),
    entry('deal-watcher', 'Deal Watcher', 'Watches the things you want and tells you when the price drops.', 'shopping', 'drop', '#FFA826', [], [{ name: 'Check prices', schedule: '0 */6 * * *' }], 412),
    entry('job-scout', 'Job Scout', 'Finds new roles that match what you want, every weekday.', 'careers', 'shield', '#9A68FF', ['gmail'], [{ name: 'New roles', schedule: '30 8 * * 1-5' }], 305),
    entry('site-audit', 'Site Audit', 'Checks your site for broken links, slow pages and SEO issues.', 'developer', 'square', '#16C47A', [], [], 198),
    entry('meal-planner', 'Meal Planner', 'Plans the week’s meals and writes the shopping list.', 'personal', 'egg', '#FF4FA8', [], [{ name: 'Sunday plan', schedule: '0 10 * * 0' }], 176),
    entry('reading-list', 'Reading List', 'Keeps your saved articles and sends a digest on Fridays.', 'research', 'cloud', '#F28327', ['notion'], [{ name: 'Friday digest', schedule: '0 17 * * 5' }], 121),
    entry('expense-sorter', 'Expense Sorter', 'Sorts receipts from your mail into a monthly sheet.', 'finance', 'pill', '#A0764F', ['gmail', 'googlesheets'], [{ name: 'Month end', schedule: '0 9 1 * *' }], 98),
    entry('meeting-prep', 'Meeting Prep', 'Reads tomorrow’s meetings and writes you a one-page brief.', 'productivity', 'octagon', '#FF4A5A', ['googlecalendar', 'gmail'], [{ name: 'Evening prep', schedule: '0 18 * * 1-5' }], 87),
  ],
};

const file = (slug: string, extra: Record<string, unknown>) => {
  const e = MOCK_DIRECTORY_INDEX.bots.find((b) => b.slug === slug)!;
  return JSON.stringify({
    format: 'appubot.bot/v1', version: e.version, name: e.name, look: { color: e.look.color, shape: e.look.shape }, description: e.description,
    category: e.category, author: { name: e.author.name, x: e.author.x }, apps: e.apps.map((id) => ({ id })),
    routines: e.routines.map((r) => ({ ...r, prompt: 'Run ' + r.name.toLowerCase() + '.', deliverTo: 'notify' })),
    suggested: { agent: 'claude-code', model: 'claude-sonnet-4-5' }, ...extra,
  });
};

export const MOCK_DIRECTORY_FILES: Record<string, string> = Object.fromEntries(MOCK_DIRECTORY_INDEX.bots.map((b) => [b.slug, file(b.slug, {
  instructions: 'You are ' + b.name + '. ' + b.description,
  skills: [{ name: 'House style', description: 'How replies read', body: 'Short lines. Links at the end.' }],
  approval: b.slug === 'inbox-cleaner' ? 'full' : 'ask',
  about: b.slug === 'news-brief' ? 'Reads the sources you pick and writes a five-minute brief. Ask it to add or drop a topic any time.' : '',
})]));

const COMMIT = 'c82f95bc9d46711013adb11f692bcd915f559ce0';
const skill = (slug: string, name: string, line: string, category: string, color: string, author: string, path: string) => ({
  slug, folder: slug, name, line, about: [line], category, color, author: { name: author, url: 'https://github.com/' + author.toLowerCase().replace(/\s+/g, '') },
  licence: { name: 'Apache License 2.0', spdx: 'Apache-2.0', file: path + '/LICENSE.txt' }, repo: 'anthropics/skills', commit: COMMIT, path, added: '2026-12-08',
});

/** the Marketplace's skills in the browser preview, in the shape appu.bot/skills/index.json has */
export const MOCK_SKILLS_INDEX = {
  version: 1,
  updatedAt: '2026-12-12T06:00:00Z',
  categories: [
    { id: 'design', name: 'Design' }, { id: 'documents', name: 'Documents' }, { id: 'writing', name: 'Writing' },
    { id: 'research', name: 'Research' }, { id: 'marketing', name: 'Marketing' }, { id: 'planning', name: 'Planning' },
  ],
  skills: [
    skill('pdf', 'PDF', 'Read, fill, merge and make PDF files.', 'documents', '#E5484D', 'Anthropic', 'skills/pdf'),
    skill('docx', 'DOCX', 'Write and edit Word documents, tracked changes included.', 'documents', '#2F6FEB', 'Anthropic', 'skills/docx'),
    skill('xlsx', 'XLSX', 'Build spreadsheets with formulas, charts and clean formatting.', 'documents', '#1F9D55', 'Anthropic', 'skills/xlsx'),
    skill('pptx', 'PPTX', 'Make and edit slide decks.', 'documents', '#E8692C', 'Anthropic', 'skills/pptx'),
    skill('frontend-design', 'Frontend Design', 'Build pages and app screens that look designed, not generated.', 'design', '#8B5CF6', 'Anthropic', 'skills/frontend-design'),
    skill('canvas-design', 'Canvas Design', 'Make posters and art as PNG and PDF files.', 'design', '#EC4899', 'Anthropic', 'skills/canvas-design'),
    skill('copywriting', 'Copywriting', 'Write landing pages, headlines and calls to action that convert.', 'marketing', '#6366F1', 'Corey Haines', 'skills/copywriting'),
    skill('brainstorming', 'Brainstorming', 'Turn a rough idea into a plan through questions, one at a time.', 'planning', '#16A34A', 'Jesse Vincent', 'skills/brainstorming'),
  ],
};
