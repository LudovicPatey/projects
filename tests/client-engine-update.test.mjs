// Engine updates of the desktop app: a newer oq.py is stored in the client's data folder and run by the packaged engine, so that the
// app is never reinstalled for an engine change (a reinstall changes its ad-hoc signature, and macOS asks again for its permissions).
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { STDLIB_LIST } from '../client/desktop/stdlib.mjs';

const require = createRequire(import.meta.url);
const CLIENT = path.resolve('client/oq.py');
const SOURCE = fs.readFileSync(CLIENT, 'utf8');
const VERSION = SOURCE.match(/^VERSION = "([^"]+)"/m)[1];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-engine-update-'));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const bump = (v, i = 1) => { const p = v.split('.').map(Number); p[2] += i; return p.join('.'); };
// A newer oq.py, as a release would publish it: the same client with another version (and, if given, another minimum app).
const newer = (version, minShell) => {
  let s = SOURCE.replace(/^VERSION = "[^"]+"/m, `VERSION = "${version}"`);
  if (minShell) s = s.replace(/^MIN_SHELL_VERSION = "[^"]+"/m, `MIN_SHELL_VERSION = "${minShell}"`);
  return Buffer.from(s);
};

// Runs Python with the client loaded as module `m`, as the packaged engine when `frozen`; prints the JSON of the last expression.
function py(body, { frozen = true, shell = VERSION, env = {}, dir = fs.mkdtempSync(path.join(tmp, 'cfg-')) } = {}) {
  const code = `import importlib.util,json,sys,os,pathlib
${frozen ? 'sys.frozen = True' : ''}
s=importlib.util.spec_from_file_location('oq',sys.argv[1]);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
def out(x): print('JSON=' + json.dumps(x, default=str))
${body}`;
  const r = spawnSync('python3', ['-c', code, CLIENT], { encoding: 'utf8', timeout: 60000,
    env: { PATH: process.env.PATH, HOME: tmp, OQ_CONFIG_DIR: dir, ...(shell ? { OQ_SHELL_VERSION: shell } : {}), ...env } });
  const line = (r.stdout || '').split('\n').find((l) => l.startsWith('JSON='));
  if (!line) throw new Error(`python failed: ${r.stderr}`);
  return { value: JSON.parse(line.slice(5)), stderr: r.stderr, dir };
}

