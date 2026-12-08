// Proof search on Claude: an explicit choice, with no shell, scoped files, and its own limits.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const CLIENT = path.resolve('client/oq.py');
let tmp; let n = 0;
const fresh = () => { n += 1; const dir = path.join(tmp, `c${n}`); fs.mkdirSync(path.join(dir, 'home'), { recursive: true }); return { ...process.env, HOME: path.join(dir, 'home'), OQ_CONFIG_DIR: path.join(dir, 'config'), OQ_DANUS_BACKEND: '' }; };
const python = (env, body) => execFileSync('python3', ['-c', `
import importlib.util, json, os, pathlib, shutil, stat, subprocess, sys, tempfile, time
spec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)
oq.sys.platform = "darwin"
oq.data_dir().mkdir(parents=True, exist_ok=True)
def refused(fn, *a, **k):
    try:
        fn(*a, **k)
    except oq.Stop:
        return
    raise SystemExit("accepted")
def installed(claude="/bin/echo"):
    m = oq.DanusManager(); m.choose_engine("claude", True); vm = oq.pick_vm()
    (vm.home / "config").mkdir(parents=True, exist_ok=True); (vm.home / "config" / "danus.env").write_text("KEEP=1\\n")
    vm.tools.mkdir(parents=True, exist_ok=True); (vm.tools / "python3").symlink_to(sys.executable)
    oq.shutil.which = lambda name, *a, **k: claude if name == "claude" else None
    return m, vm
def adapter(vm):
    spec = importlib.util.spec_from_file_location("adapter", vm.tools / "adapter.py")
    (vm.tools / "adapter.py").write_text(oq.DANUS_CLAUDE_ADAPTER)
    a = importlib.util.module_from_spec(spec); spec.loader.exec_module(a); return a
${body}
`, CLIENT], { env, encoding: 'utf8' });

