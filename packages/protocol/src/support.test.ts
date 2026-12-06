import { describe, expect, it } from 'vitest';
import {
  CHATWOOT, CHATWOOT_PREFIX, chatwootChatUrl, chatwootMessage, chatwootSetup, chatwootToken, isChatwootClose,
  isChatwootPage, isChatwootReply, readChatwootMessage,
} from './util';

const parse = (m: string) => JSON.parse(m.slice(CHATWOOT_PREFIX.length)) as Record<string, unknown>;

describe('support chat (Chatwoot)', () => {
  it('opens AppuBot’s chat page', () => {
    expect(chatwootChatUrl()).toBe(`https://app.chatwoot.com/widget?website_token=${CHATWOOT.websiteToken}&locale=en`);
  });

  it('brings back an earlier conversation, and drops a token that isn’t one', () => {
    expect(new URL(chatwootChatUrl({ conversation: ' abc.DEF-1_2 ' })).searchParams.get('cw_conversation')).toBe('abc.DEF-1_2');
    expect(new URL(chatwootChatUrl({ conversation: 'a&b=c' })).searchParams.has('cw_conversation')).toBe(false);
  });

  it('knows Chatwoot’s pages from others', () => {
    expect(isChatwootPage(chatwootChatUrl())).toBe(true);
    expect(isChatwootPage('http://app.chatwoot.com/widget')).toBe(false);
    expect(isChatwootPage('https://app.chatwoot.com.evil.com/')).toBe(false);
    expect(isChatwootPage('https://www.chatwoot.com/')).toBe(false);
    expect(isChatwootPage('https://appu.bot')).toBe(false);
    expect(isChatwootPage('https://appubot.com')).toBe(false);
    expect(isChatwootPage('not a url')).toBe(false);
  });

  it('tells the page who is writing: the account’s id, else the email', () => {
    const [user, attrs] = chatwootSetup({ id: 'acc_1', email: ' sam+a@example.com ', name: ' Sam Lee ' }, { app: 'desktop', plan: 'pro' });
    expect(parse(user!)).toEqual({ event: 'set-user', identifier: 'acc_1', user: { email: 'sam+a@example.com', name: 'Sam Lee' } });
    expect(parse(attrs!)).toEqual({ event: 'set-custom-attributes', customAttributes: { app: 'desktop', plan: 'pro' } });
    expect(parse(chatwootSetup({ email: 'sam@example.com' })[0]!)).toMatchObject({ identifier: 'sam@example.com', user: { email: 'sam@example.com' } });
  });

  it('sets no user without an id or a real email, and skips empty attributes', () => {
    expect(chatwootSetup({ email: 'not an email', name: 'Sam' })).toEqual([]);
    expect(chatwootSetup({}, { app: 'phone' }).map(parse)).toEqual([{ event: 'set-custom-attributes', customAttributes: { app: 'phone' } }]);
  });

  it('reads the page’s messages: its token and the team’s replies', () => {
    expect(readChatwootMessage('hello')).toBeNull();
    expect(readChatwootMessage(`${CHATWOOT_PREFIX}{oops`)).toBeNull();
    expect(readChatwootMessage(42)).toBeNull();
    const loaded = readChatwootMessage(chatwootMessage('loaded', { config: { authToken: 'tok1' } }));
    expect(chatwootToken(loaded)).toBe('tok1');
    expect(chatwootToken(readChatwootMessage(chatwootMessage('setAuthCookie', { data: { widgetAuthToken: 'tok2' } })))).toBe('tok2');
    expect(chatwootToken(readChatwootMessage(chatwootMessage('setBubbleLabel', { label: 'x' })))).toBeUndefined();
    const reply = (message_type: unknown) => readChatwootMessage(chatwootMessage('onEvent', { eventIdentifier: 'chatwoot:on-message', data: { message_type } }));
    expect(isChatwootReply(reply(1))).toBe(true);
    expect(isChatwootReply(reply(0))).toBe(false);
    expect(isChatwootReply(reply(2))).toBe(false);
    expect(isChatwootReply(loaded)).toBe(false);
    expect(isChatwootClose(readChatwootMessage(`${CHATWOOT_PREFIX}{"type":"close-widget"}`))).toBe(true);
    expect(isChatwootClose(loaded)).toBe(false);
  });
});