// A GitHub-like release server on this computer (OQ_RELEASE_URL): its latest release, and the oq.py it publishes. It runs in its own
// process, since the client is run synchronously.
const site = fs.mkdtempSync(path.join(tmp, 'site-'));
let server; let base;
before(async () => {
  const port = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
  server = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1', '--directory', site], { stdio: 'ignore' });
  base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 50; i++) {
    try { await fetch(base + '/'); return; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
});
after(() => { server.kill(); fs.rmSync(tmp, { recursive: true, force: true }); });

function publish(version, data, digest = sha(data)) {
  fs.mkdirSync(path.join(site, 'releases', 'download', `v${version}`), { recursive: true });
  fs.writeFileSync(path.join(site, 'releases', 'download', `v${version}`, 'oq.py'), data);
  const release = { tag_name: `v${version}`, draft: false, prerelease: false, body: '', assets: [
    { name: 'oq.py', digest: `sha256:${digest}`, browser_download_url: `${base}/releases/download/v${version}/oq.py`, size: data.length },
    { name: 'open-questions-ai-mac-arm64.dmg', digest: `sha256:${'b'.repeat(64)}`, browser_download_url: `${base}/releases/download/v${version}/open-questions-ai-mac-arm64.dmg`, size: 1 },
  ] };
  fs.writeFileSync(path.join(site, 'releases', 'latest'), JSON.stringify(release));
}
const releaseEnv = () => ({ OQ_RELEASE_URL: `${base}/releases/latest` });

test('a packaged app that can take engine updates is offered the new oq.py; an app too old to say its version, the installer', () => {
  const { value } = py(`rel={'version':'9.0.0','requires_api':1,'assets':{'oq.py':{'url':'u','sha256':'a'*64},'open-questions-ai-mac-arm64.dmg':{'url':'d','sha256':'b'*64}}}
info={'version':'9.0.0','script_sha256':'c'*64,'installers':[{'system':'mac-arm64','version':'9.0.0'}]}
out([m.evaluate_update('1.0.0',None,True,'mac-arm64',rel,True), m.evaluate_update('1.0.0',None,True,'mac-arm64',rel,False)['mode'],
 m.evaluate_update('1.0.0',info,True,'mac-arm64',None,True)['mode'], m.evaluate_update('1.0.0',{'installers':[{'system':'mac-arm64','version':'9.1.0'}]},True,'mac-arm64',rel,True)['mode'],
 m.evaluate_update('1.0.0',None,False,'mac-arm64',rel)['mode']])`);
  assert.equal(value[0].mode, 'engine');
  assert.equal(value[0].asset_url, 'u', 'the oq.py of the release, not its installer');
  assert.equal(value[0].installer.asset_url, 'd', 'the installer is kept, for when the new engine needs a newer app');
  assert.equal(value[1], 'installer', 'an older app cannot restart its engine: it gets the installer, as before');
  assert.equal(value[2], 'engine', 'the platform’s own oq.py, with the checksum it publishes, also updates the engine');
  assert.equal(value[3], 'installer', 'an installer newer than any oq.py wins');
  assert.equal(value[4], 'script', 'the command-line client is unchanged');
});

test('the minimum app rule: an engine that needs a newer app is not stored, and the installer is offered instead', () => {
  const v = bump(VERSION); const data = newer(v, '99.0.0'); publish(v, data);
  const { value, dir } = py(`state = m.check_update(force=True)
try:
    m.apply_update(); err = None
except m.Stop as e:
    err = str(e)
out([state['mode'], state['needs_app'], err, (pathlib.Path(os.environ['OQ_CONFIG_DIR']) / 'engine' / 'oq.py').exists()])`, { env: releaseEnv() });
  assert.deepEqual(value.slice(0, 2), ['installer', '99.0.0']);
  assert.match(value[2], /needs version 99\.0\.0 of the app/);
  assert.equal(value[3], false, 'nothing stored');
  assert.ok(dir);
  assert.deepEqual(py('out([m.shell_fits("1.27.0","1.26.0"), m.shell_fits("1.26.0","1.26.0"), m.shell_fits(None,"1.26.0"), m.shell_fits("1.0.0",None)])').value,
    [false, true, true, false], 'an app that does not say its version takes no engine update');
});

test('an engine update whose checksum does not match the release is refused, and nothing is stored', () => {
  const v = bump(VERSION, 2); const data = newer(v); publish(v, data, 'f'.repeat(64));
  const { value } = py(`try:
    m.apply_update(); err = None
except m.Stop as e:
    err = str(e)
out([err, (pathlib.Path(os.environ['OQ_CONFIG_DIR']) / 'engine').exists()])`, { env: releaseEnv() });
  assert.match(value[0], /integrity check/);
  assert.equal(value[1], false);
});

test('an engine update is stored with its version and checksum, and the next start runs it instead of the app’s engine', () => {
  const v = bump(VERSION, 3); const data = newer(v); publish(v, data);
  const { value, dir } = py(`state = m.check_update(force=True)
out([state['mode'], m.apply_update(), json.loads((m.engine_dir() / 'engine.json').read_text())])`, { env: releaseEnv() });
  assert.equal(value[0], 'engine');
  assert.equal(value[1], v);
  assert.equal(value[2].version, v);
  assert.equal(value[2].sha256, sha(data));
  assert.equal(fs.readFileSync(path.join(dir, 'engine', 'oq.py'), 'utf8'), data.toString(), 'the app itself is not touched');
  const next = py('f = m.load_newest_engine(); out([f is not None, f.__globals__["VERSION"] if f else None, f.__globals__["__file__"] if f else None])', { dir });
  assert.deepEqual(next.value.slice(0, 2), [true, v]);
  assert.equal(next.value[2], path.join(dir, 'engine', 'oq.py'));
  // The packaged engine, started as the app starts it, really answers with the stored version.
  // (certifi, which the packaged engine carries, stands in as a one-line module.)
  const fake = fs.mkdtempSync(path.join(tmp, 'certifi-')); fs.writeFileSync(path.join(fake, 'certifi.py'), 'def where():\n    return None\n');
  const run = spawnSync('python3', ['-c', `import sys,runpy;sys.frozen=True;sys.argv=['oq','--version'];runpy.run_path(${JSON.stringify(CLIENT)}, run_name='__main__')`], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: tmp, OQ_CONFIG_DIR: dir, OQ_SHELL_VERSION: VERSION, PYTHONPATH: fake } });
  assert.equal(run.stdout.trim(), v);
});

