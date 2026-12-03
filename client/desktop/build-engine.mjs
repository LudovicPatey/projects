// Builds the standalone engine (no Python needed on the user's computer).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { STDLIB_LIST } from './stdlib.mjs';
const venv = path.join('build', 'venv');
const python = path.join(venv, process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
if (!fs.existsSync(python)) {
  execFileSync(process.platform === 'win32' ? 'py' : 'python3', ['-m', 'venv', venv], { stdio: 'inherit' });
  execFileSync(python, ['-m', 'pip', 'install', '--quiet', 'pyinstaller==6.22.3', 'certifi'], { stdio: 'inherit' });
}
// The whole standard library, not only what this oq.py imports: an engine update (a newer oq.py, run by this engine) may use a
// module this one does not, and must still run without reinstalling the app (see MIN_SHELL_VERSION in oq.py).
const modules = execFileSync(python, ['-I', '-c', STDLIB_LIST], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).split('\n').filter(Boolean);
execFileSync(python, ['-m', 'PyInstaller', '--noconfirm', '--clean', '--onefile', '--name', 'oq', '--collect-data', 'certifi', '--hidden-import', 'certifi',
  ...modules.flatMap((m) => ['--hidden-import', m]),
  '--distpath', 'build/engine', '--workpath', 'build/work', '--specpath', 'build', path.resolve('../oq.py')], { stdio: 'inherit' });
