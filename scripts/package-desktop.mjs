/**
 * Portable desktop build — no extra dependencies, no downloads.
 *
 * Does what electron-packager does for the current platform:
 *   1. copy the Electron runtime that `npm install` already put in node_modules/electron/dist
 *   2. drop the default app, add ours as resources/app (dist/ + electron/ + config/ + a minimal package.json)
 *   3. rename the executable to Veltrix
 *
 * Output: release/Veltrix-<platform>-<arch>/  (run Veltrix.exe / Veltrix / Veltrix.app)
 * Run `npm run build` first (the `package` script does).
 *
 * Not done (documented in KNOWN_LIMITATIONS): code signing, custom icon/version resources,
 * installer (MSI/NSIS/DMG), auto-update, asar archive.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const electronPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules/electron/package.json'), 'utf8'));
const RUNTIME = path.join(ROOT, 'node_modules/electron/dist');
const { platform, arch } = process;
const OUT = path.join(ROOT, 'release', `Veltrix-${platform}-${arch}`);

function fail(msg) {
  console.error(`[package] ${msg}`);
  process.exit(1);
}
if (!fs.existsSync(RUNTIME)) fail('node_modules/electron/dist missing — run `npm install` (Electron postinstall must be allowed).');
if (!fs.existsSync(path.join(ROOT, 'dist/index.html'))) fail('dist/index.html missing — run `npm run build` first.');

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
fs.cpSync(RUNTIME, OUT, { recursive: true, verbatimSymlinks: true });

// resources dir differs on macOS (inside the .app bundle)
const isMac = platform === 'darwin';
const resDir = isMac ? path.join(OUT, 'Electron.app/Contents/Resources') : path.join(OUT, 'resources');
fs.rmSync(path.join(resDir, 'default_app.asar'), { force: true });
const APP = path.join(resDir, 'app');
fs.mkdirSync(APP, { recursive: true });
for (const d of ['dist', 'electron', 'config']) fs.cpSync(path.join(ROOT, d), path.join(APP, d), { recursive: true });
fs.writeFileSync(
  path.join(APP, 'package.json'),
  JSON.stringify({ name: pkg.name, productName: 'Veltrix', version: pkg.version, main: 'electron/main.cjs', private: true }, null, 2),
);

// rename the executable
if (platform === 'win32') fs.renameSync(path.join(OUT, 'electron.exe'), path.join(OUT, 'Veltrix.exe'));
else if (isMac) fs.renameSync(path.join(OUT, 'Electron.app'), path.join(OUT, 'Veltrix.app'));
else fs.renameSync(path.join(OUT, 'electron'), path.join(OUT, 'veltrix'));

fs.writeFileSync(
  path.join(OUT, 'README.txt'),
  [
    `Veltrix ${pkg.version} — portable desktop build (Electron ${electronPkg.version}, ${platform}-${arch})`,
    '',
    'Run Veltrix' + (platform === 'win32' ? '.exe' : '') + '. No installation needed; delete the folder to remove it.',
    'The executable is NOT code-signed: Windows SmartScreen / macOS Gatekeeper may warn on first launch.',
    'All market data comes from public exchange endpoints; trading is simulated (paper) only.',
    'Settings, layouts, paper account and recordings are stored in the app profile (%APPDATA%/veltrix or ~/.config/veltrix).',
  ].join('\n'),
);

let bytes = 0;
const walk = (d) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else bytes += fs.statSync(p).size;
  }
};
walk(OUT);
console.log(`[package] ${path.relative(ROOT, OUT)} — ${(bytes / 1048576).toFixed(0)} MB (Electron ${electronPkg.version})`);