test('the version comparison: a stored engine older than or equal to the app’s own is ignored (a newer app makes it obsolete)', () => {
  for (const [stored, expect] of [[bump(VERSION), true], [VERSION, false], ['1.0.0', false], ['not-a-version', false]]) {
    const dir = fs.mkdtempSync(path.join(tmp, 'cmp-'));
    const data = newer(stored);
    fs.mkdirSync(path.join(dir, 'engine'));
    fs.writeFileSync(path.join(dir, 'engine', 'oq.py'), data);
    fs.writeFileSync(path.join(dir, 'engine', 'engine.json'), JSON.stringify({ version: stored, sha256: sha(data) }));
    assert.equal(py('out(m.stored_engine() is not None)', { dir }).value, expect, stored);
  }
});

test('a stored engine changed since its update is not run: the app’s engine runs, and says why', () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'tamper-'));
  const v = bump(VERSION); const data = newer(v);
  fs.mkdirSync(path.join(dir, 'engine'));
  fs.writeFileSync(path.join(dir, 'engine', 'oq.py'), Buffer.concat([data, Buffer.from('\nprint("changed")\n')]));
  fs.writeFileSync(path.join(dir, 'engine', 'engine.json'), JSON.stringify({ version: v, sha256: sha(data) }));
  const { value } = py('out([m.load_newest_engine() is None, m.engine_problem()])', { dir });
  assert.equal(value[0], true);
  assert.match(value[1], /was changed since its update/);
});

test('a stored engine that cannot be loaded falls back to the app’s engine, logs why, and is not installed again by itself', () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'broken-'));
  const v = bump(VERSION);
  const data = Buffer.from(`import module_this_app_lacks\nVERSION = "${v}"\ndef main(argv=None):\n    return 0\n`);
  fs.mkdirSync(path.join(dir, 'engine'));
  fs.writeFileSync(path.join(dir, 'engine', 'oq.py'), data);
  fs.writeFileSync(path.join(dir, 'engine', 'engine.json'), JSON.stringify({ version: v, sha256: sha(data) }));
  const { value } = py(`f = m.load_newest_engine()
st = {'available': True, 'mode': 'engine', 'engine_problem': m.engine_problem()}
out([f is None, 'OQ_ENGINE_LOADING' in os.environ, st['engine_problem'], m.auto_update_due({'auto_update': True}, st, None)])`, { dir });
  assert.equal(value[0], true);
  assert.equal(value[1], false, 'the guard is lifted again');
  assert.match(value[2], /could not start \(ModuleNotFoundError/);
  assert.equal(value[3], false, 'reinstalling it by itself would restart the app in a loop');
  assert.match(fs.readFileSync(path.join(dir, 'engine', 'engine.log'), 'utf8'), /module_this_app_lacks/);
});

// Audit of 3 December: once a stored engine had failed to start, its line in the log blocked every later automatic update, a working
// release included, until someone cleared the log by hand.
test('a stored engine that failed stays blocked, but a later release installs itself', () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'failed-then-newer-'));
  const v = bump(VERSION); const later = bump(VERSION, 2);
  const data = Buffer.from(`import module_this_app_lacks\nVERSION = "${v}"\ndef main(argv=None):\n    return 0\n`);
  fs.mkdirSync(path.join(dir, 'engine'));
  fs.writeFileSync(path.join(dir, 'engine', 'oq.py'), data);
  fs.writeFileSync(path.join(dir, 'engine', 'engine.json'), JSON.stringify({ version: v, sha256: sha(data) }));
  const offer = (latest) => `json.dump({"current": m.VERSION, "available": True, "latest": "${latest}", "mode": "engine", "checked_at": __import__("time").time()}, open(m.update_path(), "w"))`;
  const { value } = py(`m.load_newest_engine()
on = {'auto_update': True}
${offer(v)}
same = m.auto_update_due(on, m.read_update(), None)
${offer(later)}
st = m.read_update()
out([same, m.auto_update_due(on, st, None), st['engine_problem']])`, { dir });
  assert.equal(value[0], false, 'the build that failed is not installed again by itself');
  assert.equal(value[1], true, 'a later release is');
  assert.match(value[2], /could not start/, 'and the reason stays shown');
});

