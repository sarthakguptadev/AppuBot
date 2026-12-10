#!/usr/bin/env node
/**
 * Rewrites test-times.json (the seconds each test file takes, which CI's shards split by) from a run of the whole suite:
 * `node scripts/test-times.mjs` runs it here, or `node scripts/test-times.mjs report.json` reads a run's JSON report
 * (`vitest run --reporter=json --outputFile=report.json`, as CI's slowest runner made it).
 */
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let report = process.argv[2];
if (!report) {
  report = join(mkdtempSync(join(tmpdir(), 'test-times-')), 'report.json');
  execFileSync(process.execPath, [join(dirname(createRequire(import.meta.url).resolve('vitest/package.json')), 'vitest.mjs'), 'run', '--reporter=json', `--outputFile=${report}`], { cwd: root, stdio: 'inherit' });
}
const { testResults } = JSON.parse(readFileSync(report, 'utf8'));
const times = Object.fromEntries(testResults
  .map((f) => [relative(root, f.name).split('\\').join('/'), Math.round((f.endTime - f.startTime) / 100) / 10])
  .sort(([a], [b]) => (a < b ? -1 : 1)));
writeFileSync(join(root, 'test-times.json'), `${JSON.stringify(times, null, 1)}\n`);
console.log(`test-times.json: ${Object.keys(times).length} files`);
