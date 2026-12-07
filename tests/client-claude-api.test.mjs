// A Claude API key on the Accounts page: for all Claude work, or only while the subscription is on hold, under a monthly cap.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const CLIENT = path.resolve('client/oq.py');
const KEY = `sk-ant-api03-${'k'.repeat(40)}`;
let tmp; let n = 0;
const fresh = () => {
  n += 1;
  const dir = path.join(tmp, `c${n}`);
  fs.mkdirSync(path.join(dir, 'home'), { recursive: true });
  const env = { ...process.env, HOME: path.join(dir, 'home'), OQ_CONFIG_DIR: path.join(dir, 'config') };
  delete env.ANTHROPIC_API_KEY;
  return env;
};
const python = (env, body) => execFileSync('python3', ['-c', `
import importlib.util, json, os, pathlib, stat, sys, time, types
spec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)
oq.data_dir().mkdir(parents=True, exist_ok=True)
KEY = ${JSON.stringify(KEY)}
def refused(fn, *a, **k):
    try:
        fn(*a, **k)
    except oq.Stop as e:
        return str(e)
    raise SystemExit("accepted")
def on_hold():
    oq.Ledger().block("Claude reports that its limit is reached.", time.time() + 3600, "claude")
${body}
`, CLIENT], { env, encoding: 'utf8' });

