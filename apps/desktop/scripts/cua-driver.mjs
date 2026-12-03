// electron-builder afterPack hook: when native/cua-driver has built the Cua driver library for the platform and
// architecture being packaged (native/cua-driver/build.sh), it replaces the npm package's library in the packaged app.
// The app loads it from there as before (@trycua/cua-driver resolves @trycua/cua-driver-<triple>). Without a build the
// app keeps the npm package's library. Runs before signing, so the replaced library is signed with the app.
import { copyFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const TRIPLES = {
  'darwin-arm64': ['darwin-arm64', 'libcua_driver_sdk.dylib'],
  'darwin-x64': ['darwin-x64', 'libcua_driver_sdk.dylib'],
  'win32-x64': ['win32-x64-msvc', 'cua_driver_sdk.dll'],
  'win32-arm64': ['win32-arm64-msvc', 'cua_driver_sdk.dll'],
  'linux-x64': ['linux-x64-gnu', 'libcua_driver_sdk.so'],
  'linux-arm64': ['linux-arm64-gnu', 'libcua_driver_sdk.so'],
};
// electron-builder's Arch enum
const ARCHS = { 0: 'ia32', 1: 'x64', 2: 'armv7l', 3: 'arm64', 4: 'universal' };

const find = (dir, name) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === name) return path;
      const hit = find(path, name);
      if (hit) return hit;
    }
  }
  return undefined;
};

export default async function cuaDriver(context) {
  const key = context.electronPlatformName + '-' + ARCHS[context.arch];
  const triple = TRIPLES[key];
  if (!triple) return;
  const [name, lib] = triple;
  const built = resolve(process.env.CUA_DRIVER_OUT ?? join(import.meta.dirname, '../../../native/cua-driver/.build/out'), name, lib);
  if (!existsSync(built)) {
    console.log('  • cua-driver: no build from source for ' + name + ', keeping the npm library');
    return;
  }
  const resources = context.electronPlatformName === 'darwin'
    ? join(context.appOutDir, context.packager.appInfo.productFilename + '.app', 'Contents', 'Resources')
    : join(context.appOutDir, 'resources');
  const unpacked = join(resources, 'app.asar.unpacked');
  const pkg = existsSync(unpacked) ? find(unpacked, 'cua-driver-' + name) : undefined;
  if (!pkg || !existsSync(join(pkg, lib))) throw new Error('cua-driver: @trycua/cua-driver-' + name + ' is not in the packaged app');
  copyFileSync(built, join(pkg, lib));
  console.log('  • cua-driver: ' + lib + ' built from source (' + statSync(built).size + ' bytes) replaces the npm library in ' + pkg);
}
