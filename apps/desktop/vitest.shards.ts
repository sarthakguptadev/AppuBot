/**
 * Splits the suite across CI's shards (`vitest run --shard=i/n`) by how long each file takes, not by count: the files
 * from the longest, each to the shard with the least so far. `test-times.json` holds the seconds each file took
 * (`node scripts/test-times.mjs` rewrites it); a file not in it counts as an average one. Every shard works the split
 * out the same way, so each file runs once.
 */
import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { BaseSequencer, type TestSpecification } from 'vitest/node';

/** what loading a file costs before its tests run, on top of its time */
const PER_FILE_S = 1;

export class TimedSequencer extends BaseSequencer {
  override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { index, count } = this.ctx.config.shard!;
    const times = JSON.parse(readFileSync(new URL('./test-times.json', import.meta.url), 'utf8')) as Record<string, number>;
    const known = Object.values(times);
    const average = known.length ? known.reduce((a, b) => a + b, 0) / known.length : 1;
    const named = files.map((spec) => ({ spec, name: relative(this.ctx.config.root, spec.moduleId).split('\\').join('/') }));
    const cost = new Map(named.map(({ name }) => [name, (times[name] ?? average) + PER_FILE_S]));
    named.sort((a, b) => cost.get(b.name)! - cost.get(a.name)! || (a.name < b.name ? -1 : 1));
    const load = new Array<number>(count).fill(0);
    const mine: TestSpecification[] = [];
    for (const { spec, name } of named) {
      const k = load.indexOf(Math.min(...load));
      load[k]! += cost.get(name)!;
      if (k === index - 1) mine.push(spec);
    }
    return mine;
  }
}
