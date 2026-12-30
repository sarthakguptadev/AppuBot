/** The Slack, Discord and WhatsApp clients' reading of what their services send, without a network. */
import { describe, expect, it } from 'vitest';
import { DiscordClient } from './discordClient';
import { SignInError, type Inbound, type TransportDeps } from './messengers';
import { SlackClient } from './slackClient';
import { WhatsappClient } from './whatsappClient';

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

  it('hands messages on in the order they were written, though a writer\'s name is still being looked up', async () => {
    const { x, frame } = make();
    const answer = x.d.fetch;
    let found = () => undefined as void;
    x.d.fetch = (async (url: string, init?: RequestInit) => {
      if (String(init?.body).includes('U2')) await new Promise<void>((r) => { found = () => { r(); }; });
      return answer(url, init);
    }) as unknown as typeof globalThis.fetch;
    const say = (user: string, text: string, ts: string) => frame({ type: 'events_api', payload: { event_id: ts, event: { type: 'app_mention', user, text: `<@UBOT> ${text}`, ts, channel: 'C1' } } });
    say('U1', 'one', '1.1');
    await tick();
    say('U2', 'two', '1.2');
    say('U1', 'three', '1.3');
    await tick();
    found();
    await tick();
    expect(x.got.map((g) => g.text)).toEqual(['one', 'two', 'three']);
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

  it('passes on the sender’s roles in a server', () => {
    const { x, dispatch } = make();
    dispatch('MESSAGE_CREATE', msg({ guild_id: 'g', content: '<@42> deploy', mentions: [{ id: '42' }], member: { roles: ['r_ops'] } }));
    dispatch('MESSAGE_CREATE', msg({ content: 'hi' }));
    expect(x.got.map((g) => g.roles)).toEqual([['r_ops'], undefined]);
  });

  it('lists the roles of its servers, highest first, without @everyone and the bots\' own', async () => {
    const x = deps({
      '/users/@me/guilds': [{ id: 'g1', name: 'Labs' }],
      '/guilds/g1/roles': [{ id: 'g1', name: '@everyone', position: 0 }, { id: 'r_ops', name: 'Ops', position: 1 }, { id: 'r_bot', name: 'Ledger', position: 3, managed: true }, { id: 'r_mods', name: 'Moderators', position: 2 }],
    });
    expect(await new DiscordClient('a.b.c', x.d).roles()).toEqual([{ id: 'r_mods', name: 'Moderators' }, { id: 'r_ops', name: 'Ops' }]);
  });

  it('says the token is wrong when Discord refuses it', async () => {
    const x = deps({ '/users/@me': { status: 401, message: '401: Unauthorized' } });
    await expect(new DiscordClient('bad', x.d).start()).rejects.toBeInstanceOf(SignInError);
  });
});

