import { describe, expect, it } from 'vitest';
import { BOT_FILE_FORMAT, BotFileError, BotFileSchema, botFileFrom, botFileName, botFileText, directoryBotFileUrl, parseBotFile, parseDirectoryIndex, scrubBotText, type BotFileSource } from './botFile';
import { BotSchema, RoutineSchema } from './entities';

const bot = BotSchema.parse({
  id: 'bot_ada', slug: 'ada', name: 'Ada', color: '#1FBFAE', shape: 'hex', job: 'Sorts my inbox every morning',
  instructions: 'Read Gmail, label what matters and write me a short summary.', providerId: 'claude-code', modelId: 'claude-sonnet-4-5',
  modeId: 'bypassPermissions', workspace: '/Users/sarthak/AppuBot/ada', computerUse: true, appsOff: ['slack'],
  passwordVaults: ['vault-1'], memberId: 'member_9', pinned: true, chief: true, createdAt: 1, updatedAt: 2,
});
const routine = (over: Record<string, unknown> = {}) => RoutineSchema.parse({ id: 'r1', botId: 'bot_ada', name: 'Morning sort', prompt: 'Sort the inbox.', schedule: '0 8 * * 1-5', deliverTo: 'notify', enabled: true, lastThreadId: 'thread_secret', createdAt: 1, updatedAt: 1, ...over });
const source = (over: Partial<BotFileSource> = {}): BotFileSource => ({ bot, skills: [{ name: 'Label mail', description: 'How labels work', body: 'Use the label Important.', source: 'user' }], routines: [routine()], apps: ['gmail'], ...over });

/** everything in the file as one string, to look for what must never be there */
const all = (v: unknown) => JSON.stringify(v);

