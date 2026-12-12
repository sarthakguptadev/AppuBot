import { describe, expect, it } from 'vitest';
import type { ToolCallPart } from './toolText';
import { bridgeTool, sentenceText, toolSentence } from './toolText';
import { trailSentence } from './workTrail';
import { stepLabel } from './liveStep';
import { approvalTitle, wantsTo } from './approval';
import { answeredQuestion, isAllowQuestion } from './forms';

let n = 0;
const tool = (title: string, rawInput?: unknown, kind: ToolCallPart['kind'] = 'other'): ToolCallPart => ({
  type: 'tool_call', toolCallId: `t${++n}`, title, kind, status: 'in_progress', content: [], locations: [], ...(rawInput !== undefined ? { rawInput } : {}),
});
const WORKFLOW_TOOLS = ['list_workflows', 'get_workflow', 'create_workflow', 'update_workflow', 'edit_workflow', 'run_workflow', 'list_workflow_runs'];

describe("AppuBot's own tools, however an agent names them", () => {
  it('knows the bridge tool behind every raw title', () => {
    for (const title of ['mcp__appubot__get_workflow', 'mcp.appubot.get_workflow', 'mcp/appubot/get_workflow', 'mcp:appubot:get_workflow', 'appubot.get_workflow', 'appubot__get_workflow', 'appubot_get_workflow']) {
      expect(bridgeTool(title), title).toBe('get_workflow');
    }
    expect(bridgeTool('mcp.linear.create_issue')).toBeUndefined();
    expect(bridgeTool('Read the workflow')).toBeUndefined();
  });

  it('says every workflow tool in words, live and done, never by its name', () => {
    for (const name of WORKFLOW_TOOLS) {
      for (const title of [`mcp.appubot.${name}`, `mcp__appubot__${name}`]) {
        for (const running of [true, false]) {
          const words = sentenceText(trailSentence(tool(title), running));
          expect(words, title).not.toMatch(/_|mcp|appubot/i);
          expect(words, title).not.toMatch(/^Us(ed|ing) /);
        }
        expect(stepLabel(tool(title)), title).toBeTruthy();
      }
    }
    expect(stepLabel(tool('mcp.appubot.get_workflow'))).toBe('Reading a workflow');
    expect(stepLabel(tool('mcp.appubot.run_workflow', { dry_run: true }))).toBe('Trying out a workflow');
  });

  it('names a board edit by what it does', () => {
    const edit = (edits: unknown[], running = true) => sentenceText(trailSentence(tool('mcp.appubot.edit_workflow', { workflow_id: 'w', edits }), running));
    expect(edit([{ op: 'add', node: { kind: 'prompt' } }])).toBe('Adding a step');
    expect(edit([{ op: 'add', node: {} }, { op: 'add', node: {} }])).toBe('Adding steps');
    expect(edit([{ op: 'connect', from: 'a', to: 'b' }])).toBe('Connecting steps');
    expect(edit([{ op: 'disconnect', from: 'a', to: 'b' }])).toBe('Disconnecting steps');
    expect(edit([{ op: 'remove', id: 'a' }])).toBe('Removing a step');
    expect(edit([{ op: 'remove', id: 'a' }, { op: 'remove', id: 'b' }])).toBe('Removing steps');
    expect(edit([{ op: 'update', id: 'a', patch: { name: 'Digest' } }])).toBe('Renaming a step');
    expect(edit([{ op: 'update', id: 'a', patch: { task: 'Sum up' } }])).toBe('Changing a step');
    expect(edit([{ op: 'update', id: 'a', patch: { task: 'x' } }, { op: 'update', id: 'a', patch: { name: 'y' } }])).toBe('Changing a step');
    expect(edit([{ op: 'update', id: 'a', patch: {} }, { op: 'update', id: 'b', patch: {} }])).toBe('Changing steps');
    expect(edit([{ op: 'add', node: {} }, { op: 'connect', from: 'a', to: 'b' }])).toBe('Editing the workflow');
    // its input still streaming in
    expect(edit([])).toBe('Editing the workflow');
    expect(sentenceText(trailSentence(tool('mcp.appubot.edit_workflow'), true))).toBe('Editing the workflow');
    expect(edit([{ op: 'add', node: {} }], false)).toBe('Added a step');
    expect(edit([{ op: 'connect', from: 'a', to: 'b' }], false)).toBe('Connected steps');
  });

  it("reads another server's raw tool id as its tool's name, not the id", () => {
    expect(sentenceText(toolSentence(tool('mcp__linear__create_issue'), false))).toBe('Used create issue');
    expect(sentenceText(toolSentence(tool('mcp.github.list_issues'), true))).toBe('Using list issues');
    expect(sentenceText(toolSentence(tool('Run tests'), false))).toBe('Ran tests');
  });
});

