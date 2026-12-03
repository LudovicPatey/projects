// The engine of the desktop app (client/oq.py, packaged), made ready to run.
//
// macOS marks a downloaded app as quarantined. The app itself is checked once, when its user first opens it; but its engine, a
// separate program spawned in the background, stays marked, and macOS can hold it at load forever, with no window and no message.
// The app has been opened by its user, so it clears the mark on its own engine, and only on it. When the engine cannot be changed in
// place (an app installed by another account), a copy in the app's own data folder is used instead. Elsewhere nothing changes.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const MARK = 'com.apple.quarantine';

/** Whether the file carries the quarantine mark (macOS only). */
function marked(file, run = spawnSync) {
  return run('xattr', ['-p', MARK, file], { stdio: 'ignore' }).status === 0;
}

/**
 * The engine to run: the packaged one, its mark cleared, or an unmarked copy in `dataDir`. On other systems, the file as it is.
 * @returns {{ file: string, how: 'as-is' | 'cleared' | 'copied' | 'marked' }} 'marked' when nothing worked: the caller explains the fix
 */
function prepareEngine(file, dataDir, { platform = process.platform, run = spawnSync } = {}) {
  if (platform !== 'darwin' || !marked(file, run)) return { file, how: 'as-is' };
  run('xattr', ['-d', MARK, file], { stdio: 'ignore' });
  if (!marked(file, run)) return { file, how: 'cleared' };
  try {
    const dir = path.join(dataDir, 'engine');
    const copy = path.join(dir, path.basename(file));
    fs.mkdirSync(dir, { recursive: true });
    const src = fs.statSync(file);
    const old = fs.existsSync(copy) ? fs.statSync(copy) : null;
    if (!old || old.size !== src.size || old.mtimeMs < src.mtimeMs) fs.copyFileSync(file, copy); // a new release replaces the copy
    fs.chmodSync(copy, 0o755);
    run('xattr', ['-d', MARK, copy], { stdio: 'ignore' });
    if (!marked(copy, run)) return { file: copy, how: 'copied' };
  } catch { /* falls through: the caller says what to do */ }
  return { file, how: 'marked' };
}

/** What to tell the user when the engine did not start, with the one command that fixes it on a Mac. */
function startFailure(appPath, platform = process.platform) {
  if (platform !== 'darwin') return 'The engine of the app did not start. Reinstall the app, or run the command-line client (oq.py) to see the error.';
  return 'The engine of the app did not start: macOS is still holding it as a downloaded program.\n\n'
    + 'Open Terminal and run:\n\n'
    + `xattr -dr ${MARK} "${appPath}"\n\n`
    + 'This removes the download mark from this app only. Then open the app again.';
}

// The engine updates itself without reinstalling the app (a reinstall changes the app's signature, and macOS then asks again for
// its permissions): it stores the new oq.py in its data folder and exits with this code, and the app starts it again.
// Equal to ENGINE_RESTART_CODE in client/oq.py.
const RESTART_CODE = 75;

/** What the app does when its engine exits: start it again after an update (at most a few times a minute), else quit. */
function afterEngineExit(code, { quitting = false, recent = [], now = Date.now() } = {}) {
  if (quitting) return 'ignore';
  if (code !== RESTART_CODE) return 'quit';
  return recent.filter((t) => now - t < 60000).length >= 3 ? 'quit' : 'restart';
}

/** The engine's environment: the app's version tells it which updates the app can take (MIN_SHELL_VERSION in oq.py). */
function engineEnv(env, version) {
  return { ...env, OQ_SHELL_VERSION: version };
}

module.exports = { prepareEngine, startFailure, marked, RESTART_CODE, afterEngineExit, engineEnv };
