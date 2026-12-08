// Regression (Windows, 8 December 2026, seen in a debug recording): pressing Install for ChatGPT on Windows ran
// `npm install -g @openai/codex`, and npm was not on that computer. The button showed "Installing…" for two seconds and came back to
// "Install" with no word: the error went only to the activity log, cut to its last 300 characters, which kept PowerShell's position
// lines and dropped the message, and its accents were garbled (the client read PowerShell's console code page as another one).
// The client now runs OpenAI's own Windows installer, finds codex.exe where it puts it, and the Accounts page shows the error under
// the tool, starting with what went wrong.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const CLIENT = path.resolve('client/oq.py');

test('codex installs on Windows without npm, and the client finds it where the installer puts it', () => {
  const out = spawnSync('python3', ['-c', `
import importlib.util, json, os, shutil, sys, tempfile, pathlib
spec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)
local = pathlib.Path(tempfile.mkdtemp()); b = local / "Programs" / "OpenAI" / "Codex" / "bin"; b.mkdir(parents=True)
exe = b / "codex"; exe.write_text("#!/bin/sh\\n"); exe.chmod(0o755)
os.environ["LOCALAPPDATA"] = str(local); os.environ["PATH"] = "/usr/bin:/bin"; oq.extend_path()
ps = "Au caract\\u00e8re Ligne:1 : 1\\n+ npm install\\n+ ~~~\\n    + CategoryInfo : ObjectNotFound\\n    + FullyQualifiedErrorId : CommandNotFoundException"
print(json.dumps({"nt": oq.tool_install_cmd("codex", True), "claude": oq.tool_install_cmd("claude", True), "posix": oq.tool_install_cmd("codex", False),
  "found": str(b) in os.environ["PATH"].split(os.pathsep) and shutil.which("codex", path=str(b)) == str(exe),
  "error": oq.failure_text("npm : Le terme \\u00abnpm\\u00bb n'est pas reconnu comme nom d'applet de commande.\\n" + ps)}))
`, CLIENT], { encoding: 'utf8' });
  const r = JSON.parse(out.stdout || '{}');
  const nt = (r.nt || []).join(' ');
  assert.doesNotMatch(nt, /npm/, out.stderr);
  assert.match(nt, /irm https:\/\/chatgpt\.com\/codex\/install\.ps1 \| iex$/);
  assert.match(nt, /-ExecutionPolicy Bypass/);
  assert.match(nt, /OutputEncoding = \[System\.Text\.Encoding\]::UTF8/, 'PowerShell writes UTF-8, which check_run reads');
  assert.match(r.claude.join(' '), /claude\.ai\/install\.ps1/);
  assert.deepEqual(r.posix, ['bash', '-c', 'curl -fsSL https://chatgpt.com/codex/install.sh | sh']);
  assert.ok(r.found, 'codex.exe in %LOCALAPPDATA%\\Programs\\OpenAI\\Codex\\bin is found without a new window');
  assert.match(r.error, /^npm : Le terme «npm» n'est pas reconnu/, 'the message comes first, with its accents');
  assert.match(r.error, /FullyQualifiedErrorId/);
  const src = fs.readFileSync(CLIENT, 'utf8');
  assert.match(src, /encoding="utf-8", errors="replace", timeout=1800/);
});

test('the Accounts page shows a failed installation or sign-in under the tool', () => {
  const src = fs.readFileSync(CLIENT, 'utf8');
  const grab = (name) => src.match(new RegExp(`^const ${name}=.*$`, 'm'))[0];
  const toolError = new Function('S', 'e', `${grab('toolError')}\nreturn toolError;`);
  const e = (x) => String(x).replace(/</g, '&lt;');
  const S = (jobs) => ({ jobs });
  const failed = { running: false, error: 'Installing codex failed: npm : <npm> is not recognized' };
  assert.match(toolError(S({ 'install-codex': failed }), e)('codex', { installed: false }), /class=err role=alert>Installing codex failed: npm : &lt;npm>/);
  assert.equal(toolError(S({ 'install-codex': { ...failed, running: true } }), e)('codex', { installed: false }), '', 'not while it runs again');
  assert.equal(toolError(S({ 'install-codex': failed }), e)('codex', { installed: true }), '', 'an installation that worked later hides it');
  assert.match(toolError(S({ 'login-codex': { running: false, error: 'Signing in to codex failed: x' } }), e)('codex', { installed: true }), /Signing in/);
  assert.equal(toolError(S({}), e)('claude', { installed: false }), '');
  assert.match(src, /\$\{toolError\(n,x\)\}/, 'the account row draws it');
});
