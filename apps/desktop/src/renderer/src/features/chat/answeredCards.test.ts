// @vitest-environment happy-dom
/**
 * A bot's question once it is answered leaves no card, in the bot's chat and in a workflow's chat alike: what was asked
 * reads as the bot's words and the answer as the person's own message, and an Allow card leaves one line with the
 * decision. It stays that way when the chat is opened again (the answer is on the question itself). Unanswered and
 * expired cards are as they were.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Message, Part } from '@appubot/protocol';
import { usePendingAnswers } from '../../lib/actions';
import { QuestionCard } from './QuestionCard';
import { FormCard } from './FormCard';
import { Bubble } from '../workflows/WorkflowChat';

type QuestionPart = Extract<Part, { type: 'question' }>;
const ask = (more: Partial<QuestionPart> = {}): QuestionPart => ({ type: 'question', questionId: 'q1', question: 'What would you like me to change this time?', options: [], ...more });
const ALLOW = { question: 'Sprout wants to make a workflow, News:\n\n1. Every Monday', options: ['Allow', 'Don\'t allow'] };

let root: Root;
let host: HTMLDivElement;
const show = async (el: ReactElement) => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(el); });
};
const card = () => host.querySelector('.gen-q');
const words = () => host.textContent ?? '';

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  usePendingAnswers.setState({}, true);
});
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); });

describe("in the bot's chat", () => {
  it('shows a question waiting for an answer as its card', async () => {
    await show(createElement(QuestionCard, { part: ask({ options: ['Yes', 'No'] }), botName: 'Sprout', expired: false }));
    expect(card()).not.toBeNull();
    expect(words()).toContain('Sprout asks');
  });

  it('keeps a question that ended unanswered as its card', async () => {
    await show(createElement(QuestionCard, { part: ask({ options: ['Yes', 'No'] }), botName: 'Sprout', expired: true }));
    expect(card()).not.toBeNull();
  });

  it('leaves the question and your answer as two messages once answered, also after a reload', async () => {
    await show(createElement(QuestionCard, { part: ask({ answer: 'nope' }), botName: 'Sprout', botColor: '#ff9500', expired: true }));
    expect(card()).toBeNull();
    expect(words()).not.toContain('Sprout asks');
    expect(host.querySelector('.chat-bubble-reply')?.textContent).toBe('What would you like me to change this time?');
    expect(host.querySelector('.chat-bubble-sent')?.textContent).toBe('nope');
  });

  it('takes the card away as soon as you answer, before the computer says so', async () => {
    usePendingAnswers.setState({ q1: 'Yes' });
    await show(createElement(QuestionCard, { part: ask({ options: ['Yes', 'No'] }), botName: 'Sprout', expired: false }));
    expect(card()).toBeNull();
    expect(host.querySelector('.chat-bubble-sent')?.textContent).toBe('Yes');
  });

  it('keeps an Allow card as one line with the decision', async () => {
    await show(createElement(QuestionCard, { part: ask({ ...ALLOW, answer: 'Allow' }), botName: 'Sprout', expired: true }));
    expect(card()).toBeNull();
    expect(words()).toBe('Allowed · Sprout wants to make a workflow, News');
  });

  it('takes a form card away once sent', async () => {
    const form = { kind: 'form' as const, fields: [{ id: 'topic', label: 'Topic', type: 'text' as const, required: false, options: [] }] };
    await show(createElement(FormCard, { part: ask({ question: 'What about?', form: form as never, answer: 'Topic: AI', values: { topic: 'AI' } }), botName: 'Sprout', expired: true }));
    expect(host.querySelector('form, input, textarea')).toBeNull();
    expect(host.querySelector('.chat-bubble-sent')?.textContent).toBe('Topic: AI');
  });
});

describe("in a workflow's chat", () => {
  const reply = (part: QuestionPart, status: Message['status'] = 'complete'): Message => ({ id: 'm1', threadId: 'th', role: 'agent', parts: [part], status, via: 'desktop', createdAt: 0, updatedAt: 0 } as Message);

  it('shows a question waiting for an answer as its card', async () => {
    await show(createElement(Bubble, { m: reply(ask({ options: ['Yes', 'No'] }), 'streaming'), steps: [] }));
    expect(card()).not.toBeNull();
  });

  it('leaves the question and your answer in its own bubbles once answered', async () => {
    await show(createElement(Bubble, { m: reply(ask({ answer: 'nope' })), steps: [] }));
    expect(card()).toBeNull();
    expect(words()).not.toContain('asks');
    const bubbles = [...host.querySelectorAll('.wf-chat-answered .wf-chat-bubble')];
    expect(bubbles.map((b) => [b.textContent, b.hasAttribute('data-own')])).toEqual([['What would you like me to change this time?', false], ['nope', true]]);
  });

  it('puts what the bot said after the answer below the exchange', async () => {
    const m = { ...reply(ask({ answer: 'nope' })), parts: [{ type: 'text', text: 'One question first.' }, ask({ answer: 'nope' }), { type: 'text', text: 'Okay, I’ll leave the board as it is.' }] } as Message;
    await show(createElement(Bubble, { m, steps: [] }));
    expect([...host.querySelectorAll('.wf-chat-bubble')].map((b) => b.textContent)).toEqual(['One question first.', 'What would you like me to change this time?', 'nope', 'Okay, I’ll leave the board as it is.']);
  });

  it('keeps an Allow card as one line with the decision', async () => {
    await show(createElement(Bubble, { m: reply(ask({ ...ALLOW, answer: 'Don\'t allow' })), steps: [] }));
    expect(card()).toBeNull();
    expect(host.querySelector('.wf-chat-answered-line')?.textContent).toBe('Not allowed · Sprout wants to make a workflow, News');
  });
});
