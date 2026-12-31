/**
 * The user's data files read into a private, in-memory DuckDB for a bot's SQL (`query_data`, dashboards, a workbook's
 * sheets from a query): CSV, TSV, Excel (.xlsx, its first sheet or `book.xlsx#Sheet`), Parquet and JSON, each a table
 * by the name the bot gives it. Once they are in, the database is shut off from the disk and the network for good
 * (`enable_external_access` off, its settings locked), so the bot's SQL reads those tables and nothing else. One
 * database per call; it is gone when the call is.
 */
import { randomBytes } from 'node:crypto';
import { rmSync, statSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir, totalmem } from 'node:os';
import { extname, join } from 'node:path';
import type { DataSources } from '@appubot/protocol';
import { RpcError } from '../util';
import type { UserFiles } from '../userFiles';
import { resultText, type QueryResult } from './result';

export { resultText, type QueryResult };

/** a file bigger than this isn't read */
export const DATA_FILE_MAX = 2 * 1024 ** 3;
/** a query that runs longer than this is stopped */
const QUERY_MS = 60_000;


const NUMERIC = /^(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT|UTINYINT|USMALLINT|UINTEGER|UBIGINT|UHUGEINT|FLOAT|DOUBLE|DECIMAL.*)$/;

type Duck = typeof import('@duckdb/node-api');
type Instance = Awaited<ReturnType<Duck['DuckDBInstance']['create']>>;
type Connection = Awaited<ReturnType<Instance['connect']>>;

async function loadDuck(): Promise<Duck> {
  try {
    return await import('@duckdb/node-api');
  } catch {
    throw new RpcError('unavailable', 'Reading data files is not available on this computer yet.');
  }
}

/** a value as JSON can carry it: whole numbers as numbers while they fit, dates as dates, anything nested as JSON */
function plainValue(v: unknown): unknown {
  if (typeof v === 'bigint') return v >= BigInt(Number.MIN_SAFE_INTEGER) && v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v.toString();
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (typeof v === 'object') return JSON.stringify(v, (_k, x: unknown) => (typeof x === 'bigint' ? x.toString() : x));
  return v;
}

const quoteId = (name: string): string => `"${name.replace(/"/g, '""')}"`;

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  const s = v instanceof Date ? v.toISOString() : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** compressed tables DuckDB knows by their file's name */
const PACKED: Record<string, string> = { '.gz': 'gzip', '.zst': 'zstd' };

/** An Excel sheet as a CSV file in the temp folder (DuckDB reads its types from there), and that file's path. */
async function excelAsCsv(path: string, name: string, sheet: string | undefined): Promise<string> {
  const { readSheet } = await import('read-excel-file/node');
  let rows: unknown[][];
  try {
    rows = (await (sheet ? readSheet(path, sheet) : readSheet(path))) as unknown[][];
  } catch (e) {
    throw new RpcError('invalid_params', `Couldn't read ${name}${sheet ? ` (sheet ${sheet})` : ''}: ${(e as Error).message}`);
  }
  while (rows.length && rows[0]!.every((c) => c === null || c === '')) rows.shift();
  const out = join(tmpdir(), `appubot-data-${randomBytes(6).toString('hex')}.csv`);
  writeFileSync(out, rows.map((r) => r.map(csvCell).join(',')).join('\n'), 'utf8');
  return out;
}

export class DataSession {
  private constructor(private instance: Instance, private con: Connection, readonly tables: string[]) {}

