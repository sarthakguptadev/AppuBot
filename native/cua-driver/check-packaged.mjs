// Checks that a packaged app (electron-builder --dir output) carries the Cua driver library it should and loads it:
// the library inside @trycua/cua-driver-<triple> in app.asar.unpacked has to be the one built from source
// (native/cua-driver/.build/out, or CUA_DRIVER_OUT) or, with "npm", the npm package's own; then the packaged Electron,
// run as Node, starts the driver from the packaged app's @trycua/cua-driver and lists its tools.
//
//   node native/cua-driver/check-packaged.mjs <electron-builder output folder> source|npm
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [dist, expect] = process.argv.slice(2);
if (!dist || !['source', 'npm'].includes(expect)) throw new Error('usage: check-packaged.mjs <output folder> source|npm');
const here = import.meta.dirname;
const triple = { darwin: 'darwin-' + process.arch, win32: 'win32-' + process.arch + '-msvc', linux: 'linux-' + process.arch + '-gnu' }[process.platform];
const lib = { darwin: 'libcua_driver_sdk.dylib', win32: 'cua_driver_sdk.dll', linux: 'libcua_driver_sdk.so' }[process.platform];
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

const find = (dir, test) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (test(entry, path)) return path;
    if (entry.isDirectory() && !entry.isSymbolicLink()) {
      const hit = find(path, test);
      if (hit) return hit;
    }
  }
  return undefined;
};
const unpacked = find(resolve(dist), (e) => e.isDirectory() && e.name === 'app.asar.unpacked');
if (!unpacked) throw new Error('no app.asar.unpacked in ' + dist);
const pkg = find(unpacked, (e) => e.isDirectory() && e.name === 'cua-driver-' + triple);
const packaged = pkg && join(pkg, lib);
if (!packaged || !existsSync(packaged)) throw new Error('no @trycua/cua-driver-' + triple + '/' + lib + ' in ' + unpacked);

const desktop = join(here, '../../apps/desktop');
const driverPkg = realpathSync(join(desktop, 'node_modules/@trycua/cua-driver/package.json'));
const npmLib = join(dirname(createRequire(driverPkg).resolve('@trycua/cua-driver-' + triple + '/package.json')), lib);
const builtLib = join(process.env.CUA_DRIVER_OUT ?? join(here, '.build/out'), triple, lib);
const want = expect === 'source' ? builtLib : npmLib;
if (!existsSync(want)) throw new Error('no ' + expect + ' library at ' + want);
console.log('packaged ' + packaged + '\n  sha256 ' + sha(packaged));
console.log(expect + ' ' + want + '\n  sha256 ' + sha(want));
if (sha(packaged) !== sha(want)) throw new Error('the packaged library is not the ' + expect + ' one');
if (expect === 'source' && sha(builtLib) === sha(npmLib)) throw new Error('the source build is byte-identical to the npm library');

// the packaged Electron executable
const product = /^productName: (.+)$/m.exec(readFileSync(join(desktop, 'electron-builder.yml'), 'utf8'))?.[1].trim();
const exe = process.platform === 'darwin'
  ? join(dirname(dirname(unpacked)), 'MacOS', product)
  : join(dirname(dirname(unpacked)), process.platform === 'win32' ? product + '.exe' : 'appubot');
if (!existsSync(exe)) throw new Error('no packaged executable at ' + exe);
const probe = join(tmpdir(), 'cua-driver-probe.mjs');
writeFileSync(probe, [
  "const { CuaDriver } = await import(process.argv[2]);",
  "const driver = await CuaDriver.create({ embedded: true });",
  "const listed = JSON.parse(await driver.listToolsJson());",
  "const tools = Array.isArray(listed) ? listed : listed.tools;",
  "let loaded = '';",
  "try { loaded = (await import('node:fs')).readFileSync('/proc/self/maps', 'utf8').split('\\n').find((l) => l.includes('cua_driver_sdk'))?.split(' ').pop() ?? ''; } catch {}",
  "console.log('electron ' + process.versions.electron + ': cua-driver started with ' + tools.length + ' tools' + (loaded ? ', library mapped from ' + loaded : ''));",
  "await driver.shutdown().catch(() => undefined);",
  "process.exit(tools.length > 0 ? 0 : 1);",
].join('\n'));
const entry = pathToFileURL(join(dirname(pkg), 'cua-driver', 'dist', 'index.js')).href;
const run = spawnSync(exe, [probe, entry], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8', timeout: 120_000 });
process.stdout.write(run.stdout ?? '');
process.stderr.write(run.stderr ?? '');
if (run.status !== 0) throw new Error('the packaged app could not start the driver (exit ' + run.status + (run.error ? ', ' + run.error.message : '') + ')');
if (process.platform === 'linux' && !run.stdout.includes(packaged)) throw new Error('the driver did not map the packaged library');
console.log('ok: the packaged app loads the ' + expect + ' library');
