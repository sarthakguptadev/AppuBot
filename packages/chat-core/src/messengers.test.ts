import { describe, expect, it } from 'vitest';
import { discordChunks, discordInviteUrl, slackChunks, slackCreateAppUrl, slackInline, slackManifest } from './messengers';

const F = '```';

describe('slack mrkdwn', () => {
  it('turns Markdown into Slack markup', () => {
    expect(slackInline('**bold** and *it* and ~~gone~~')).toBe('*bold* and _it_ and ~gone~');
    expect(slackInline('a [link](https://a.b/c?d=1) <tag> & more')).toBe('a <https://a.b/c?d=1|link> &lt;tag&gt; &amp; more');
    expect(slackInline('`x < y` stays')).toBe('`x &lt; y` stays');
    expect(slackInline('[bad](javascript:alert)')).toBe('bad');
  });

  it('turns headings bold, lists into bullets, tables into code and keeps quotes', () => {
    const md = ['# Title', '- one', '- [x] done', '', '', '| a | b |', '|---|---|', '| 1 | 2 |', '> quote & more'].join('\n');
    expect(slackChunks(md)).toEqual([['*Title*', '• one', '☑ done', '', F, 'a  b', '─  ─', '1  2', F, '> quote &amp; more'].join('\n')]);
  });

  it('keeps code blocks as they are, without the language', () => {
    expect(slackChunks([F + 'js', 'if (a < b) **x**', F].join('\n'))).toEqual([[F, 'if (a &lt; b) **x**', F].join('\n')]);
  });
});

describe('cutting long replies', () => {
  it('closes and reopens a code block cut across messages', () => {
    const md = [F + 'ts', ...Array.from({ length: 300 }, (_, i) => `line ${i}`), F].join('\n');
    const parts = discordChunks(md, 500);
    expect(parts.length).toBeGreaterThan(3);
    for (const p of parts) {
      expect(p.length).toBeLessThanOrEqual(500);
      expect((p.match(/```/g) ?? []).length % 2).toBe(0);
    }
    expect(parts.join('\n')).toContain('line 299');
  });

  it('cuts a single very long line at spaces', () => {
    const parts = slackChunks('word '.repeat(2000), 1000);
    expect(parts.every((p) => p.length <= 1000)).toBe(true);
    expect(parts.join(' ').split(/\s+/).filter(Boolean)).toHaveLength(2000);
  });

  it('leaves Discord Markdown alone', () => {
    expect(discordChunks('**bold** _it_ [l](https://x.y)')).toEqual(['**bold** _it_ [l](https://x.y)']);
  });
});

describe('setup links', () => {
  it('fills Slack\'s create-an-app page from the bot', () => {
    const m = slackManifest({ name: 'Ledger Pro', job: 'Keeps the books', color: '#3B82F6' }) as any;
    expect(m.display_information).toEqual({ name: 'Ledger Pro', description: 'Keeps the books', background_color: '#3B82F6' });
    expect(m.features.bot_user.display_name).toBe('ledger-pro');
    expect(m.settings.socket_mode_enabled).toBe(true);
    expect(m.settings.event_subscriptions.bot_events).toEqual(['app_mention', 'message.im']);
    const url = new URL(slackCreateAppUrl({ name: 'Ledger' }));
    expect(url.origin + url.pathname).toBe('https://api.slack.com/apps');
    expect(JSON.parse(url.searchParams.get('manifest_json')!).display_information.name).toBe('Ledger');
  });

  it('adds a Discord bot with the permissions it needs', () => {
    const url = new URL(discordInviteUrl('123'));
    expect(url.searchParams.get('client_id')).toBe('123');
    expect(url.searchParams.get('scope')).toBe('bot');
    expect(BigInt(url.searchParams.get('permissions')!) & (1n << 11n)).toBe(1n << 11n);
  });
});