test('the recursion guard: a stored engine never loads a stored engine in turn, and nothing runs outside the packaged app', () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'guard-'));
  const v = bump(VERSION);
  // A stored engine whose own start would load the stored engine again: it must see the guard and not recurse.
  const data = Buffer.from(`import os\nVERSION = "${v}"\nSEEN = os.environ.get("OQ_ENGINE_LOADING")\ndef main(argv=None):\n    return SEEN\n`);
  fs.mkdirSync(path.join(dir, 'engine'));
  fs.writeFileSync(path.join(dir, 'engine', 'oq.py'), data);
  fs.writeFileSync(path.join(dir, 'engine', 'engine.json'), JSON.stringify({ version: v, sha256: sha(data) }));
  assert.equal(py('out(m.load_newest_engine()())', { dir }).value, v, 'set while it loads');
  assert.equal(py('out(m.load_newest_engine() is None)', { dir, env: { OQ_ENGINE_LOADING: v } }).value, true, 'already loading: none');
  assert.equal(py('out(m.load_newest_engine() is None)', { dir, frozen: false }).value, true, 'the command-line client replaces its own file instead');
});

test('the automatic option is on by default, installs only engine updates, and only when nothing is under way', () => {
  const { value } = py(`st = {'available': True, 'mode': 'engine'}
on = {'auto_update': True}
out([m.auto_update_due(on, st, None), m.auto_update_due({'auto_update': False}, st, None), m.auto_update_due(on, {**st, 'mode': 'installer'}, None),
 m.auto_update_due(on, {**st, 'available': False}, None), m.auto_update_due(on, st, m.update_blocker({'id': 1}, False, False, False)),
 m.update_blocker({}, True, False, False), m.update_blocker({'id': 1}, False, False, False), m.update_blocker({}, False, True, False),
 m.update_blocker({}, False, False, True), m.update_blocker({}, False, False, False)])`);
  assert.deepEqual(value.slice(0, 5), [true, false, false, false, false]);
  assert.equal(py('out([m.auto_update_due({}, {"available": True, "mode": "engine"}, None), m.read_update()["auto"]])').value.join(), 'true,true', 'on until its user turns it off');
  assert.match(value[5], /proof search/);
  assert.match(value[6], /task is under way/);
  assert.match(value[7], /installation/);
  assert.match(value[8], /backup/);
  assert.equal(value[9], null);
});

test('an update pauses the work between two tasks, resumes it after the restart, and gives way to a task that just started', () => {
  const v = bump(VERSION, 4); publish(v, newer(v));
  const { value } = py(`import threading
m.restart_app = lambda port, token: None
m.UPDATE_PAUSE_WAIT = 0.3
class Svc:
    def __init__(self, busy):
        self.provider, self.jobs, self.stop_flag, self.started = 'claude', {}, threading.Event(), []
        self.runs, self.adjusted = type('D', (), {'alive': lambda s: [], 'blocking': lambda s: []})(), 0
        self.thread = threading.Thread(target=(lambda: time.sleep(2)) if busy else self.stop_flag.wait, daemon=True); self.thread.start()
    def running(self): return self.thread.is_alive()
    def join(self, seconds): self.thread.join(seconds); return not self.running()
    def adjust(self): self.adjusted += 1
    def stop(self): self.stop_flag.set()
    def start(self, p): self.started.append(p)
import time
busy = Svc(True)
try:
    m.install_update(busy, 1, 't'); err = None
except m.Stop as e:
    err = str(e)
idle = Svc(False)
version = m.install_update(idle, 1, 't')
out([err, busy.stop_flag.is_set(), version, m.take_resume()['provider'], m.take_resume()])`, { env: releaseEnv() });
  assert.match(value[0], /A task started meanwhile/);
  assert.equal(value[1], false, 'the work goes on with its task');
  assert.equal(value[2], v);
  assert.equal(value[3], 'claude', 'the work that was running starts again after the restart');
  assert.equal(value[4], null, 'only once');
});