  /** Opens a database with each file as a table (`check` turns a path into one the bot may read, or refuses it; `files` opens it). */
  static async open(sources: DataSources, check: (path: string) => string, files: UserFiles): Promise<DataSession> {
    const entries = Object.entries(sources);
    if (!entries.length) throw new RpcError('invalid_params', 'Name at least one data file.');
    const { DuckDBInstance } = await loadDuck();
    const instance = await DuckDBInstance.create(':memory:', {
      autoinstall_known_extensions: 'false', autoload_known_extensions: 'false',
      threads: String(Math.max(1, Math.min(4, Math.floor(cpus().length / 2)))),
      memory_limit: `${Math.max(1, Math.floor(totalmem() / 4 / 1024 ** 3))}GB`,
      temp_directory: '',
    });
    const con = await instance.connect();
    const session = new DataSession(instance, con, entries.map(([n]) => n));
    try {
      for (const [name, raw] of entries) {
        const hash = raw.lastIndexOf('#');
        const isBook = (p: string) => /\.xls[xm]?$/i.test(p);
        const [file, sheet] = hash > 0 && isBook(raw.slice(0, hash)) ? [raw.slice(0, hash), raw.slice(hash + 1)] : [raw, undefined];
        const path = check(file);
        if (statSync(path).size > DATA_FILE_MAX) throw new RpcError('invalid_params', `${file} is larger than 2 GB`);
        const ext = extname(path).toLowerCase();
        let temp: string | null = null;
        let from: string;
        const held: { path: string; done(): void }[] = [];
        const lend = async (p: string): Promise<string> => { const l = await files.lend(p); held.push(l); return l.path; };
        if (ext === '.xls') throw new RpcError('invalid_params', `${file} is an old Excel file: save it as .xlsx or CSV first`);
        if (ext === '.xlsx' || ext === '.xlsm') from = 'read_csv_auto($1, header = true)';
        else if (ext === '.parquet' || ext === '.pq') from = 'read_parquet($1)';
        else if (ext === '.json' || ext === '.jsonl' || ext === '.ndjson') from = 'read_json_auto($1)';
        else if (ext === '.tsv' || ext === '.tab') from = "read_csv_auto($1, delim = '\t')";
        else from = 'read_csv_auto($1)';
        try {
          let at = await lend(path);
          if (ext === '.xlsx' || ext === '.xlsm') { temp = await excelAsCsv(at, path, sheet); at = await lend(temp); }
          // a lent path has no name to tell the compression by
          else if (at !== path && PACKED[ext]) from = `read_csv_auto($1, compression = '${PACKED[ext]}')`;
          await con.run(`CREATE TABLE ${quoteId(name)} AS SELECT * FROM ${from}`, [at]);
        } catch (e) {
          if (e instanceof RpcError) throw e;
          throw new RpcError('invalid_params', `Couldn't read ${file} as a table: ${(e as Error).message.split('\n')[0]}`);
        } finally {
          for (const l of held) l.done();
          if (temp) rmSync(temp, { force: true });
        }
      }
      // from here on the bot's SQL reaches these tables and nothing else
      await con.run('SET enable_external_access = false');
      await con.run('SET lock_configuration = true');
    } catch (e) {
      session.close();
      throw e;
    }
    return session;
  }

  /** The query's first `limit` rows (`more`: there were others). */
  async query(sql: string, limit: number): Promise<QueryResult> {
    const timer = setTimeout(() => { try { this.con.interrupt(); } catch { /* finished */ } }, QUERY_MS);
    try {
      const reader = await this.con.runAndReadUntil(sql, limit + 1);
      const types = reader.columnTypes().map((t) => t.toString());
      const columns = reader.columnNames().map((name, i) => ({ name, type: types[i] ?? '', numeric: NUMERIC.test(types[i] ?? '') }));
      const all = reader.getRowsJS();
      return { columns, rows: all.slice(0, limit).map((r) => r.map(plainValue)), more: all.length > limit || !reader.done };
    } catch (e) {
      const msg = (e as Error).message;
      throw new RpcError('invalid_params', /interrupt/i.test(msg) ? 'The query took longer than a minute and was stopped.' : msg);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Each table's rows, columns and first rows, for a bot to write its SQL from. */
  async describe(): Promise<string> {
    const out: string[] = [];
    for (const t of this.tables) {
      const count = await this.query(`SELECT count(*) FROM ${quoteId(t)}`, 1);
      const head = await this.query(`SELECT * FROM ${quoteId(t)} LIMIT 5`, 5);
      out.push(`${t}: ${count.rows[0]?.[0] ?? 0} rows\n${head.columns.map((c) => `  ${c.name} ${c.type}`).join('\n')}\n${resultText({ ...head, more: false })}`);
    }
    return out.join('\n\n');
  }

  close(): void {
    try { this.con.closeSync(); } catch { /* already */ }
    try { this.instance.closeSync(); } catch { /* already */ }
  }
}