describe('WhatsApp', () => {
  const ME = '919810024680:7@s.whatsapp.net';
  const ME_LID = '111222333444555:7@lid';
  const make = async (mode: 'dedicated' | 'personal') => {
    const x = deps();
    const failed: unknown[] = [];
    const codes: unknown[] = [];
    x.d.events.failed = (e) => failed.push(e);
    x.d.events.signIn = (s) => codes.push(s);
    const lib = await import('@appubot/whatsapp');
    const c = new WhatsappClient({ dir: '/nonexistent', mode }, x.d, async () => lib);
    const sent: { jid: string; content: any }[] = [];
    const sock = {
      user: { id: ME, lid: ME_LID, name: 'Appu' },
      // as Baileys: an id the caller gives is the message's
      sendMessage: async (jid: string, content: unknown, opts?: { messageId?: string }) => { sent.push({ jid, content }); return { key: { id: opts?.messageId ?? `S${sent.length}`, remoteJid: jid, fromMe: true } }; },
      readMessages: async () => undefined,
      ev: { removeAllListeners: () => undefined },
      end: async () => undefined,
      requestPairingCode: async () => 'K7PX2MQA',
    };
    let cleared = false;
    let reconnects = 0;
    Object.assign(c, { lib, sock, auth: { state: { creds: { me: { id: ME, lid: ME_LID }, account: {} } }, clear: async () => { cleared = true; } }, connect: () => { reconnects += 1; } });
    const msg = (o: { jid: string; text?: string; fromMe?: boolean; id?: string; participant?: string; remoteJidAlt?: string; mentioned?: string[] }) => c.onMessage({
      key: { remoteJid: o.jid, fromMe: !!o.fromMe, id: o.id ?? 'M1', ...(o.participant ? { participant: o.participant } : {}), ...(o.remoteJidAlt ? { remoteJidAlt: o.remoteJidAlt } : {}) },
      pushName: 'Asha',
      message: o.mentioned ? { extendedTextMessage: { text: o.text, contextInfo: { mentionedJid: o.mentioned } } } : { conversation: o.text },
    });
    return { c, x, sent, sock, msg, failed, codes, cleared: () => cleared, reconnects: () => reconnects };
  };

  it('dedicated: takes direct messages and group mentions, by number when WhatsApp says it', async () => {
    const { x, msg } = await make('dedicated');
    msg({ jid: '919820012345@s.whatsapp.net', text: 'hi' });
    msg({ jid: '555666777888999@lid', remoteJidAlt: '919833054321@s.whatsapp.net', text: 'via lid', id: 'M2' });
    msg({ jid: '919820012345@s.whatsapp.net', text: 'mine', fromMe: true, id: 'M3' });
    msg({ jid: '120363000000000001@g.us', participant: '919820012345@s.whatsapp.net', text: 'not for you', id: 'M4' });
    msg({ jid: '120363000000000001@g.us', participant: '919820012345@s.whatsapp.net', text: '@919810024680 for you', mentioned: [ME.replace(':7', '')], id: 'M5' });
    msg({ jid: 'status@broadcast', text: 'a status', id: 'M6' });
    expect(x.got.map((g) => [g.text, g.user.id, g.place.conv])).toEqual([
      ['hi', '919820012345', '919820012345@s.whatsapp.net'],
      ['via lid', '919833054321', '555666777888999@lid'],
      ['for you', '919820012345', '120363000000000001@g.us'],
    ]);
    expect(x.got[0]).toMatchObject({ place: { replyTo: 'M1' }, user: { name: 'Asha' } });
    expect(x.got.some((g) => g.owner)).toBe(false);
  });

  it('personal: hears only the owner in their own chat, never its own replies', async () => {
    const { c, x, msg } = await make('personal');
    msg({ jid: '919820012345@s.whatsapp.net', text: 'someone else' });
    msg({ jid: '919820012345@s.whatsapp.net', text: 'me to a friend', fromMe: true, id: 'M2' });
    msg({ jid: '919810024680@s.whatsapp.net', text: 'note to self', fromMe: true, id: 'M3' });
    msg({ jid: '111222333444555@lid', text: 'self by lid', fromMe: true, id: 'M4' });
    await c.sendText({ conv: '919810024680@s.whatsapp.net' }, 'the reply');
    // WhatsApp hands its own reply back to it, under the id it was sent with
    msg({ jid: '919810024680@s.whatsapp.net', text: 'the reply', fromMe: true, id: (c as unknown as { sent: Set<string> }).sent.values().next().value as string });
    expect(x.got.map((g) => [g.text, g.owner])).toEqual([['note to self', true], ['self by lid', true]]);
  });

  it('personal on two computers: neither takes the other’s replies for the owner writing (no reply loop)', async () => {
    const a = await make('personal');
    const b = await make('personal');
    // the owner writes to themselves: WhatsApp copies it to both computers, and both hear it
    a.msg({ jid: '919810024680@s.whatsapp.net', text: 'what is 2+2', fromMe: true, id: '3EB0C0FFEE' });
    b.msg({ jid: '919810024680@s.whatsapp.net', text: 'what is 2+2', fromMe: true, id: '3EB0C0FFEE' });
    // computer A answers; WhatsApp copies its reply to the account's other linked devices, computer B among them
    await a.c.sendText({ conv: '919810024680@s.whatsapp.net' }, '4');
    const replyId = (a.c as unknown as { sent: Set<string> }).sent.values().next().value as string;
    b.msg({ jid: '919810024680@s.whatsapp.net', text: '4', fromMe: true, id: replyId });
    a.msg({ jid: '919810024680@s.whatsapp.net', text: '4', fromMe: true, id: replyId });
    expect(a.x.got.map((g) => g.text)).toEqual(['what is 2+2']);
    expect(b.x.got.map((g) => g.text)).toEqual(['what is 2+2']);
  });

  it('sends Markdown as WhatsApp markup, choices as numbered lines, and a number back is the press', async () => {
    const { c, x, sent, msg } = await make('dedicated');
    await c.sendText({ conv: 'a@s.whatsapp.net' }, '**Done** and [docs](https://x.y)');
    expect(sent[0]!.content).toEqual({ text: '*Done* and docs (https://x.y)' });
    const ref = await c.sendButtons({ conv: 'a@s.whatsapp.net' }, 'Pick one', [{ label: 'Red', data: 'q:0' }, { label: 'Blue', data: 'q:1' }]);
    expect(sent[1]!.content.text).toBe('Pick one\n\n1. Red\n2. Blue');
    msg({ jid: 'a@s.whatsapp.net', text: ' 2 ', id: 'M9' });
    msg({ jid: 'a@s.whatsapp.net', text: '7', id: 'M10' });
    expect(x.buttons).toEqual([{ place: { conv: 'a@s.whatsapp.net' }, user: { id: 'a', name: 'Asha' }, data: 'q:1', ref }]);
    expect(x.got.map((g) => g.text)).toEqual(['7']);
    await c.finishButtons({ conv: 'a@s.whatsapp.net' }, ref!, '✅ Blue');
    expect(sent[2]!.content).toMatchObject({ text: '✅ Blue', edit: { id: ref } });
    msg({ jid: 'a@s.whatsapp.net', text: '1', id: 'M11' });
    expect(x.buttons.length).toBe(1);
  });

  it('shows the QR code, asks for a phone code, reconnects after linking and gives up when signed out', async () => {
    const qr = await make('dedicated');
    qr.c.onConnection(qr.sock as never, { qr: '2@abc' });
    expect(qr.codes).toEqual([{ qr: '2@abc' }]);
    qr.c.onConnection(qr.sock as never, { connection: 'close', lastDisconnect: { error: Object.assign(new Error('restart'), { output: { statusCode: 515 } }), date: new Date() } });
    expect(qr.reconnects()).toBe(1);
    expect(qr.failed).toEqual([]);

    const phone = await make('dedicated');
    Object.assign(phone.c, { opts: { dir: '/nonexistent', mode: 'dedicated', signIn: { phone: '+91 98100 24680' } } });
    phone.c.onConnection(phone.sock as never, { qr: '2@abc' });
    phone.c.onConnection(phone.sock as never, { qr: '2@def' });
    await tick();
    expect(phone.codes).toEqual([{ pairingCode: 'K7PX2MQA' }]);

    const out = await make('dedicated');
    out.c.onConnection(out.sock as never, { connection: 'close', lastDisconnect: { error: Object.assign(new Error('logged out'), { output: { statusCode: 401 } }), date: new Date() } });
    expect(out.failed[0]).toBeInstanceOf(SignInError);
    expect(out.cleared()).toBe(true);

    const lost = await make('dedicated');
    lost.c.onConnection(lost.sock as never, { connection: 'close', lastDisconnect: { error: Object.assign(new Error('Connection Closed'), { output: { statusCode: 428 } }), date: new Date() } });
    expect(lost.failed[0]).not.toBeInstanceOf(SignInError);
    expect(String(lost.failed[0])).toContain('Connection Closed');
  });
});