describe('an approval for a tool known only by its raw id', () => {
  const req = (title: string, rawInput?: unknown) => ({ kind: 'other' as const, title, content: [], rawInput });
  it('says what it would do in words', () => {
    const gmail = { tools: [{ tool_slug: 'GMAIL_SEND_EMAIL' }] };
    expect(approvalTitle('mcp__appubot__apps_execute', gmail)).toBe('Use Gmail');
    expect(approvalTitle('mcp.appubot.apps_execute')).toBe('Use one of your apps');
    expect(approvalTitle('mcp.appubot.mac_files_get')).toBe('Use a tool');
    expect(approvalTitle('mcp__linear__create_issue')).toBe('Use a tool');
    expect(approvalTitle('Run tests')).toBe('Run tests');
    expect(wantsTo(req('mcp__appubot__apps_execute', gmail))).toBe('use Gmail');
    expect(wantsTo(req('mcp.linear.create_issue'))).toBe('use a tool');
    expect(wantsTo(req('Use Gmail'))).toBe('use Gmail');
  });
});

describe('an answered question', () => {
  const q = (question: string, options: string[]) => ({ question, options });
  it('waits as a card until it has an answer', () => {
    expect(answeredQuestion(q('Which one?', ['A', 'B']), undefined)).toBeUndefined();
    expect(answeredQuestion(q('Which one?', ['A', 'B']), null)).toBeUndefined();
  });
  it('reads as the question and your answer, whatever you answered', () => {
    expect(answeredQuestion(q('What would you like me to change this time?', []), 'nope')).toEqual({ kind: 'exchange', ask: 'What would you like me to change this time?', answer: 'nope' });
    expect(answeredQuestion(q('Skip holidays?', ['Yes', 'No']), 'Yes')).toEqual({ kind: 'exchange', ask: 'Skip holidays?', answer: 'Yes' });
  });
  it('keeps an Allow card as one line with the decision', () => {
    const allow = q('Sprout wants to make a workflow, News:\n\n1. Every Monday\n2. Scout: gather the news', ['Allow', 'Don\'t allow']);
    expect(isAllowQuestion(allow)).toBe(true);
    expect(isAllowQuestion(q('Allow?', ['Yes', 'No']))).toBe(false);
    expect(isAllowQuestion({ ...allow, form: { kind: 'form' } })).toBe(false);
    expect(answeredQuestion(allow, 'Allow')).toEqual({ kind: 'line', text: 'Allowed · Sprout wants to make a workflow, News', declined: false });
    expect(answeredQuestion(allow, 'Don\'t allow')).toEqual({ kind: 'line', text: 'Not allowed · Sprout wants to make a workflow, News', declined: true });
    expect(answeredQuestion(allow, 'not now')).toMatchObject({ kind: 'line', declined: true });
    const mac = q('Appu wants to run this command on Ada’s MacBook Pro:\n\nnpm run build', ['Allow once', 'Allow for this chat', 'Don’t allow']);
    expect(isAllowQuestion(mac)).toBe(true);
    expect(answeredQuestion(mac, 'Allow for this chat')).toEqual({ kind: 'line', text: 'Allowed · Appu wants to run this command on Ada’s MacBook Pro', declined: false });
    expect(answeredQuestion(q('Routine?', ['Allow', 'Don’t allow']), 'Don’t allow')).toMatchObject({ kind: 'line', declined: true });
  });
});
