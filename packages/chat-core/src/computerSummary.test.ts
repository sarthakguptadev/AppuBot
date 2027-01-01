import { describe, expect, it } from 'vitest';
import type { ComputerAction } from '@appubot/protocol';
import { actionSentence, actionSummary, prettyKey } from './computerSummary';

const act = (a: Partial<ComputerAction> & Pick<ComputerAction, 'type'>): ComputerAction => a;

describe('prettyKey', () => {
  it('draws modifiers, named keys and a single letter', () => {
    expect(prettyKey('cmd+shift+a')).toBe('⌘⇧A');
    expect(prettyKey('ctrl+alt+delete')).toBe('⌃⌥⌦');
    expect(prettyKey('enter')).toBe('↵');
    expect(prettyKey('tab')).toBe('⇥');
    expect(prettyKey('up')).toBe('↑');
    expect(prettyKey('b')).toBe('B');
  });
});

describe('actionSummary', () => {
  it('names each action, rounds coordinates, and names an app only with a pid', () => {
    expect(actionSummary(act({ type: 'screenshot' }))).toBe('Look at the screen');
    expect(actionSummary(act({ type: 'window', app: 'Safari' }))).toBe('Look at Safari');
    expect(actionSummary(act({ type: 'window' }))).toBe('Look at a window');
    expect(actionSummary(act({ type: 'click', x: 412.4, y: 87.6 }))).toBe('Click (412, 88)');
    expect(actionSummary(act({ type: 'click', element: '12', app: 'Safari', pid: 3 }))).toBe('Click in Safari');
    expect(actionSummary(act({ type: 'click', element: '12', app: 'Safari' }))).toBe('Click');
    expect(actionSummary(act({ type: 'double_click', x: 1, y: 2 }))).toBe('Double-click (1, 2)');
    expect(actionSummary(act({ type: 'right_click', x: 1, y: 2 }))).toBe('Right-click (1, 2)');
    expect(actionSummary(act({ type: 'move', x: 1.2, y: 2.8 }))).toBe('Move pointer (1, 3)');
    expect(actionSummary(act({ type: 'drag', x: 1, y: 2, toX: 3, toY: 4 }))).toBe('Drag (1, 2) → (3, 4)');
    expect(actionSummary(act({ type: 'type', text: 'hi' }))).toBe('Type “hi”');
    expect(actionSummary(act({ type: 'type', text: 'x'.repeat(60) }))).toBe(`Type “${'x'.repeat(39)}…”`);
    expect(actionSummary(act({ type: 'type' }))).toBe('Type');
    expect(actionSummary(act({ type: 'key', key: 'cmd+shift+a' }))).toBe('Press ⌘⇧A');
    expect(actionSummary(act({ type: 'key' }))).toBe('Press key');
    expect(actionSummary(act({ type: 'hotkey' }))).toBe('Press shortcut');
    expect(actionSummary(act({ type: 'scroll', x: 5, y: 6, detail: '{"direction":"down"}' }))).toBe('Scroll down (5, 6)');
    expect(actionSummary(act({ type: 'open_app', app: 'Safari' }))).toBe('Open Safari');
    expect(actionSummary(act({ type: 'open_app' }))).toBe('Open app');
    expect(actionSummary(act({ type: 'focus_window', app: 'Safari' }))).toBe('Switch to Safari');
    expect(actionSummary(act({ type: 'focus_window' }))).toBe('Focus window');
    expect(actionSummary(act({ type: 'wait' }))).toBe('Wait for the screen to settle');
    expect(actionSummary(act({ type: 'accessibility', app: 'Safari' }))).toBe('Read Safari’s controls');
    expect(actionSummary(act({ type: 'accessibility' }))).toBe('Read app controls');
    expect(actionSummary(act({ type: 'clipboard', detail: '{"op":"write"}' }))).toBe('Write the clipboard');
    expect(actionSummary(act({ type: 'clipboard' }))).toBe('Read the clipboard');
    expect(actionSummary(act({ type: 'other', detail: '{"cmd":"list_apps"}' }))).toBe('list apps');
    expect(actionSummary(act({ type: 'other', detail: 'not json' }))).toBe('Computer action');
  });
});

describe('actionSentence', () => {
  it('uses the past tense when the action is done and the live tense while it runs', () => {
    const move = act({ type: 'move', x: 1, y: 2, app: 'Safari', pid: 3 });
    expect(actionSentence(move, false)).toBe('Moved the pointer (1, 2) in Safari');
    expect(actionSentence(move, true)).toBe('Moving the pointer (1, 2) in Safari');
    expect(actionSentence(act({ type: 'click', x: 4.6, y: 1.2 }), false)).toBe('Clicked (5, 1)');
    expect(actionSentence(act({ type: 'click', x: 4.6, y: 1.2 }), true)).toBe('Clicking (5, 1)');
    expect(actionSentence(act({ type: 'other', detail: '{bad' }), false)).toBe('Used the computer');
  });
});
