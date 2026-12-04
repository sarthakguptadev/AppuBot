#!/usr/bin/env node
/**
 * Tables from the computer-use bench's results (run.mts): one results file, or a before and an after to compare.
 *
 *   node bench/computer/report.mjs results/before-linux.json [results/after-linux.json] [--turn 3]
 *
 * Whole tasks get a line per way of going about them, and one that compares the quickest way there was before with
 * the quickest there is after. A task's time from start to end is its time in tools plus the model's time for every
 * tool call; the model's is not measured here, so that column is worked out, for a model that takes --turn seconds a
 * call (default 3).
 */
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const at = args.indexOf('--turn');
const TURN = at >= 0 ? Number(args[at + 1]) : 3;
const files = args.filter((a, i) => !a.startsWith('--') && (at < 0 || i !== at + 1));
if (!files.length) { console.error('usage: report.mjs <results.json> [<after.json>] [--turn seconds]'); process.exit(1); }
const [a, b] = files.map((f) => JSON.parse(readFileSync(f, 'utf8')));
const WAYS = { steps: 'one call per action', batch: 'batched', waits: 'batched, waiting in the batch', looks: 'one call per action, looking again after each scroll' };
const pc = (x, n) => (n ? Math.round((100 * x) / n) + '%' : '-');
const times = (x, y) => (x && y ? ' (' + (x / y).toFixed(1) + 'x)' : '');
const secs = (ms) => (ms / 1000).toFixed(1) + ' s';
const table = (head, rows) => { console.log('| ' + head.join(' | ') + ' |'); console.log('|' + head.map(() => '---').join('|') + '|'); for (const r of rows) console.log('| ' + r.join(' | ') + ' |'); console.log(''); };
const machine = (r) => r.machine.platform + ' ' + r.machine.arch + ', ' + r.machine.cpu + ' x' + r.machine.cores + ', ' + r.driver + ', n=' + r.n;

console.log((b ? 'before: ' + machine(a) + '\nafter: ' + machine(b) : machine(a)) + '\n');

/* ---- single steps ---- */
const stepKey = (r) => [r.target, r.mode, r.action].join(' | ');
if (b) {
  const B = new Map(b.rows.map((r) => [stepKey(r), r]));
  const both = a.rows.filter((r) => B.has(stepKey(r)));
  if (both.length) {
    console.log('### One step\n');
    table(['target', 'mode', 'step', 'median before → after', 'p95 before → after', 'failed', 'pointer moved', 'focus lost'], both.map((r) => {
      const s = B.get(stepKey(r));
      return [r.target, r.mode, r.action, r.median + ' → ' + s.median + ' ms' + times(r.median, s.median), r.p95 + ' → ' + s.p95 + ' ms', pc(r.failed, r.n) + ' → ' + pc(s.failed, s.n),
        pc(r.pointerMoved, r.n) + ' → ' + pc(s.pointerMoved, s.n), pc(r.focusLost, r.n) + ' → ' + pc(s.focusLost, s.n) + (s.held ? ' (held ' + s.held + ')' : '')];
    }));
  }
  const fresh = b.rows.filter((r) => !a.rows.some((x) => stepKey(x) === stepKey(r)));
  if (fresh.length) {
    console.log('### Steps only the newer code has\n');
    table(['target', 'mode', 'step', 'median', 'p95', 'failed', 'pictures'], fresh.map((r) => [r.target, r.mode, r.action, r.median + ' ms', r.p95 + ' ms', pc(r.failed, r.n), r.note ?? '']));
  }
} else {
  console.log('### One step\n');
  table(['target', 'mode', 'step', 'median', 'p95', 'failed', 'pointer moved', 'focus lost', 'driver calls', 'pictures'],
    a.rows.map((r) => [r.target, r.mode, r.action, r.median + ' ms', r.p95 + ' ms', pc(r.failed, r.n), pc(r.pointerMoved, r.n), pc(r.focusLost, r.n), r.callsPerStep, r.note ?? '']));
}