test('the desktop app restarts its engine on the update code, a few times a minute at most, and passes its version', () => {
  const { RESTART_CODE, afterEngineExit, engineEnv } = require('../client/desktop/engine.js');
  assert.equal(RESTART_CODE, Number(SOURCE.match(/^ENGINE_RESTART_CODE = (\d+)/m)[1]), 'the same code on both sides');
  assert.equal(afterEngineExit(RESTART_CODE), 'restart');
  assert.equal(afterEngineExit(0), 'quit');
  assert.equal(afterEngineExit(1), 'quit');
  assert.equal(afterEngineExit(RESTART_CODE, { quitting: true }), 'ignore');
  const now = Date.now();
  assert.equal(afterEngineExit(RESTART_CODE, { recent: [now - 1000, now - 2000, now - 3000], now }), 'quit', 'an engine that restarts in a loop');
  assert.equal(afterEngineExit(RESTART_CODE, { recent: [now - 61000, now - 62000, now - 63000], now }), 'restart');
  assert.equal(engineEnv({ A: '1' }, '1.26.0').OQ_SHELL_VERSION, '1.26.0');
  const main = fs.readFileSync('client/desktop/main.js', 'utf8');
  assert.match(main, /env: engineEnv\(process\.env, app\.getVersion\(\)\)/);
  assert.match(main, /afterEngineExit\(code,/);
  assert.match(main, /win\.loadURL\(pageUrl\)/, 'the window opens the new engine’s address');
  assert.doesNotMatch(main, /const origin = new URL\(pageUrl\)\.origin/, 'the allowed origin follows the restarted engine');
  const pkg = JSON.parse(fs.readFileSync('client/desktop/package.json', 'utf8'));
  assert.equal(pkg.version, VERSION, 'the app and its engine are released together');
});

test('the packaged engine carries the whole standard library, except graphical interfaces and tests', () => {
  const modules = execFileSync('python3', ['-I', '-c', STDLIB_LIST], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).split('\n');
  for (const m of ['sqlite3', 'email.mime.text', 'xml.etree.ElementTree', 'concurrent.futures', 'http.server', 'asyncio', 'csv', 'statistics', 'zoneinfo', 'runpy']) assert.ok(modules.includes(m), m);
  for (const m of ['tkinter', 'turtle', 'idlelib', 'test', 'unittest.test', 'asyncio.__main__']) assert.ok(!modules.includes(m), m);
  assert.match(fs.readFileSync('client/desktop/build-engine.mjs', 'utf8'), /'--hidden-import', m/);
});

test('the window offers one click for an engine update, says what it changes, and has the automatic option', () => {
  assert.match(SOURCE, /u\.mode==='engine'\?\(u\.restarts\?'The app restarts in a few seconds/);
  assert.match(SOURCE, /the app is not reinstalled, so your computer does not ask again for its permissions/);
  assert.match(SOURCE, /<b>Install updates automatically<\/b>/);
  assert.match(SOURCE, /elif path == "\/api\/update\/auto":/);
  assert.match(SOURCE, /It needs version \$\{e\(u\.needs_app\)\} of the app/);
});

// Regression: the Linux build in Docker copied main.js but not engine.js, which main.js requires and the app's files list: the
// AppImage could not be built (or started). Every file of the app and of the engine's build must reach the container.
test('the Linux build in Docker gets every file the app and its engine build need', () => {
  const pkg = JSON.parse(fs.readFileSync('client/desktop/package.json', 'utf8'));
  const docker = fs.readFileSync('client/desktop/build-docker.mjs', 'utf8');
  const dockerfile = fs.readFileSync('client/desktop/linux/Dockerfile', 'utf8');
  const needed = [...pkg.build.files.filter((f) => /\.(js|mjs)$/.test(f) && f !== 'package.json'), 'build-engine.mjs',
    ...[...fs.readFileSync('client/desktop/build-engine.mjs', 'utf8').matchAll(/from '\.\/([\w.-]+)'/g)].map((m) => m[1])];
  for (const f of needed) {
    assert.ok(docker.includes(`'client/desktop/${f}'`), `build-docker.mjs sends ${f}`);
    assert.match(dockerfile, new RegExp(`COPY [^\\n]*client/desktop/${f.replace('.', '\\.')}`), `the Dockerfile copies ${f}`);
  }
});

// Regression: the Linux build runs on Debian 11's Python 3.9, which has no sys.stdlib_module_names (Python 3.10+): listing the
// modules failed and the release of 1.26.0 got no Linux installer. Without that list, the standard library is found on disk.
test('the standard library is listed on Python 3.9 too, which has no sys.stdlib_module_names', () => {
  const modules = execFileSync('python3', ['-I', '-c', `import sys\ntry:\n    del sys.stdlib_module_names\nexcept AttributeError:\n    pass\n${STDLIB_LIST}`], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).split('\n');
  for (const m of ['sqlite3', 'email.mime.text', 'json', 'ssl', 'http.server', 'concurrent.futures', 'runpy', 'zlib']) assert.ok(modules.includes(m), m);
  for (const m of ['tkinter', 'test', 'idlelib', 'pip', 'certifi']) assert.ok(!modules.includes(m), m);
});