before(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-claude-api-')); });
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('the key is kept on this computer, readable by its owner only, and never shown', () => {
  python(fresh(), `
assert "subscription token" in refused(oq.save_claude_api_key, "sk-ant-oat01-" + "t" * 40)
assert "not a Claude API key" in refused(oq.save_claude_api_key, "hello")
oq.save_claude_api_key("  " + KEY + "\\n")
assert oq.read_claude_api_key() == KEY
assert stat.S_IMODE(os.stat(oq.claude_api_key_path()).st_mode) == 0o600
pub = oq.claude_api_public(oq.load_limits())
assert pub["key"] is True and KEY not in json.dumps(pub), pub
oq.remove_claude_api_key()
assert oq.read_claude_api_key() is None
`);
});

test('"hold": the key is used only while the subscription is on hold, with a key, under the cap', () => {
  python(fresh(), `
oq.save_limits({"ai_billing": {"claude": "hold"}})
assert oq.billing_of(oq.load_limits(), "claude") == "hold"
assert oq.billing_of(oq.load_limits(), "codex") == "subscription"
on_hold()
assert not oq.claude_api_now(), "no key: Claude waits for the reset"
oq.save_claude_api_key(KEY)
assert oq.claude_api_now()
env = oq.safe_env("claude")
assert env.get("ANTHROPIC_API_KEY") == KEY
assert oq.day_for(oq.Ledger().read(), "claude")["blocked_until"] == 0, "the hold does not stop Claude on the key"
assert oq.guard("claude")[0]
oq.ApiSpend().add(100.0)
assert not oq.claude_api_now(), "the cap of 100 dollars is reached"
assert oq.day_for(oq.Ledger().read(), "claude")["blocked_until"] > time.time(), "back to waiting for the reset"
assert "ANTHROPIC_API_KEY" not in oq.safe_env("claude")
oq.save_limits({"claude_api_cap_usd": 0})
assert oq.claude_api_now(), "0 means no cap"
oq.Ledger().clear("claude")
assert not oq.claude_api_now(), "the subscription is back at the reset"
assert "ANTHROPIC_API_KEY" not in oq.safe_env("claude")
`);
});

test('"api": every Claude call uses the key until the cap, which then holds Claude until the 1st', () => {
  python(fresh(), `
oq.save_claude_api_key(KEY)
oq.save_limits({"ai_billing": {"claude": "api"}, "claude_api_cap_usd": 5})
assert oq.claude_api_now() and oq.safe_env("claude")["ANTHROPIC_API_KEY"] == KEY
assert "ANTHROPIC_API_KEY" not in oq.safe_env("codex")
oq.ApiSpend().add(5.01)
day = oq.day_for(oq.Ledger().read(), "claude")
assert day["blocked_until"] == oq.month_start(time.time(), 1) and "cap of $5" in day["blocked_reason"], day
assert not oq.guard("claude")[0]
assert oq.clean_limits({"claude_api_cap_usd": "12.5"})["claude_api_cap_usd"] == 12.5
refused(oq.clean_limits, {"claude_api_cap_usd": -1})
refused(oq.billing_setting, {"codex": "hold"})
`);
});

test('a rate limit or used-up credit of the API holds the API, not a longer subscription hold', () => {
  python(fresh(), `
oq.save_claude_api_key(KEY)
oq.save_limits({"ai_billing": {"claude": "hold"}})
on_hold()
sub = oq.Ledger().read()["holds"]["claude"]["until"]
oq.api_failed('API Error: {"api_error_status":429,"type":"rate_limit_error"}')
assert oq.ApiSpend().read()["held_until"] > time.time() and not oq.claude_api_now()
oq.Ledger().block("The API limit", time.time() + 60, "claude")
assert oq.Ledger().read()["holds"]["claude"]["until"] == sub, "the later hold is kept"
oq.save_claude_api_key(KEY)
assert oq.claude_api_now(), "a key saved again releases the API"
try:
    oq.api_failed("Credit balance is too low")
    raise SystemExit("no limit")
except oq.LimitReached as e:
    assert e.tool == "claude" and "credit" in str(e)
assert "credit" in oq.ApiSpend().read()["held_reason"]
`);
});

test('a Claude call on the key gets the key and counts its cost; on the subscription, neither', () => {
  const env = fresh();
  const bin = path.join(tmp, `bin${n}`); fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\ncat >/dev/null\necho "\${ANTHROPIC_API_KEY:-none}" >> "${bin}/seen"\necho '{"structured_output":{"ok":true},"total_cost_usd":0.25,"modelUsage":{}}'\n`, { mode: 0o755 });
  env.PATH = `${bin}:${env.PATH}`;
  python(env, `
work = pathlib.Path(oq.data_dir()) / "w"; work.mkdir()
oq.save_claude_api_key(KEY)
oq.save_limits({"ai_billing": {"claude": "hold"}})
oq.run_ai("claude", "p", {"type": "object"}, work, None, False, 30)
assert oq.ApiSpend().read()["usd"] == 0, "the subscription costs nothing here"
on_hold()
oq.run_ai("claude", "p", {"type": "object"}, work, None, False, 30)
assert oq.ApiSpend().read()["usd"] == 0.25
`);
  assert.deepEqual(fs.readFileSync(path.join(bin, 'seen'), 'utf8').trim().split('\n'), ['none', KEY]);
});

test('a proof search puts the key where the adapter reads it while the API is used, and counts the cost it reports', () => {
  python(fresh(), `
tools = pathlib.Path(oq.data_dir()) / "tools"; tools.mkdir()
vm = types.SimpleNamespace(native=True, tools=tools)
run = oq.DanusRun(); run.write(engine="claude")
oq.save_claude_api_key(KEY)
oq.save_limits({"ai_billing": {"claude": "hold"}})
run.api_key_put = ""
run.api_switch(vm)
assert not (tools / "api_key").exists(), "the subscription is not on hold"
on_hold()
run.api_switch(vm)
assert (tools / "api_key").read_text().strip() == KEY and stat.S_IMODE(os.stat(tools / "api_key").st_mode) == 0o600
(tools / "danus-claude.json").write_text(json.dumps({"api_key_file": str(tools / "api_key")}))
spec = importlib.util.spec_from_file_location("adapter", tools / "adapter.py")
(tools / "adapter.py").write_text(oq.DANUS_CLAUDE_ADAPTER)
a = importlib.util.module_from_spec(spec); spec.loader.exec_module(a)
assert a.child_env({"ANTHROPIC_API_KEY": "from-the-session", "PATH": "/bin"})["ANTHROPIC_API_KEY"] == KEY
(tools / "danus-claude-events.jsonl").write_text(json.dumps({"role": "worker", "tokens": 10, "api": True, "cost_usd": 1.5}) + "\\n" + json.dumps({"role": "worker", "tokens": 10, "cost_usd": 9}) + "\\n")
run.collect(vm)
assert oq.ApiSpend().read()["usd"] == 1.5, "only calls on the key count"
# A Danus round is one call that can last hours, and its cost came only at its end: the spending shown stood still while the run went
# on, and the monthly cap could not stop it (live, 4 December). The adapter now reports what the call spends while it runs.
m = lambda out: json.dumps({"type": "assistant", "message": {"id": "m1", "model": "claude-fable-5-2", "usage": {"input_tokens": 1000, "output_tokens": out, "cache_read_input_tokens": 100000}}})
spent = {}
assert abs(a.running_cost(m(20000), spent) - 0.828) < 1e-9
assert abs(a.running_cost(m(50000), spent) - 2.028) < 1e-9, "a message in several parts counts once, with its last usage"
assert a.running_cost(json.dumps({"type": "user"}), spent) is None
calls = oq.ApiSpend().read()["calls"]
oq.save_limits({"ai_billing": {"claude": "api"}, "claude_api_cap_usd": 3})
(tools / "danus-claude-events.jsonl").write_text(json.dumps({"role": "worker", "progress": True, "api": True, "cost_usd": 2.028}) + "\\n")
run.collect(vm)
assert abs(oq.ApiSpend().read()["usd"] - 3.528) < 1e-9 and oq.ApiSpend().read()["calls"] == calls, "counted while the call runs"
assert oq.claude_api_capped(oq.load_limits()) == 3, "the cap is reached before the call ends"
(tools / "danus-claude-events.jsonl").write_text(json.dumps({"role": "worker", "tokens": 10, "api": True, "cost_usd": 1.9 - 2.028}) + "\\n")
run.collect(vm)
assert abs(oq.ApiSpend().read()["usd"] - 3.4) < 1e-9 and oq.ApiSpend().read()["calls"] == calls + 1, "the exact cost replaces the estimate"
oq.save_limits({"ai_billing": {"claude": "hold"}})
oq.Ledger().clear("claude")
run.api_switch(vm)
assert not (tools / "api_key").exists()
assert "ANTHROPIC_API_KEY" not in a.child_env({"ANTHROPIC_API_KEY": "from-the-session", "PATH": "/bin"})
`);
});

// "My API key for all Claude work" with no key saved counted as working through the API: Claude's calls ran on the subscription
// all the same, a proof search failed five rounds at the subscription's 5-hour limit instead of waiting for its reset, and the
// subscription's notional cost was added to the month's API spending (4 December).
// 4 December 2026: "API key only" without a key counted as the API (1.26.7): calls ran on the subscription past its 5-hour limit.
// 1.26.8 then ran them on the subscription at its limits, which this choice must never do: without a usable key Claude waits, and
// says why. "Subscription, then API key" still works on the subscription without a key.
test('API key only never uses the subscription: without a usable key, Claude waits and says why', () => {
  python(fresh(), `
oq.save_limits({"ai_billing": {"claude": "api"}})
assert oq.read_claude_api_key() is None and not oq.claude_api_available()
assert oq.claude_api_now() is False
day = oq.day_for(oq.Ledger().read(), "claude")
assert day["blocked_until"] > time.time() and "no key is saved" in day["blocked_reason"], day
try:
    oq.claude_call_api(); raise SystemExit("a call ran without the key")
except oq.LimitReached as e:
    assert "does not use your subscription" in str(e) and e.tool == "claude"
assert "ANTHROPIC_API_KEY" not in oq.safe_env("claude"), "sign-in checks still run, without a key"
oq.shutil.which = lambda name, *a, **k: "/usr/bin/true" if name == "claude" else None
oq.tool_signed_in("claude")  # the Accounts page still reads whether Claude is signed in
run = oq.DanusRun(); s = run.write(engine="claude", project_id=1)
assert oq.danus_block(s) and "no key is saved" in oq.danus_block(s)[0]
oq.save_claude_api_key(KEY)
assert oq.claude_api_now() is True and oq.claude_call_api() is True
assert oq.day_for(oq.Ledger().read(), "claude")["blocked_until"] == 0, "with a key, the API works"
# A key Anthropic rejects holds the API until another key is saved; Claude waits, it does not turn to the subscription.
try:
    oq.api_failed('API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}'); raise SystemExit("not stopped")
except oq.LimitReached as e:
    assert "rejected" in str(e) and e.until < time.time() + 3600
assert oq.claude_api_now() is False
assert "rejected" in oq.day_for(oq.Ledger().read(), "claude")["blocked_reason"]
oq.save_claude_api_key(KEY)
assert oq.claude_api_now() is True, "a new key releases it"
# Credit used up and the cap: the same wait.
try:
    oq.api_failed("Your credit balance is too low to access the Anthropic API.")
except oq.LimitReached:
    pass
assert "does not use your subscription" in oq.day_for(oq.Ledger().read(), "claude")["blocked_reason"]
# "Subscription, then API key" without a key: the subscription, at its own limits.
oq.ApiSpend().release(); oq.remove_claude_api_key(); oq.save_limits({"ai_billing": {"claude": "hold"}})
assert oq.claude_call_api() is False and oq.claude_api_block() is None
on_hold()
assert oq.day_for(oq.Ledger().read(), "claude")["blocked_until"] > time.time(), "the subscription's limit holds Claude"
`);
});

// The proof search's adapter signs Claude in with the subscription when it finds no key: with API key only, the client writes a
// marker there instead, and the adapter refuses the call.
test('with API key only and no usable key, the proof search adapter refuses calls instead of using the subscription', () => {
  python(fresh(), `
oq.save_limits({"ai_billing": {"claude": "api"}})
class VM:
    native = True
    tools = oq.data_dir() / "tools"
run = oq.DanusRun(); run.write(engine="claude", project_id=1)
vm = VM(); run.api_switch(vm)
assert (vm.tools / "api_key").read_text().strip() == oq.API_ONLY_NO_KEY
spec = importlib.util.spec_from_file_location("adapter", vm.tools / "adapter.py")
(vm.tools / "adapter.py").write_text(oq.DANUS_CLAUDE_ADAPTER)
a = importlib.util.module_from_spec(spec); spec.loader.exec_module(a)
a.settings = lambda: {"home": "/tmp", "api_key_file": str(vm.tools / "api_key")}
try:
    a.child_env({}); raise SystemExit("the adapter would run Claude on the subscription")
except a.Refused as e:
    assert "instead of using the subscription" in str(e)
oq.save_claude_api_key(KEY); run.api_switch(vm)
assert (vm.tools / "api_key").read_text().strip() == KEY
assert a.child_env({})["ANTHROPIC_API_KEY"] == KEY
oq.save_limits({"ai_billing": {"claude": "hold"}}); oq.remove_claude_api_key(); run.api_switch(vm)
assert not (vm.tools / "api_key").exists(), "with the subscription first, no marker: the adapter signs in with the subscription"
run.api_switch(vm, off=True)
`);
});

test('the Accounts page offers the three choices for Claude, the key, the cap and the month', () => {
  const ui = python(fresh(), 'print(oq.UI_HTML)');
  for (const x of ['claude:subscription', 'claude:hold', 'claude:api']) assert.ok(ui.includes('data-billing="claude:${x}"') || ui.includes(`data-billing="${x}"`), x);
  // Four choices as two questions: what Claude uses first, and whether it waits or switches when that cannot be used.
  assert.match(ui, /<span class=bill-l>Uses first<\/span>/); assert.match(ui, /<span class=bill-l>When it cannot be used<\/span>/);
  assert.match(ui, /r\('first',sw\?'hold':'subscription',!keyFirst,/); assert.match(ui, /r\('first',sw\?'api_then':'api',keyFirst,/);
  assert.match(ui, /r\('then',keyFirst\?'api':'subscription',!sw,/); assert.match(ui, /r\('then',keyFirst\?'api_then':'hold',sw,/);
  for (const k of ['subscription', 'hold', 'api_then', 'api']) assert.match(ui, new RegExp(`[{,]${k}:'`), `a summary for ${k}`);
  assert.match(ui, /data-a=apikeysave/); assert.match(ui, /data-a=apicapsave/); assert.match(ui, /\/api\/claude-api-key/);
  assert.match(ui, /working with your API key/);
  // Replace showed its field only at the next refresh, up to 3 s later: a press blocks renders until a timeout after it, and the
  // click came first (found by clicking through the page, 4 December 2026). The click ends the press.
  assert.match(ui, /document\.addEventListener\('click',ev=>\{pressing=false;/);
  // A key Anthropic rejected is held until another is saved: no date a month away (4 December 2026).
  assert.match(ui, /a\.held_until-Date\.now\(\)\/1000>7\*86400\?`Held until you save another key: /);
  assert.match(ui, /No key is saved: Claude waits until you save one below\. With this choice it never uses your subscription\./);
  // At 1024 and 800 px, Replace and Remove stood in a column beside the key's text: they stay on one line, and wrap on a phone.
  assert.match(ui, /\.api-box \.row \.actions\{flex-wrap:nowrap;flex-shrink:0;width:auto\}/);
  // On Prove new facts, the token's and the API key's buttons stood in a column beside their text at 1024 px, and ran off the page
  // at 800 px: each is a part of the Installed panel, its text on its own lines, its buttons in a row below.
  for (const title of ['Claude is connected to the isolated machine', 'Claude signs in with your API key in the isolated machine']) {
    assert.ok(ui.includes(`<div class=inst-part><b>${title}</b><small class=block>`), title);
  }
});

test('"api" with a key needs no Claude subscription: no sign-in here, no token in the isolated machine', () => {
  const env = fresh();
  const bin = path.join(tmp, `bin${n}`); fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'claude'), '#!/bin/sh\nexit 1\n', { mode: 0o755 }); // not signed in to any subscription
  env.PATH = `${bin}:${env.PATH}`;
  python(env, `
import subprocess
oq.DanusManager().save(mode="isolated")
oq.DanusManager().choose_engine("claude")
assert not oq.tool_signed_in("claude") and not oq.danus_claude_ready(), "on the subscription, Claude must sign in"
oq.save_claude_api_key(KEY)
oq.save_limits({"ai_billing": {"claude": "hold"}})
assert not oq.claude_api_only() and not oq.danus_claude_ready(), "on hold only: the subscription is still needed"
oq.save_limits({"ai_billing": {"claude": "api"}})
assert oq.claude_api_only() and oq.tool_signed_in("claude") and oq.danus_claude_ready()
class Vm:
    native = False
    name = "test machine"
files = {"/opt/danus/config/danus.env": "KEEP=1\\n"}
def sh(self, vm, script, timeout=600, input_text=None):
    if script.startswith("cat /opt/danus/config/danus.env"):
        return subprocess.CompletedProcess([], 0, files["/opt/danus/config/danus.env"], "")
    if script == oq.CLAUDE_VM_INSTALL:
        return subprocess.CompletedProcess([], 0, "/home/u\\n/home/u/claude\\n", "")
    if "cat > " in script:
        files[script.split("cat > ")[1].split(" ")[0]] = input_text
    return subprocess.CompletedProcess([], 0, "", "")
oq.DanusManager.sh = sh
assert oq.DanusManager().apply_engine(Vm(), "claude-fable-5-2") is True
d = oq.OQ_CLAUDE_DIR
conf = json.loads(files[d + "/danus-claude.json"])
assert "token_file" not in conf and conf["api_key_file"] == d + "/api_key", conf
assert d + "/token" not in files and KEY not in json.dumps(files), "the key is put there only by a running search"
`);
});

// Regression (4 December 2026): a key the client refused looked saved-then-lost. The page cleared the field and wrote why at its
// top, some 650 pixels above the field, out of sight. A refused key or token now says why under its field, and the reason names
// what to do (an empty field, a key copied in pieces).
test('a refused key says why beside its field, in words that say what to do', () => {
  python(fresh(), `
assert "in the field first" in refused(oq.save_claude_api_key, "  ")
assert "in one piece" in refused(oq.save_claude_api_key, KEY[:20] + "\\n" + KEY[20:])
assert not oq.claude_api_key_path().exists()
`);
  const src = fs.readFileSync(CLIENT, 'utf8');
  assert.match(src, /call\('\/api\/claude-api-key',\{key:v\}\)\.then\(\(\)=>\{AKE=msg;msg='';/, 'the error moves beside the field');
  assert.match(src, /placeholder="sk-ant-…"><\/label>\$\{AKE\?`<div class=err id=akerr role=alert>/, 'shown under the key field');
  assert.match(src, /call\('\/api\/danus\/claude-token',\{token:v\}\)\.then\(\(\)=>\{CTE=msg;msg='';/, 'the same for the subscription token');
});

// Asked on 4 December 2026: every combination, the API key first and then the subscription included. "api_then" uses the key, and
// the subscription while the key cannot be used: no key, credit used up, the cap, a rejected key. Used-up credit no longer holds
// the subscription for six hours (it held both with 1.26.10).
test('"api_then": the key first, and the subscription while the key cannot be used', () => {
  python(fresh(), `
oq.save_limits({"ai_billing": {"claude": "api_then"}})
assert oq.billing_of(oq.load_limits(), "claude") == "api_then"
assert oq.claude_call_api() is False and oq.claude_api_block() is None, "no key: the subscription"
on_hold()
assert oq.day_for(oq.Ledger().read(), "claude")["blocked_until"] > time.time(), "and its limits"
oq.save_claude_api_key(KEY)
assert oq.claude_call_api() is True
assert oq.day_for(oq.Ledger().read(), "claude")["blocked_until"] == 0, "with the key, the subscription's limit does not stop Claude"
oq.Ledger().path.unlink()
try:
    oq.api_failed("Your credit balance is too low to access the Anthropic API.")
except oq.LimitReached as e:
    oq.Ledger().block(str(e), e.until, "claude")
    assert e.until < time.time() + 120, "the call stops; the subscription is not held for hours"
assert oq.claude_call_api() is False, "the subscription takes over"
time.sleep(0)
oq.save_limits({"ai_billing": {"claude": "api_then"}, "claude_api_cap_usd": 1}); oq.ApiSpend().release(); oq.ApiSpend().add(2)
assert oq.claude_api_now() is False and oq.claude_api_block() is None, "at the cap: the subscription, no wait"
assert oq.billing_setting("claude=api_then")["claude"] == "api_then"
`);
});

// A member's key began with sk-ant-usr (7 December 2026): the client took it for a subscription token and refused it.
test('every kind of Claude API key is kept, and neither a subscription token nor an admin key', () => {
  python(fresh(), `
usr = "sk-ant-usr01-" + "u" * 40
oq.save_claude_api_key(usr)
assert oq.read_claude_api_key() == usr
assert "subscription token" in refused(oq.save_claude_api_key, "sk-ant-ort01-" + "t" * 40)
assert "admin key" in refused(oq.save_claude_api_key, "sk-ant-admin01-" + "a" * 40)
assert oq.read_claude_api_key() == usr, "a refused key leaves the saved one"
`);
});