/* ---- whole tasks ---- */
const tasks = (r) => r.tasks ?? [];
const taskKey = (t) => [t.target, t.mode, t.task].join(' | ');
const whole = (t) => t.median + t.calls * TURN * 1000;
const back = (t) => t.chars + ' chars, ' + t.pictures + ' pictures (' + Math.round(t.imageBytes / 1024) + ' kB, ' + (t.pixels / 1e6).toFixed(2) + ' MP)';
const line = (t) => [t.calls + (t.callsMost > t.calls ? ' (up to ' + t.callsMost + ')' : ''), t.median + ' ms', t.driverMs + ' ms', t.ownMs + ' ms', pc(t.failed, t.n), back(t), secs(whole(t))];
/** the way that gets the task done soonest, among those that do not fail more than the most reliable one */
const best = (rows) => { const least = Math.min(...rows.map((t) => t.failed / t.n)); return rows.filter((t) => t.failed / t.n <= least).sort((x, y) => whole(x) - whole(y))[0]; };

if (tasks(a).length || (b && tasks(b).length)) {
  const head = ['tool calls', 'in tools', 'of it the driver', 'our own', 'failed', 'back to the model', 'start to end at ' + TURN + ' s a call (worked out)'];
  for (const [name, r] of b ? [['before', a], ['after', b]] : [['', a]]) {
    if (!tasks(r).length) continue;
    console.log('### Whole tasks' + (name ? ', ' + name : '') + '\n');
    table(['target', 'mode', 'task', 'way', ...head], tasks(r).map((t) => [t.target, t.mode, t.task, WAYS[t.way] ?? t.way, ...line(t)]));
  }
  if (b && tasks(a).length && tasks(b).length) {
    console.log('### Whole tasks: the quickest way before, and after\n');
    const keys = [...new Set(tasks(b).map(taskKey))];
    table(['target', 'mode', 'task', 'way before → after', 'tool calls', 'in tools', 'failed', 'characters back', 'picture pixels back', 'start to end at ' + TURN + ' s a call (worked out)'], keys.flatMap((k) => {
      const x = tasks(a).filter((t) => taskKey(t) === k);
      const y = tasks(b).filter((t) => taskKey(t) === k);
      if (!x.length || !y.length) return [];
      const p = best(x);
      const q = best(y);
      return [[p.target, p.mode, p.task, (WAYS[p.way] ?? p.way) + ' → ' + (WAYS[q.way] ?? q.way), p.calls + ' → ' + q.calls, p.median + ' → ' + q.median + ' ms', pc(p.failed, p.n) + ' → ' + pc(q.failed, q.n),
        p.chars + ' → ' + q.chars, (p.pixels / 1e6).toFixed(2) + ' → ' + (q.pixels / 1e6).toFixed(2) + ' MP', secs(whole(p)) + ' → ' + secs(whole(q)) + times(whole(p), whole(q))]];
    }));
    console.log('### Whole tasks: the same way of going about them, before and after\n');
    const B = new Map(tasks(b).map((t) => [taskKey(t) + ' | ' + t.way, t]));
    table(['target', 'mode', 'task', 'way', 'tool calls', 'in tools', 'failed', 'characters back', 'picture pixels back'], tasks(a).flatMap((p) => {
      const q = B.get(taskKey(p) + ' | ' + p.way);
      return q ? [[p.target, p.mode, p.task, WAYS[p.way] ?? p.way, p.calls + ' → ' + q.calls, p.median + ' → ' + q.median + ' ms' + times(p.median, q.median), pc(p.failed, p.n) + ' → ' + pc(q.failed, q.n), p.chars + ' → ' + q.chars, (p.pixels / 1e6).toFixed(2) + ' → ' + (q.pixels / 1e6).toFixed(2) + ' MP']] : [];
    }));
  }
  const errors = (b ? [['before', a], ['after', b]] : [['', a]]).flatMap(([name, r]) => [...r.rows.map((x) => ({ ...x, what: x.action })), ...tasks(r).map((x) => ({ ...x, what: x.task + ' (' + (WAYS[x.way] ?? x.way) + ')' }))].filter((x) => x.errors?.length).map((x) => [name, x.target, x.mode, x.what, pc(x.failed, x.n), x.errors.join(' / ').replace(/\|/g, '/').replace(/\s+/g, ' ').slice(0, 300)]));
  if (errors.length) { console.log('### What failed\n'); table(['', 'target', 'mode', 'what', 'failed', 'why'], errors); }
}
