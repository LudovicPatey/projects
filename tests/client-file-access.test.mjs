// On Windows, Codex refuses every command until its sandbox is set up, so that ChatGPT opened no file (30 December 2026, two computers).
// The real setup runs on a Windows computer in .github/workflows/windows-file-access.yml; here, its decisions and its messages.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const CLIENT = path.resolve('client/oq.py');
const python = (code) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-files-'));
  const out = spawnSync('python3', ['-c', `import importlib.util, json, os, pathlib, sys, types, subprocess
spec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)
home = pathlib.Path(sys.argv[2])
oq.shutil = types.SimpleNamespace(**{**vars(oq.shutil), "which": lambda x: "C:/npm/codex.cmd" if x == "codex" else None})
${code}`, CLIENT, home], { encoding: 'utf8', timeout: 60000, env: { ...process.env, HOME: home, OQ_CONFIG_DIR: path.join(home, 'c'), CODEX_HOME: path.join(home, 'codex'), USERDOMAIN: 'PC', USERNAME: 'Zoé & co' } });
  assert.equal(out.status, 0, out.stderr); return JSON.parse(out.stdout.trim().split('\n').pop());
};

test('the client reads in the settings of Codex whether ChatGPT can open files', () => {
  assert.deepEqual(python(`f = lambda t: oq.codex_files(True, t)
print(json.dumps([oq.codex_files(True), f('[windows]\\nsandbox = "elevated"'), f('[ windows ] # x\\n  sandbox="unelevated" # y'), f('windows.sandbox = "mxc"'), f('[features]\\nprefer_mxc = true'),
  f('[features]\\nprefer_mxc = false'), f('[other]\\nsandbox = "elevated"'), f('sandbox = "elevated"'), f('# [windows]\\n# sandbox = "elevated"'), f('[windows]\\nsandbox = ""'), oq.codex_files(False)]))`),
  ['off', 'on', 'on', 'on', 'on', 'off', 'off', 'off', 'off', 'off', null]);
});

test('the setup passes names as data, and each ending is explained; the client reads files again only after a check', () => {
  const got = python(`oq.codex_files = lambda *a: "off"
calls, code, guard = [], [0], [0]
oq.codex_files = lambda *a: "on"
def run(cmd, **k):
    calls.append([cmd, k])
    if cmd[0] == "powershell":
        if code[0] == "slow": raise subprocess.TimeoutExpired(cmd, 1)
        if code[0] == 5: (oq.data_dir() / "file-access.log").write_text("Error: firewall rule refused")
        return subprocess.CompletedProcess(cmd, code[0], "", "")
    if cmd[0] == "icacls": return subprocess.CompletedProcess(cmd, guard[0], b"", b"")
    word = (pathlib.Path(k["cwd"]) / "check.txt").read_text()
    return subprocess.CompletedProcess(cmd, 0, word if code[0] == 0 else "", "denied")
oq.subprocess = types.SimpleNamespace(**{**vars(subprocess), "run": run})
def end(c):
    code[0] = c; oq.INLINE_INPUT.add("codex")
    try: oq.allow_codex_files(); return ["ok", "codex" in oq.INLINE_INPUT]
    except oq.Stop as e: return [str(e), "codex" in oq.INLINE_INPUT]
ends = [end(c) for c in (0, 1223, 5, "slow")]
ps = calls[0]
deny = calls[1][0]; check = calls[2][0]  # the key is out of reach before the check, which can fail
guard[0] = 5; ends.append(end(0)); guard[0] = 0
oq.codex_files_check = lambda c: "Access is denied."; ends.append(end(0))
os.environ["USERNAME"] = 'a" & calc'; n = len(calls); ends.append(end(0))
print(json.dumps([ends, " ".join(ps[0]), ps[1]["env"]["OQ_SETUP"], check, len(calls) == n, deny]))`);
  const [[ok, refused, failed, slow, open, unread, odd], command, given, check, notRun, deny] = got;
  assert.deepEqual(ok, ['ok', false]);
  assert.match(refused[0], /permission was refused.*Nothing was changed/); assert.equal(refused[1], true);
  assert.match(failed[0], /firewall rule refused.*codex update/); assert.match(slow[0], /no answer within 15 minutes/);
  assert.match(open[0], /could not keep its own folder, with your platform key, out of its reach/); assert.equal(open[1], true);
  assert.deepEqual([deny[0], deny[2], deny[3]], ['icacls', '/deny', 'CodexSandboxUsers:(OI)(CI)(RX)']); assert.match(deny[1], /\/c$/, 'the folder of the key');
  assert.match(unread[0], /still could not open a test file: Access is denied/);
  assert.match(odd[0], /character this setup cannot pass on/); assert.ok(notRun, 'nothing runs with such a name');
  assert.doesNotMatch(command, /Zoé|codex/, 'no name is read as code'); assert.match(command, /runas/);
  assert.match(given, /^\/d \/s \/c ""C:\/npm\/codex\.cmd" sandbox setup --elevated --user "PC\\Zoé & co" --codex-home ".*codex" > ".*file-access\.log" 2>&1"$/);
  assert.deepEqual(check.slice(1), ['sandbox', '--', 'cmd.exe', '/d', '/c', 'type', 'check.txt']);
});