before(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-claude-engine-')); });
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('ChatGPT stays the default; Claude needs consent on the Mac, or a token in the isolated machine', () => {
  python(fresh(), `
assert oq.danus_engine() == "chatgpt" and oq.danus_mode() == "isolated"
m = oq.DanusManager()
refused(m.choose_engine, "other", True)
# In the isolated machine Claude needs no consent, but cannot prove before it is connected with a token.
m.choose_engine("claude"); assert oq.danus_engine() == "claude" and oq.danus_mode() == "isolated"
assert not oq.danus_claude_ready()
refused(m.setup, print)
# Directly on the Mac: the consent, given once.
m.choose_engine("claude", True); assert oq.danus_mode() == "native" and oq.danus_claude_ready()
m.choose_mode("isolated"); assert oq.danus_engine() == "claude" and oq.danus_mode() == "isolated", "Claude may now run isolated"
m.choose_engine("chatgpt"); assert oq.danus_engine() == "chatgpt"
oq.sys.platform = "win32"; refused(oq.DanusManager().choose_engine, "claude", True)  # Windows: only in WSL, with a token
`);
});

// Claude in the isolated machine: the machine cannot use the sign-in kept in the Mac's keychain, so Claude signs in there with a
// long-lived token the member creates with claude setup-token. It is stored privately and never printed.
test('the Claude token is checked, stored privately, never printed, and removable', () => {
  const env = fresh();
  python(env, `
refused(oq.save_claude_token, "not a token")
assert oq.read_claude_token() is None and not oq.danus_claude_ready()
tok = "sk-ant-oat01-" + "A" * 60
oq.save_claude_token("  " + tok + "\\n")
p = oq.claude_token_path()
assert oq.read_claude_token() == tok and stat.S_IMODE(p.stat().st_mode) == 0o600
oq.DanusManager().choose_engine("claude")
assert oq.danus_claude_ready() and oq.DanusManager().unavailable_reason() is None
oq.remove_claude_token(); assert oq.read_claude_token() is None
`);
  const tok = `sk-ant-oat01-${'B'.repeat(60)}`;
  const r = spawnSync('python3', [CLIENT, 'danus', 'claude-token'], { env, input: `${tok}\n`, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!r.stdout.includes(tok) && !r.stderr.includes(tok), 'never printed');
  assert.match(r.stdout, /Claude is connected to the isolated machine/);
  assert.equal(fs.readFileSync(path.join(env.OQ_CONFIG_DIR, 'claude_token'), 'utf8').trim(), tok);
  const rm = spawnSync('python3', [CLIENT, 'danus', 'claude-token', '--remove-token'], { env, encoding: 'utf8' });
  assert.equal(rm.status, 0, rm.stderr); assert.ok(!fs.existsSync(path.join(env.OQ_CONFIG_DIR, 'claude_token')));
});

test('in the isolated machine, Claude Code, the adapter, its settings and the token are set up inside it, out of the agents\' reach', () => {
  python(fresh(), `
tok = "sk-ant-oat01-" + "C" * 60
oq.save_claude_token(tok)
m = oq.DanusManager(); m.choose_engine("claude")
class Vm:
    native = False
    name = "test machine"
files = {"/opt/danus/config/danus.env": "KEEP=1\\n"}
scripts = []
def sh(self, vm, script, timeout=600, input_text=None):
    scripts.append(script)
    if script.startswith("cat /opt/danus/config/danus.env"):
        return subprocess.CompletedProcess([], 0, files["/opt/danus/config/danus.env"], "")
    if script == oq.CLAUDE_VM_INSTALL:
        return subprocess.CompletedProcess([], 0, "/home/u\\n/home/u/.local/share/claude/versions/" + oq.CLAUDE_CODE_VERSION + "\\n", "")
    target = script.split("cat > ")[1].split(" ")[0] if "cat > " in script else None
    if target:
        files[target] = input_text
    return subprocess.CompletedProcess([], 0, "", "")
oq.DanusManager.sh = sh
assert m.apply_engine(Vm(), "claude-fable-5-2") is True
d = oq.OQ_CLAUDE_DIR
assert files[d + "/token"].strip() == tok
assert all(tok not in x for x in scripts), "the token travels on the input, never in a command"
assert any("umask 077" in x and "chmod 600 " + d + "/token" in x for x in scripts)
assert files[d + "/danus-claude"].startswith("#!/usr/bin/env python3") and "def child_env" in files[d + "/danus-claude"]
conf = json.loads(files[d + "/danus-claude.json"])
assert conf == {"bin": "/home/u/.local/share/claude/versions/" + oq.CLAUDE_CODE_VERSION, "model": "claude-fable-5-2", "effort": "high", "home": "/home/u", "token_file": d + "/token", "api_key_file": d + "/api_key"}, conf
env = files["/opt/danus/config/danus.env"]
assert env.startswith("KEEP=1\\n# oq-claude-begin\\nDANUS_CODEX_BIN=" + d + "/danus-claude\\n") and "DANUS_WORKER_MODEL=claude-fable-5-2" in env
assert not d.startswith(("/opt/danus/runtime/projects", "/opt/danus/agents")), "the agents read only their project and the Danus instructions"
assert m.apply_engine(Vm(), "claude-fable-5-2") is False, "unchanged: no restart"
m.choose_engine("chatgpt"); assert m.apply_engine(Vm()) is True and files["/opt/danus/config/danus.env"] == "KEEP=1\\n", "back to ChatGPT, the block goes"
m.choose_engine("claude"); oq.remove_claude_token(); refused(m.apply_engine, Vm(), "fable")
`);
});

test('the adapter gives the machine\'s token to Claude alone', () => {
  python(fresh(), `
m, vm = installed(); m.apply_engine(vm); a = adapter(vm)
token_file = vm.tools / "tok"; token_file.write_text("sk-ant-oat01-" + "D" * 60 + "\\n")
conf = vm.tools / "danus-claude.json"
c = json.loads(conf.read_text()); c["token_file"] = str(token_file); conf.write_text(json.dumps(c))
e = a.child_env({"PATH": "/bin", "CLAUDE_CODE_OAUTH_TOKEN": "from the session", "ANTHROPIC_API_KEY": "x"})
assert e["CLAUDE_CODE_OAUTH_TOKEN"] == "sk-ant-oat01-" + "D" * 60 and "ANTHROPIC_API_KEY" not in e
del c["token_file"]; conf.write_text(json.dumps(c))
assert "CLAUDE_CODE_OAUTH_TOKEN" not in a.child_env({"PATH": "/bin", "CLAUDE_CODE_OAUTH_TOKEN": "from the session"}), "on the Mac, its own sign-in"
c["token_file"] = str(vm.tools / "missing"); conf.write_text(json.dumps(c))
try:
    a.child_env({}); raise SystemExit("accepted")
except a.Refused:
    pass
`);
});

test('a run in the isolated machine reads Claude\'s reports through the machine, and restarts only its services', () => {
  python(fresh(), `
class Vm:
    native = False
def sh(self, vm, script, timeout=600, input_text=None):
    assert oq.OQ_CLAUDE_DIR in script and "danus-claude-events" in script
    return subprocess.CompletedProcess([], 0, json.dumps({"role": "worker", "started": True, "model": "claude-fable-5-2"}) + "\\n", "")
oq.DanusManager.sh = sh
run = oq.DanusRun(); run.write(status="running", engine="claude", model="fable", project_id=1)
run.collect(Vm()); assert run.read()["model"] == "claude-fable-5-2"
`);
  const src = fs.readFileSync(CLIENT, 'utf8');
  assert.match(src, /if getattr\(vm, "native", False\):\n\s+vm\.stop\(\)\n\s+else:\n\s+dm\.sh\(vm, f"cd \{DANUS_HOME\} && bash scripts\/services\.sh down all"/, 'stopping the isolated machine would stop the machine');
  assert.match(src, /const claudeConnect=d=>/); assert.match(src, /data-a=claudetokenterm/); assert.match(src, /type=password/);
  assert.match(src, /if\(S\.danus\.mode!=='native'\)\{msg='Connect Claude to the isolated machine first/, 'set up asks for the token first');
});

test('switching the engine changes only its own settings', () => {
  python(fresh(), `
m, vm = installed(); path = vm.home / "config" / "danus.env"
assert m.apply_engine(vm) is True
text = path.read_text(); assert "KEEP=1" in text and f"DANUS_CODEX_BIN={vm.tools / 'danus-claude'}" in text
assert stat.S_IMODE((vm.tools / "danus-claude").stat().st_mode) == 0o700 and stat.S_IMODE((vm.tools / "danus-claude.json").stat().st_mode) == 0o600
assert m.apply_engine(vm) is False, "no restart when nothing changed"
m.choose_engine("chatgpt"); assert m.apply_engine(vm) is True
assert path.read_text() == "KEEP=1\\n"
`);
});

test('the adapter has no shell, scoped files, no API keys, and refuses other launches', () => {
  python(fresh(), `
m, vm = installed(); m.apply_engine(vm); a = adapter(vm)
base = ["exec","--model","opus","--config",'model_reasoning_effort="xhigh"',"-C","/tmp/w","--skip-git-repo-check","--sandbox","workspace-write","-c",'approval_policy="never"',"-c",'mcp_servers.write-paper={command="/usr/bin/false",enabled=false}',"-c",'mcp_servers.danus.command="/py"',"-c",'mcp_servers.danus.args=["-m","danus.gateway"]',"-c",'mcp_servers.danus.env.DANUS_ROLE="worker"',"do it"]
p = a.parse(base); assert p["mcp"]["env"]["DANUS_ROLE"] == "worker"
for bad in (base[:-1]+["--dangerously-bypass-approvals-and-sandbox","x"], ["login"], base[:9]+["danger-full-access"]+base[10:], base[:-1]+["-c",'mcp_servers.write-paper={command="x"}',"x"], base[:-1]+["-c",'model_provider="evil"',"x"]):
    try:
        a.parse(bad); raise SystemExit("accepted")
    except a.Refused:
        pass
with tempfile.TemporaryDirectory() as t:
    cmd = a.build(p, {}, pathlib.Path(t))
assert cmd[cmd.index("--tools")+1] == "Read,Write,Edit,Glob,Grep,WebSearch" and not any("Bash" in x for x in cmd)
assert cmd[cmd.index("--permission-mode")+1] == "dontAsk" and cmd[cmd.index("--model")+1] == "opus" and cmd[cmd.index("--effort")+1] == "high"
assert cmd[cmd.index("--setting-sources")+1] == "" and "--strict-mcp-config" in cmd
allowed = cmd[cmd.index("--allowedTools")+1:]
assert not any(x.startswith(("Read(//**", "Write(//**", "Edit(//**")) for x in allowed)
e = a.child_env({"PATH":"/bin","ANTHROPIC_API_KEY":"x","CLAUDE_CODE_OAUTH_TOKEN":"y","OPENAI_API_KEY":"z","CODEX_HOME":"/c"})
assert not {"ANTHROPIC_API_KEY","CLAUDE_CODE_OAUTH_TOKEN","OPENAI_API_KEY","CODEX_HOME"} & set(e)
`);
});

// Regression (live, from 1.22.10 to 1.25.1): when Claude finished, the adapter named a variable it did not have while reporting the
// model, crashed, and exited 1. Every worker round counted as failed, the run never learned the exact model (so its facts waited),
// and Danus's verifier answered HTTP 500 to every fact_submit, though Claude had found the proofs correct: no fact in a whole run.
test('a finished Claude call exits 0 and reports the model asked for, not its helper', () => {
  python(fresh(), `
m, vm = installed(); m.apply_engine(vm); a = adapter(vm)
fake = vm.tools / "fake-claude"
result = {"type": "result", "subtype": "success", "duration_ms": 5, "num_turns": 1, "result": "done", "is_error": False,
          "modelUsage": {"claude-fable-5-2": {"outputTokens": 40, "inputTokens": 3}, "claude-haiku-5-5": {"outputTokens": 90}}}
fake.write_text("#!/bin/sh\\ncat > /dev/null\\necho '" + json.dumps(result) + "'\\n"); fake.chmod(0o755)
(vm.tools / "danus-claude.json").write_text(json.dumps({"bin": str(fake), "model": "fable", "effort": "high"}))
with tempfile.TemporaryDirectory() as w:
    argv = ["exec","--model","fable","-C",w,"--skip-git-repo-check","--sandbox","workspace-write","-c",'mcp_servers.danus.command="/py"',"-c",'mcp_servers.danus.args=["-m","danus.gateway"]',"-c",'mcp_servers.danus.env.DANUS_ROLE="verifier"',"check it"]
    assert a.main(argv) == 0
ev = [json.loads(x) for x in (vm.tools / "danus-claude-events.jsonl").read_text().splitlines()]
assert ev[-1]["model"] == "claude-fable-5-2" and ev[-1]["role"] == "verifier" and not ev[-1]["failed"] and ev[-1]["tokens"] == 133, ev
`);
});

test('a Claude run needs a time limit, a sign-in, and a Claude model', () => {
  python(fresh(), `
m, vm = installed(); m.save(ready=True); oq.save_prefs(proof_engine="danus")
oq.save_config({"url": "http://127.0.0.1:9", "key": "ouk_test"})
oq.tool_signed_in = lambda name: True; oq.billing_problem = lambda *a: None; oq.danus_block = lambda run: None
run = oq.DanusRun(); run.execute = lambda api: None
refused(run.start, {"project_id": 1, "minutes": 0})
refused(run.start, {"project_id": 1, "minutes": 10, "model": "gpt-5.6-sol"})
oq.tool_signed_in = lambda name: False; refused(run.start, {"project_id": 1, "minutes": 10})
oq.tool_signed_in = lambda name: True
run.start({"project_id": 1, "minutes": 10}, background=False)
s = run.read(); assert s["engine"] == "claude" and s["model"] == "opus"
`);
});

test('usage, the real model, limits and repeated errors are collected', () => {
  python(fresh(), `
m, vm = installed(); run = oq.DanusRun(); run.write(status="running", engine="claude", model="opus", project_id=1)
events = vm.tools / "danus-claude-events.jsonl"
put = lambda *rows: events.write_text("".join(json.dumps(r) + "\\n" for r in rows))
put({"role":"verifier","failed":False,"model":"claude-haiku-5-5","tokens":5}, {"role":"worker","failed":False,"model":"claude-opus-5-5","tokens":7}, "not an event")
run.collect(vm); assert run.read()["model"] == "claude-opus-5-5" and oq.Ledger().read()["tokens"] == 12 and not events.exists()
put({"role":"worker","failed":True,"error":"You have hit your usage limit","tokens":0})
run.collect(vm); assert oq.Ledger().read()["holds"]["claude"]["until"] > time.time()
d = oq.Ledger().read(); d["holds"] = {}; oq.Ledger().write(d)
assert oq.danus_block({"engine":"claude","project_id":1}) is None, "no usage percentage is needed"
put(*[{"role":"worker","failed":True,"error":"bad auth","tokens":0}]*2); run.collect(vm)
put({"role":"worker","failed":False,"tokens":1}, {"role":"worker","failed":True,"error":"bad auth","tokens":0}); run.collect(vm)
put(*[{"role":"worker","failed":True,"error":"bad auth","tokens":0}]*2)
try:
    run.collect(vm); raise SystemExit("three errors in a row were ignored")
except RuntimeError as e:
    assert "bad auth" in str(e)
`);
});

test('facts wait for the exact model name, except at the end of a run', () => {
  python(fresh(), `
m, vm = installed(); run = oq.DanusRun(); calls = []
class Graph:
    def fetch_graph(self, *a, **k):
        calls.append(1); return False
s = {"engine": "claude", "model": "opus", "project_id": 1}
run.sync(None, Graph(), vm, "x", pathlib.Path("g"), s); assert not calls
run.sync(None, Graph(), vm, "x", pathlib.Path("g"), s, final=True); assert calls
run.sync(None, Graph(), vm, "x", pathlib.Path("g"), {**s, "model": "claude-opus-5-5"}); assert len(calls) == 2
`);
});

// Regression (live, 2 December 2026): a run on "fable" verified facts at 10:16 and 10:24 but sent none. Its facts waited for the exact
// model, which the adapter reported only when the Claude call ended, and one call lasts a whole round (40 minutes and more).
test('the exact model is known as soon as a Claude call starts, without counting as a finished call', () => {
  python(fresh(), `
m, vm = installed(); m.apply_engine(vm); a = adapter(vm)
fake = vm.tools / "fake-claude"
init = {"type": "system", "subtype": "init", "model": "claude-fable-5-2", "tools": []}
# A call still running: it has said who it is, and nothing else yet.
fake.write_text("#!/bin/sh\\ncat > /dev/null\\necho '" + json.dumps(init) + "'\\nexit 1\\n"); fake.chmod(0o755)
(vm.tools / "danus-claude.json").write_text(json.dumps({"bin": str(fake), "model": "fable", "effort": "high"}))
with tempfile.TemporaryDirectory() as w:
    argv = ["exec","--model","fable","-C",w,"--skip-git-repo-check","--sandbox","workspace-write","-c",'mcp_servers.danus.command="/py"',"-c",'mcp_servers.danus.args=["-m","danus.gateway"]',"-c",'mcp_servers.danus.env.DANUS_ROLE="worker"',"prove it"]
    a.main(argv)
lines = (vm.tools / "danus-claude-events.jsonl").read_text().splitlines()
first = json.loads(lines[0]); assert first == {"role": "worker", "started": True, "model": "claude-fable-5-2"}, first
(vm.tools / "danus-claude-events.jsonl").write_text(lines[0] + "\\n")
run = oq.DanusRun(); run.write(status="running", engine="claude", model="fable", project_id=1, claude_failures=2)
run.collect(vm)
assert run.read()["model"] == "claude-fable-5-2" and run.read()["claude_failures"] == 2, "a start is neither a success nor a failure"
`);
});

// Regression (a member, 2 December 2026): with only Claude installed, Prove new facts said "Proving with ChatGPT needs a ChatGPT
// account … or choose Claude", without saying where; the member had chosen Opus under Work, which does not change the engine.
// Claude is now proposed when ChatGPT is not installed.
// Regression (3 December 2026): once Claude could run in the isolated machine, Windows and Linux still forced ChatGPT ("Proving
// with Claude is only available on a Mac for now"), and the page hid the engine choice there.
test('without ChatGPT, Claude is proposed for proving on every system: consent on a Mac, a token in the isolated machine', () => {
  python(fresh(), `
oq.shutil.which = lambda name, *a, **k: "/bin/echo" if name == "claude" else None
m = oq.DanusManager()
assert oq.danus_engine() == "claude", "proposed, nothing chosen yet"
assert m.unavailable_reason() is None, "the page offers to set it up"
refused(m.setup, print)  # but not before the member accepts that it runs on the Mac
m.choose_engine("chatgpt")
said = m.unavailable_reason()
assert oq.danus_engine() == "chatgpt" and "choose Claude under AI engine on this page" in said, said
for system in ("linux", "win32"):
    oq.sys.platform = system; m.save(engine=None)
    assert oq.danus_engine() == "claude", system
    m.choose_engine("chatgpt")
    said = m.unavailable_reason()
    assert "choose Claude under AI engine on this page" in said and "only available on a Mac" not in said, (system, said)
    m.choose_engine("claude")  # in the isolated machine (WSL on Windows): no consent, a token instead
    assert oq.danus_engine() == "claude" and oq.danus_mode() == "isolated" and not oq.danus_claude_ready()
    oq.save_claude_token("sk-ant-oat01-" + "a" * 40)
    assert oq.danus_claude_ready(), system
    oq.remove_claude_token()
oq.shutil.which = lambda name, *a, **k: "/bin/echo"
oq.sys.platform = "darwin"; m.save(engine=None)
assert oq.danus_engine() == "chatgpt", "with both installed, ChatGPT stays the default"
`);
});

// Regression (live, 2 December 2026): a proof search on Claude reached Claude's limit and recorded the hold without saying which
// AI it held, so the client held ChatGPT too: no ChatGPT work, no ChatGPT check of Claude's work, no proof search with ChatGPT. A
// hold also lost its AI when the day changed, and the client kept one hold only: a second AI's limit replaced the first one's.
test('each AI has its own hold: every combination of main AI and held AIs', () => {
  python(fresh(), `
m, vm = installed()
oq.tool_signed_in = lambda name: True; oq.billing_problem = lambda *a: None
oq.UsageReader.read = staticmethod(lambda *a, **k: [{"name": "session", "used": 1}, {"name": "weekly", "used": 1}])
oq.shutil.which = lambda name, *a, **k: "/bin/echo"
def holds(*tools):
    oq.Ledger().write({"day": time.strftime("%Y-%m-%d"), "tasks": 0, "seconds": 0, "tokens": 0, "holds": {}})
    for t in tools:
        oq.Ledger().block(f"{t} reports that its limit is reached.", time.time() + 3600, t)
for main in ("claude", "codex"):
    other = "codex" if main == "claude" else "claude"
    for held in ((), ("claude",), ("codex",), ("claude", "codex")):
        holds(*held)
        for t in ("claude", "codex"):
            allowed, reason, _, _ = oq.guard(t)
            assert allowed == (t not in held), (main, held, t, reason)
            if t in held:
                assert reason.startswith(t), "its own reason"
        # The main AI at its limit: the other one keeps checking, unless it is held too.
        expect = None if main not in held else (None if other in held else other)
        assert (oq.other_tool(main) if main in held else None) == expect, (main, held)
        for engine, tool in (("claude", "claude"), ("chatgpt", "codex")):
            b = oq.danus_block({"engine": engine, "project_id": 1, "stop_session": 90, "stop_weekly": 90})
            assert (b is not None) == (tool in held), (engine, held, b)
# What a proof search on Claude reports holds Claude alone, also the next day.
holds()
run = oq.DanusRun(); run.write(status="running", engine="claude", model="claude-fable-5-2", project_id=1)
(vm.tools / "danus-claude-events.jsonl").write_text(json.dumps({"role": "worker", "failed": True, "error": "You have hit your usage limit", "tokens": 0}) + "\\n")
run.collect(vm)
assert set(oq.Ledger().read()["holds"]) == {"claude"}
raw = json.loads(oq.Ledger().path.read_text()); raw["day"] = "2000-01-01"; oq.Ledger().path.write_text(json.dumps(raw))
assert set(oq.Ledger().read()["holds"]) == {"claude"}, "the next day it still holds Claude only"
# A limit met while ChatGPT checks Claude's work holds ChatGPT, not the main AI.
try:
    oq.check_limit_text("You've hit your usage limit", "codex")
except oq.LimitReached as e:
    assert e.tool == "codex" and str(e).startswith("ChatGPT")
# A hold written by an older client: tagged, it holds its AI; untagged, both, as before.
oq.Ledger().path.write_text(json.dumps({"day": time.strftime("%Y-%m-%d"), "tasks": 0, "seconds": 0, "tokens": 0, "blocked_until": time.time() + 600, "blocked_reason": "x", "blocked_tool": "codex"}))
assert set(oq.Ledger().read()["holds"]) == {"codex"}
oq.Ledger().path.write_text(json.dumps({"day": time.strftime("%Y-%m-%d"), "tasks": 0, "seconds": 0, "tokens": 0, "blocked_until": time.time() + 600, "blocked_reason": "x", "blocked_tool": None}))
assert set(oq.Ledger().read()["holds"]) == {"claude", "codex"}
refused_tool = False
try:
    oq.Ledger().block("x", time.time() + 60, None)
except ValueError:
    refused_tool = True
assert refused_tool, "a hold always names its AI"
`);
});

// Regression (live, 3 December 2026): Claude's 5-hour limit failed five rounds within seconds ("You've hit your 5-hour limit ·
// resets 10am"). The client read it as Claude's limit, but the check for agents that all stopped ran first and ended the run as
// "Every agent stopped: 5 consecutive failed rounds" — and a run set to wait for the reset would have ended too.
test('agents stopped by a usage limit are the limit\'s work, not a broken setup', () => {
  python(fresh(), `
m, vm = installed(); run = oq.DanusRun(); run.write(status="running", engine="claude", model="claude-fable-5-2", project_id=1, on_limit="resume")
oq.tool_signed_in = lambda name: True; oq.billing_problem = lambda *a: None
events = vm.tools / "danus-claude-events.jsonl"
events.write_text(json.dumps({"role": "worker", "failed": True, "error": "You've hit your 5-hour limit · resets 10am (Europe/Paris)", "tokens": 0}) + "\\n")
run.collect(vm)
statuses = '{"state": "error", "error": "5 consecutive failed rounds"}'
assert oq.danus_agents_failed(statuses) == "5 consecutive failed rounds"
b = oq.danus_block(run.read())
assert b and b[0].startswith("Claude reports that its limit"), b
`);
  const src = fs.readFileSync(CLIENT, 'utf8');
  assert.match(src, /failed = danus_agents_failed\([^\n]*\n\s+if failed and not danus_block\(s\):/, 'the limit is handled first, as the run chose: end or wait');
});

// Asked on 4 December 2026: a search on Claude ran 75 minutes, then stopped at the subscription's 5-hour limit, and the platform
// showed nothing of it. The adapter now reports each step of its agent; the run keeps the latest and sends them, with its state, to
// the platform with each heartbeat, and its last state when it ends.
test('the agents\' steps reach the run, and the run sends where it stands with its heartbeat', () => {
  python(fresh(), `
m, vm = installed(); a = adapter(vm)
line = lambda **e: json.dumps(e)
steps = a.activity(line(type="assistant", message={"content": [{"type": "text", "text": "Trying  the\\ncoding step."},
    {"type": "tool_use", "name": "mcp__danus__fact_search", "input": {"query": "triple jump"}}, {"type": "tool_use", "name": "Read", "input": {"file_path": "/x/y/facts/ab.md"}}]}))
assert steps == [{"kind": "text", "text": "Trying the coding step."}, {"kind": "tool", "text": "fact_search: triple jump"}, {"kind": "tool", "text": "Read: ab.md"}], steps
assert a.activity(line(type="user", message={"content": [{"type": "tool_result", "content": "a long result"}]})) == [], "results are not steps"
assert a.activity(line(type="user", message={"content": [{"type": "tool_result", "is_error": True, "content": [{"type": "text", "text": "too large"}]}]})) == [{"kind": "error", "text": "too large"}]
assert a.activity(line(type="result", subtype="success", result="You've hit your 5-hour limit · resets 6pm (Europe/Paris)", num_turns=1))[0]["kind"] == "error"
assert a.activity(line(type="result", subtype="success", result="Done.", num_turns=21)) == [{"kind": "done", "text": "Ended its call after 21 turns"}]
assert a.activity("plain text") == []
run = oq.DanusRun(); run.write(status="running", engine="claude", model="claude-fable-5-2", project_id=1, facts=[5, 6], active_seconds=4500)
events = vm.tools / "danus-claude-events.jsonl"
events.write_text("".join(json.dumps({"role": "worker", "activity": {"kind": "tool", "text": f"step {i}"}, "at": 1796393000 + i}) + "\\n" for i in range(15)))
run.collect(vm)
kept = run.read()["activity"]
assert [x["text"] for x in kept] == [f"step {i}" for i in range(3, 15)], kept
assert oq.Ledger().read().get("tokens", 0) == 0, "a step is not a call: nothing counted"
p = oq.danus_progress({**run.read(), "status": "failed", "stop_reason": "Every agent stopped."}, '{"worker": "high", "state": "error", "round": 5, "error": "5 consecutive failed rounds"}')
assert p["state"] == "failed" and p["reason"] == "Every agent stopped." and p["facts"] == 2 and p["active_seconds"] == 4500, p
assert p["agents"] == [{"name": "high", "state": "error", "round": 5, "error": "5 consecutive failed rounds"}]
assert p["billing"] == "subscription", "no key: the subscription"
assert len(p["steps"]) == 12
sent = []
class Api:
    def post(self, url, body): sent.append((url, body))
assert run.keep_lease(Api(), {"task_id": 9, "lease": "L"}, p)
assert sent == [("/api/ai/tasks/9/heartbeat", {"lease": "L", "progress": p})]
`);
  const src = fs.readFileSync(CLIENT, 'utf8');
  assert.match(src, /for step in activity\(line\):\n\s+report\(role=role, activity=step/, 'the adapter reports each step as it comes');
  assert.match(src, /if not self\.keep_lease\(api, s, danus_progress\(self\.read\(\), self\.statuses\)\):/, 'sent while it runs');
  assert.match(src, /self\.keep_lease\(api, s, danus_progress\(s, self\.statuses\)\)/, 'and while it waits');
  assert.match(src, /danus_progress\(\{\*\*self\.read\(\), "status": final_status, "stop_reason": reason\}, self\.statuses\)\)\n\s+self\.finish\(/, 'and its last state, before it ends');
});