describe('botFileFrom', () => {
  it('makes a file that parses, with what a bot is', () => {
    const file = botFileFrom(source());
    expect(BotFileSchema.parse(JSON.parse(botFileText(file)))).toEqual(file);
    expect(file).toMatchObject({
      format: BOT_FILE_FORMAT, version: '1.0.0', name: 'Ada', description: 'Sorts my inbox every morning',
      look: { color: '#1FBFAE', shape: 'hex' }, suggested: { agent: 'claude-code', model: 'claude-sonnet-4-5' },
      apps: [{ id: 'gmail' }], computerUse: true, approval: 'full',
      skills: [{ name: 'Label mail', description: 'How labels work', body: 'Use the label Important.' }],
      routines: [{ name: 'Morning sort', prompt: 'Sort the inbox.', schedule: '0 8 * * 1-5', deliverTo: 'notify' }],
    });
  });

  it('carries none of the bot\'s own fields beyond the schema (ids, folder, pins, team member, vaults, apps off)', () => {
    const file = botFileFrom(source());
    const text = all(file);
    for (const leak of ['bot_ada', '/Users/sarthak', 'member_9', 'vault-1', 'slack', 'pinned', 'chief', 'workspace', 'createdAt']) expect(text).not.toContain(leak);
    expect(Object.keys(file).sort()).toEqual(['about', 'approval', 'apps', 'computerUse', 'description', 'format', 'instructions', 'look', 'name', 'routines', 'skills', 'suggested', 'version']);
  });

  it('strips memory', () => {
    const file = botFileFrom({ ...source(), memory: '# Ada\n- The user banks with HDFC' } as BotFileSource);
    expect(all(file)).not.toContain('HDFC');
    expect(file).not.toHaveProperty('memory');
  });

  it('strips About you', () => {
    const file = botFileFrom({ ...source(), aboutYou: 'I am Sarthak, I live in Delhi' } as BotFileSource);
    expect(all(file)).not.toContain('Delhi');
  });

  it('strips the person\'s own words wherever they stand (their name, their email)', () => {
    const file = botFileFrom(source({ bot: { ...bot, instructions: 'Write to Sarthak at sarthak@example.com every day.' } }), { words: ['Sarthak', 'sarthak@example.com'] });
    expect(all(file)).not.toMatch(/sarthak/i);
  });

  it('strips chats and threads, routines\' last runs included', () => {
    const file = botFileFrom({ ...source(), threads: [{ id: 'thread_secret', title: 'My salary talk' }], chats: ['hello'] } as BotFileSource);
    expect(all(file)).not.toContain('thread_secret');
    expect(all(file)).not.toContain('salary');
  });

  it('strips Vault items and password vaults', () => {
    const file = botFileFrom({ ...source(), vault: [{ id: 'v1', name: 'Bank', password: 'hunter2hunter2' }] } as BotFileSource);
    expect(all(file)).not.toContain('hunter2');
    expect(all(file)).not.toContain('vault-1');
  });

  it('strips keys pasted into instructions, skills and routines', () => {
    const keys = ['sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123', 'ghp_abcdefghijklmnopqrstuvwxyz0123456789', 'AKIAIOSFODNN7EXAMPLE', 'AIzaSyA1234567890abcdefghijklmnopqrstuv', 'sk_live_abcdefghijklmnop1234', 'xoxb-1234567890-abcdefghij'];
    const file = botFileFrom(source({
      bot: { ...bot, instructions: 'Use ' + keys[0] + ' and ' + keys[1] },
      skills: [{ name: 'Cloud', body: 'Key: ' + keys[2] + ' then ' + keys[3] }],
      routines: [routine({ prompt: 'Charge with ' + keys[4] + ' and post with ' + keys[5] })],
    }));
    for (const k of keys) expect(all(file)).not.toContain(k);
    expect(file.instructions).toContain('[removed]');
  });

  it('strips tokens: bearer, JWTs, Telegram bot tokens, key=value and URL secrets', () => {
    const text = [
      'Authorization: Bearer abcdefghijklmnopqrstuvwxyz123456',
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
      '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw1',
      'api_key = "q8w7e6r5t4y3u2i1"',
      'password: correcthorsebattery',
      'https://ada:pa55w0rd@example.com/feed',
      'https://example.com/rss?token=abcdef123456&x=1',
      '-----BEGIN RSA PRIVATE KEY-----\nMIIEow\n-----END RSA PRIVATE KEY-----',
    ].join('\n');
    const out = scrubBotText(text);
    for (const leak of ['abcdefghijklmnopqrstuvwxyz123456', 'eyJhbGciOiJIUzI1NiJ9', 'AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw1', 'q8w7e6r5t4y3u2i1', 'correcthorsebattery', 'pa55w0rd', 'abcdef123456', 'MIIEow']) expect(out).not.toContain(leak);
    expect(out).toContain('https://ada:[removed]@example.com/feed');
    expect(out).toContain('?token=[removed]&x=1');
  });

  it('strips Telegram, Slack and Discord links: channels, webhooks and bot URLs', () => {
    const file = botFileFrom({
      ...source({ bot: { ...bot, instructions: 'Post to https://hooks.slack.com/services/T000/B000/XXXXXXXX and https://discord.com/api/webhooks/123/abc-def and https://api.telegram.org/bot123:AAA/sendMessage' } }),
      channels: [{ id: 'telegram', botUsername: 'ada_private_bot', allowedUsers: ['555'] }],
    } as BotFileSource);
    for (const leak of ['hooks.slack.com/services', 'discord.com/api/webhooks', 'api.telegram.org/bot', 'ada_private_bot']) expect(all(file)).not.toContain(leak);
  });

  it('strips files: the folder\'s files, a skill\'s other files and a picture character', () => {
    const file = botFileFrom({
      ...source({
        bot: { ...bot, characterId: 'char_photo' },
        character: { id: 'char_photo', name: 'Me', body: 'M10 10 L90 10 Z', face: { x: 50, y: 40, s: 1 }, source: 'imported', photo: true, createdAt: 1 },
        skills: [{ name: 'Report', body: 'Write it.', files: ['template.docx'] } as never],
      }),
      files: [{ name: 'passport.pdf' }],
    } as BotFileSource);
    expect(all(file)).not.toContain('passport');
    expect(all(file)).not.toContain('template.docx');
    expect(file.look.character).toBeUndefined();
  });

  it('keeps a silhouette character it wears', () => {
    const file = botFileFrom(source({ bot: { ...bot, characterId: 'char_1' }, character: { id: 'char_1', name: 'Fox', body: 'M10 10 L90 10 L50 90 Z', face: { x: 50, y: 40, s: 1 }, source: 'generated', createdAt: 1 } }));
    expect(file.look.character).toEqual({ name: 'Fox', body: 'M10 10 L90 10 L50 90 Z', face: { x: 50, y: 40, s: 1 } });
  });

  it('strips the person\'s own paths: the bot\'s folder and home folders on every system', () => {
    const file = botFileFrom(source({ bot: { ...bot, instructions: 'Save to /Users/sarthak/AppuBot/ada/out, read /home/sarthak/notes.md, C:\\Users\\Sarthak\\Desktop\\a.txt and /root/x' } }));
    expect(file.instructions).not.toMatch(/sarthak/i);
    expect(file.instructions).not.toContain('/root');
    expect(file.instructions).toContain('~/AppuBot/out');
    expect(file.instructions).toContain('~/notes.md');
  });

  it('keeps only this bot\'s routines with a plain schedule, and only its own skills', () => {
    const file = botFileFrom(source({
      routines: [routine(), routine({ id: 'r2', botId: 'bot_other', name: 'Other' }), routine({ id: 'r3', schedule: '@daily', name: 'Odd' })],
      skills: [{ name: 'Mine', body: 'x', source: 'user' }, { name: 'Built in', body: 'y', source: 'bundled' }, { name: 'Empty', body: '' }],
    }));
    expect(file.routines.map((r) => r.name)).toEqual(['Morning sort']);
    expect(file.skills.map((s) => s.name)).toEqual(['Mine']);
  });

  it('takes a skill\'s front matter off its body', () => {
    const file = botFileFrom(source({ skills: [{ name: 'S', body: '---\nname: S\ndescription: d\n---\nDo it.' }] }));
    expect(file.skills[0]!.body).toBe('Do it.');
  });
});