// A laptop on 1 January 2027: "CreateProcessWithLogonW failed: 267". The accounts of Codex could not enter the folder made for the test:
// tempfile's folders inherit no permission on Windows since Python 3.12.4, and Codex before 0.176 gives its own in the background.
test('the client opens its work folder to the accounts of Codex itself, with folders that inherit it', () => {
  const [modes, kept, gone, grants, order] = python(`root = str(home / "work"); oq.ai_work_root = lambda *a: root
modes, mkdir = [], os.mkdir
def spy(p, mode=0o777, **k): modes.append(mode); mkdir(p, mode, **k)
os.mkdir = spy
with oq.ai_folder("a-") as f, oq.ai_folder("a-") as g:
    (pathlib.Path(f) / "x").write_text("1"); kept = [os.path.dirname(f) == root, f != g]
gone = os.listdir(root); modes = [m for m in modes if m == 0o700]; os.mkdir = mkdir
calls, state, code = [], ["on"], [0]; oq.codex_files = lambda *a: state[0]
def run(cmd, **k):
    calls.append(cmd); 
    if cmd[0] == "icacls" and code[0] == "none": raise FileNotFoundError("icacls")
    return subprocess.CompletedProcess(cmd, code[0], "", "windows sandbox failed: CreateProcessWithLogonW failed: 267")
oq.subprocess = types.SimpleNamespace(**{**vars(subprocess), "run": run})
done = [oq.open_work_root()]; grant = calls[0]
for c in (5, "none"): code[0] = c; done.append(oq.open_work_root())
state[0] = "off"; n = len(calls); done += [oq.open_work_root(), len(calls) == n]
state[0] = "on"; code[0] = 0; calls.clear(); oq.prepare_work_root(); start = [c[2] for c in calls]
calls.clear(); oq.codex_files_ready = lambda c: "failed: 267"
try: oq.allow_codex_files()
except oq.Stop: pass
print(json.dumps([modes, kept, gone, [grant[1:] == [root, "/grant", "CodexSandboxUsers:(OI)(CI)(RX)"], done], [start, [c[2] for c in calls if c[0] == "icacls"]]]))`);
  assert.deepEqual(modes, [], 'no folder is made private: it would not inherit the permission'); assert.deepEqual(kept, [true, true]); assert.deepEqual(gone, [], 'removed after use');
  assert.deepEqual(grants, [true, [true, false, false, false, true]], 'a refusal or a missing tool stops nothing, and without the accounts nothing runs');
  assert.deepEqual(order, [['/deny', '/grant'], ['/deny', '/grant']], 'at each start, and during the setup even when its check fails: the key is protected first');
});

test('the check after the setup waits while Windows gives its permissions, and only then', () => {
  assert.deepEqual(python(`clock = [0.0]; oq.time = types.SimpleNamespace(**{**vars(oq.time), "monotonic": lambda: clock[0], "sleep": lambda s: clock.__setitem__(0, clock[0] + s)})
def end(answers):
    clock[0], n = 0.0, [0]
    def check(c): n[0] += 1; return answers[min(n[0], len(answers)) - 1]
    oq.codex_files_check = check; return [oq.codex_files_ready("codex"), n[0], clock[0]]
late = "windows sandbox failed: CreateProcessWithLogonW failed: 267"
print(json.dumps([end([late, late, None]), end([late]), end(["CreateProcessWithLogonW failed: 1385"]), end([None])]))`),
  [[null, 3, 10], ['windows sandbox failed: CreateProcessWithLogonW failed: 267', 37, 180], ['CreateProcessWithLogonW failed: 1385', 1, 0], [null, 1, 0]]);
});

