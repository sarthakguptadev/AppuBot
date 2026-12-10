// node --test scripts/check-path-case.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { caseClashes } from './check-path-case.mjs';

test('a component and a module whose names differ only in case clash', () => {
  assert.deepEqual(caseClashes(['chat/StartProblem.tsx', 'chat/startProblem.ts', 'chat/startProblem.test.ts']), [['chat/StartProblem', 'chat/startProblem']]);
});

test('files and folders that differ only in case clash', () => {
  assert.deepEqual(caseClashes(['docs/README.md', 'docs/readme.md']), [['docs/README.md', 'docs/readme.md']]);
  assert.deepEqual(caseClashes(['Assets/a.png', 'assets/b.png']), [['Assets', 'assets']]);
});

test('a stylesheet beside its component, and one module in two script kinds, are fine', () => {
  assert.deepEqual(caseClashes(['chat/WorkTrail.tsx', 'chat/workTrail.css', 'chat/startProblemState.ts', 'chat/StartProblem.tsx', 'lib/x.ts', 'lib/x.test.ts']), []);
});
