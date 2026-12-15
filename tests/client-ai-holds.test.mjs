// Each AI has its own hold, and the AI of a proof search is the member's choice (client/oq.py). Kept from the tests of Danus on
// Claude, removed with Danus on 15 December 2026.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const CLIENT = path.resolve('client/oq.py');
let tmp; let n = 0;
const fresh = () => { n += 1; const dir = path.join(tmp, `c${n}`); fs.mkdirSync(path.join(dir, 'home'), { recursive: true }); return { ...process.env, HOME: path.join(dir, 'home'), OQ_CONFIG_DIR: path.join(dir, 'config') }; };
const python = (env, body) => execFileSync('python3', ['-c', `
import importlib.util, json, os, pathlib, shutil, sys, time
spec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)
oq.data_dir().mkdir(parents=True, exist_ok=True)
${body}
`, CLIENT], { env, encoding: 'utf8' });

before(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-holds-')); });
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('the AI of a proof search: ChatGPT by default, Claude when it is the only one, else the member\'s choice', () => {
  python(fresh(), `
oq.shutil.which = lambda name, *a, **k: "/bin/echo"
assert oq.danus_engine() == "chatgpt", "with both installed, ChatGPT stays the default"
oq.shutil.which = lambda name, *a, **k: "/bin/echo" if name == "claude" else None
assert oq.danus_engine() == "claude", "without ChatGPT, Claude is proposed"
oq.save_prover_engine("chatgpt"); assert oq.danus_engine() == "chatgpt"
try:
    oq.save_prover_engine("other"); raise SystemExit("accepted")
except oq.Stop:
    pass
# The choice saved by an earlier version, with the other keys of its proof engine: read, and those keys left as they are.
oq.prover_state_path().write_text(json.dumps({"ready": True, "mode": "native", "native_accepted_at": 1, "engine": "claude"}))
assert oq.danus_engine() == "claude"
oq.save_prover_engine("chatgpt")
assert json.loads(oq.prover_state_path().read_text()) == {"ready": True, "mode": "native", "native_accepted_at": 1, "engine": "chatgpt"}
`);
});

// Regression (live, 2 December 2026): a proof search on Claude reached Claude's limit and recorded the hold without saying which
// AI it held, so the client held ChatGPT too: no ChatGPT work, no ChatGPT check of Claude's work, no proof search with ChatGPT. A
// hold also lost its AI when the day changed, and the client kept one hold only: a second AI's limit replaced the first one's.
test('each AI has its own hold: every combination of main AI and held AIs', () => {
  python(fresh(), `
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
# A Claude hold stays Claude's alone, also the next day.
holds("claude")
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
