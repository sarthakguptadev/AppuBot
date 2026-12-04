/** The Slack and Discord clients' reading of what their services send, without a network. */
import { describe, expect, it } from 'vitest';
import { DiscordClient } from './discordClient';
import { SignInError, type Inbound, type TransportDeps } from './messengers';
import { SlackClient } from './slackClient';

function deps(answers: Record<string, unknown> = {}) {
  const got: Inbound[] = [];
  const statuses: string[] = [];
  const buttons: unknown[] = [];
  const calls: { url: string; body?: unknown }[] = [];
  const fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body });
    const key = Object.keys(answers).find((k) => url.includes(k));
    const a = key ? answers[key] : { ok: true };
    return new Response(JSON.stringify(a), { status: (a as { status?: number })?.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof globalThis.fetch;
  const d: TransportDeps = {
    fetch,
    events: { status: (s) => statuses.push(s), failed: () => undefined, message: (m) => got.push(m), button: (b) => buttons.push(b), log: () => undefined },
  };
  return { d, got, statuses, buttons, calls };
}

const tick = () => new Promise((r) => setTimeout(r, 5));

describe('Slack', () => {
  const make = () => {
    const x = deps({ 'users.info': { ok: true, user: { profile: { display_name: 'Asha' } } } });
    const c = new SlackClient({ bot: 'xoxb-test', app: 'xapp-test' }, x.d);
    const sent: string[] = [];
    Object.assign(c, { me: { userId: 'UBOT', teamId: 'T1' }, ws: { send: (s: string) => sent.push(s), close: () => undefined } });
    const frame = (o: unknown) => (c as unknown as { onFrame(r: string): void }).onFrame(JSON.stringify(o));
    return { c, x, sent, frame };
  };

  it('acknowledges every envelope and takes a mention once, answering in its thread', async () => {
    const { x, sent, frame } = make();
    const ev = { envelope_id: 'e1', type: 'events_api', payload: { event_id: 'Ev1', event: { type: 'app_mention', user: 'U1', text: '<@UBOT> hello &amp; bye', ts: '1.1', channel: 'C1' } } };
    frame(ev);
    frame({ ...ev, envelope_id: 'e2' });
    await tick();
    expect(sent).toEqual([JSON.stringify({ envelope_id: 'e1' }), JSON.stringify({ envelope_id: 'e2' })]);
    expect(x.got).toEqual([{ place: { conv: 'C1', replyTo: '1.1', thread: '1.1' }, user: { id: 'U1', name: 'Asha' }, text: 'hello & bye', files: [] }]);
  });

  it('takes direct messages but not its own, other bots\' or edits', async () => {
    const { x, frame } = make();
    const dm = (event: Record<string, unknown>, id: string) => frame({ type: 'events_api', payload: { event_id: id, event: { type: 'message', channel_type: 'im', ts: '2.1', channel: 'D1', ...event } } });
    dm({ user: 'U1', text: 'hi' }, 'a');
    dm({ user: 'UBOT', text: 'me' }, 'b');
    dm({ user: 'U2', bot_id: 'B9', text: 'bot' }, 'c');
    dm({ user: 'U1', subtype: 'message_changed', text: 'edit' }, 'd');
    await tick();
    expect(x.got.map((g) => [g.text, g.place])).toEqual([['hi', { conv: 'D1', replyTo: '2.1' }]]);
  });

  it('turns a button press into its data and the message it is on', async () => {
    const { x, frame } = make();
    frame({ envelope_id: 'e', type: 'interactive', payload: { type: 'block_actions', user: { id: 'U1' }, actions: [{ action_id: 'q:1' }], channel: { id: 'C1' }, message: { ts: '3.1', thread_ts: '1.1' } } });
    await tick();
    expect(x.buttons).toEqual([{ place: { conv: 'C1', thread: '1.1' }, user: { id: 'U1', name: 'Asha' }, data: 'q:1', ref: '3.1' }]);
  });

  it('says the tokens are wrong when Slack refuses them', async () => {
    const x = deps({ 'auth.test': { ok: false, error: 'invalid_auth' } });
    await expect(new SlackClient({ bot: 'xoxb-bad', app: 'xapp-bad' }, x.d).start()).rejects.toBeInstanceOf(SignInError);
  });
});

describe('Discord', () => {
  const make = () => {
    const x = deps();
    const c = new DiscordClient('a.b.c', x.d);
    Object.assign(c, { me: { id: '42', username: 'ledger' } });
    const dispatch = (type: string, d: unknown) => (c as unknown as { dispatch(t: string, d: unknown): void }).dispatch(type, d);
    return { c, x, dispatch };
  };
  const msg = (o: Record<string, unknown>) => ({ id: 'm1', channel_id: 'c1', author: { id: '7', username: 'asha', global_name: 'Asha' }, content: '', attachments: [], mentions: [], ...o });

  it('takes direct messages and mentions in a server, nothing else', () => {
    const { x, dispatch } = make();
    dispatch('MESSAGE_CREATE', msg({ content: 'hi' }));
    dispatch('MESSAGE_CREATE', msg({ guild_id: 'g', content: 'not for you' }));
    dispatch('MESSAGE_CREATE', msg({ guild_id: 'g', content: '<@42> for you', mentions: [{ id: '42' }] }));
    dispatch('MESSAGE_CREATE', msg({ author: { id: '42', username: 'ledger' }, content: 'me' }));
    dispatch('MESSAGE_CREATE', msg({ author: { id: '8', username: 'b', bot: true }, content: 'a bot' }));
    expect(x.got.map((g) => g.text)).toEqual(['hi', 'for you']);
    expect(x.got[0]).toMatchObject({ place: { conv: 'c1', replyTo: 'm1' }, user: { id: '7', name: 'Asha' } });
  });

  it('is connected once ready, and remembers the session to resume', () => {
    const { c, x, dispatch } = make();
    dispatch('READY', { session_id: 's1', resume_gateway_url: 'wss://r', user: { id: '42', username: 'ledger' } });
    expect(x.statuses).toEqual(['connected']);
    expect((c as unknown as { session: unknown }).session).toEqual({ id: 's1', url: 'wss://r' });
  });

  it('acknowledges a button press and hands it on', async () => {
    const { x, dispatch } = make();
    dispatch('INTERACTION_CREATE', { id: 'i1', token: 'tok', type: 3, data: { custom_id: 'p:allow' }, channel_id: 'c1', message: { id: 'm9' }, member: { user: { id: '7', username: 'asha' } } });
    await tick();
    expect(x.calls[0]!.url).toBe('https://discord.com/api/v10/interactions/i1/tok/callback');
    expect(x.buttons).toEqual([{ place: { conv: 'c1' }, user: { id: '7', name: 'asha' }, data: 'p:allow', ref: 'm9' }]);
  });

  it('says the token is wrong when Discord refuses it', async () => {
    const x = deps({ '/users/@me': { status: 401, message: '401: Unauthorized' } });
    await expect(new DiscordClient('bad', x.d).start()).rejects.toBeInstanceOf(SignInError);
  });
});