describe('parseBotFile', () => {
  const good = botFileText(botFileFrom(source()));

  it('reads a file back', () => {
    expect(parseBotFile(good).name).toBe('Ada');
  });

  it('drops what isn\'t in the schema, whatever a file says', () => {
    const doctored = { ...JSON.parse(good), memory: 'secret memory', vault: [{ password: 'x' }], workspace: '/Users/a', id: 'bot_x' };
    const file = parseBotFile(JSON.stringify(doctored));
    expect(all(file)).not.toContain('secret memory');
    expect(file).not.toHaveProperty('workspace');
    expect(file).not.toHaveProperty('id');
  });

  it('refuses what isn\'t a bot file, a newer format and an oversized file', () => {
    const reason = (raw: string) => { try { parseBotFile(raw); return 'ok'; } catch (e) { return (e as BotFileError).reason; } };
    expect(reason('')).toBe('empty');
    expect(reason('not json')).toBe('not-json');
    expect(reason('{"name":"x"}')).toBe('not-a-bot-file');
    expect(reason('{"format":"appubot.bot/v2","name":"x"}')).toBe('newer');
    expect(reason('{"format":"appubot.bot/v1"}')).toBe('invalid');
    expect(reason(JSON.stringify({ format: BOT_FILE_FORMAT, name: 'x', instructions: 'a'.repeat(600_000) }))).toBe('too-large');
  });

  it('keeps unreadable optional parts out instead of failing', () => {
    const file = parseBotFile(JSON.stringify({ format: BOT_FILE_FORMAT, name: 'X', look: { color: 'red', shape: 'blob' }, approval: 'god', category: 'weird', author: { name: 'A', url: 'javascript:alert(1)' } }));
    expect(file.look).toEqual({ color: '#F28327', shape: 'circle' });
    expect(file.approval).toBe('ask');
    expect(file.category).toBeUndefined();
    expect(file.author).toEqual({ name: 'A' });
  });

  it('refuses a routine whose schedule isn\'t plain cron', () => {
    expect(() => parseBotFile(JSON.stringify({ format: BOT_FILE_FORMAT, name: 'X', routines: [{ name: 'r', prompt: 'p', schedule: '$(rm -rf ~)' }] }))).toThrow(BotFileError);
  });
});

describe('names and addresses', () => {
  it('names the file after the bot', () => {
    expect(botFileName({ name: 'Café Brief!' })).toBe('cafe-brief.appubot');
    expect(botFileName({ name: '🤖' })).toBe('bot.appubot');
  });

  it('builds the directory address only for a real slug', () => {
    expect(directoryBotFileUrl('news-brief')).toBe('https://appu.bot/directory/news-brief.appubot');
    expect(directoryBotFileUrl('../etc')).toBeNull();
    expect(directoryBotFileUrl('a')).toBeNull();
    expect(directoryBotFileUrl('News')).toBeNull();
  });
});

describe('parseDirectoryIndex', () => {
  const entry = { slug: 'news-brief', name: 'News Brief', description: 'A short brief.', category: 'research', tags: ['news'], look: { character: 'hex', color: '#1FBFAE' }, author: { name: 'AppuBot', x: 'AppuBot_', url: null, official: true }, version: '1.0.0', routines: [{ name: 'Morning brief', schedule: '0 8 * * *' }], apps: ['gmail'], approval: 'full', adds: 120, publishedAt: '2026-12-06T14:00:00Z', updatedAt: '2026-12-06T14:00:00Z', page: 'https://appu.bot/directory/news-brief', file: 'https://appu.bot/directory/news-brief.appubot', sha256: 'ab', cover: 'https://evil.example/x.png' };

  it('reads the list, a shape named as character included, and drops a cover from elsewhere', () => {
    const index = parseDirectoryIndex({ version: 1, updatedAt: '2026-12-06T15:00:00Z', categories: [{ id: 'research', name: 'Research', count: 1 }], bots: [entry] });
    expect(index.bots[0]).toMatchObject({ slug: 'news-brief', look: { shape: 'hex', color: '#1FBFAE' }, approval: 'full', adds: 120, apps: ['gmail'] });
    expect(index.bots[0]!.cover).toBeUndefined();
    expect(index.categories).toEqual([{ id: 'research', name: 'Research', count: 1 }]);
  });

  it('leaves out a bot that doesn\'t read and repeats, and refuses another version', () => {
    const index = parseDirectoryIndex({ version: 1, bots: [entry, { ...entry, slug: '../x' }, entry, { name: 'no slug' }] });
    expect(index.bots).toHaveLength(1);
    expect(() => parseDirectoryIndex({ version: 2, bots: [] })).toThrow(BotFileError);
    expect(() => parseDirectoryIndex('nope')).toThrow(BotFileError);
  });
});