test('the Accounts page offers it only where it is needed, says its effect, and shows a failure beside the button', () => {
  const line = fs.readFileSync(CLIENT, 'utf8').match(/^const fileAccess=.*$/m)[0];
  const shown = (codex, job) => new Function('S', 'e', `${line}\nreturn fileAccess();`)({ tools: { codex }, jobs: job ? { 'files-codex': job } : {} }, (x) => x);
  assert.equal(shown({ installed: true, files: null }), ''); assert.equal(shown({ installed: false, files: 'off' }), ''); assert.equal(shown({ installed: true, files: 'on' }), '');
  assert.match(shown({ installed: true, files: 'on' }, { running: false, error: null }), /can now open files/, 'the success is said where the button was');
  assert.match(shown({ installed: true, files: 'on' }, { running: false, error: 'Access is denied.' }), /Access is denied/);
  const card = shown({ installed: true, files: 'off' });
  assert.match(card, /Allow file access/); assert.match(card, /read the files of your account, except folders such as \.ssh and \.aws and the client’s own folder/); assert.match(card, /To undo it/); assert.match(card, /administrator’s permission/);
  assert.match(shown({ installed: true, files: 'off' }, { running: true }), /disabled/);
  assert.match(shown({ installed: true, files: 'off' }, { running: false, error: 'It was refused.' }), /role=alert>It was refused\./);
});

// Asked on 30 December 2026: people may not think of looking at the Accounts page.
test('Home and the proof search page ask for it, only of who uses ChatGPT there, and Not now hides it', () => {
  const src = fs.readFileSync(CLIENT, 'utf8');
  const code = src.match(/^let filesAsked=[\s\S]*?(?=^const home=)/m)[0];
  const banner = (codex, x = {}, asked = false) => new Function('S', 'e', `${code}\nfilesAsked=${asked};return fileBanner();`)({ connected: true, file_note: true, jobs: {}, tools: { codex: { installed: true, signed_in: true, files: 'off', ...codex } }, ...x }, (v) => v);
  const shown = banner({}); assert.match(shown, /needs your permission/); assert.match(shown, /Not now/); assert.match(shown, /data-tool=files/);
  for (const hidden of [banner({ files: null }), banner({ files: 'on' }), banner({ signed_in: false }), banner({ installed: false }), banner({}, { file_note: false }), banner({}, { connected: false })]) assert.equal(hidden, '');
  assert.match(banner({}, { jobs: { 'files-codex': { running: false, error: 'It was refused.' } } }), /role=alert>It was refused\./);
  assert.match(banner({}, { jobs: { 'files-codex': { running: true } } }), /Answer Yes in Windows/);
  assert.match(new Function("S", "e", `${code}\nfileBanner();S.checking_tools=true;S.tools={};return fileBanner();`)({ connected: true, file_note: true, jobs: {}, tools: { codex: { installed: true, signed_in: true, files: "off" } } }, (v) => v), /needs your permission/, "it stays while the accounts are checked again");
  assert.match(banner({ files: 'on' }, { jobs: { 'files-codex': { running: false, error: null } } }, true), /can now open files/);
  assert.match(src.match(/^const home=.*$/m)[0], /\$\{fileBanner\(\)\}/); assert.equal(src.split('${fileBanner()}').length, 4, 'Home, the form and the list of searches');
});

test('Not now is kept on the computer', () => {
  assert.deepEqual(python(`oq.codex_files = lambda *a: "off"
h = oq.make_handler(types.SimpleNamespace(), "t", 1); act = lambda b: h.act(None, "/api/tool/files", b)
before = oq.load_prefs().get("file_access_later"); act({"tool": "codex", "later": True}); after = oq.load_prefs().get("file_access_later")
try: act({"tool": "claude", "later": True}); bad = ""
except oq.Stop as e: bad = str(e)
print(json.dumps([before, after, bad]))`), [null, true, 'Only Codex on Windows needs this.']);
});

test('elsewhere the command says that there is nothing to allow', () => {
  const out = spawnSync('python3', [CLIENT, 'file-access', 'allow'], { encoding: 'utf8', env: { ...process.env, OQ_CONFIG_DIR: os.tmpdir() } });
  if (process.platform !== 'win32') { assert.equal(out.status, 0, out.stderr); assert.match(out.stdout, /Nothing to allow here/); }
});
