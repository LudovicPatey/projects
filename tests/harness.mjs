// Runs the application on a throwaway copy with its own SQLite database, so tests never touch development data.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.on('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

export async function startApp({ feedbackAdmins = [], config = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-test-'));
  for (const d of ['src', 'public', 'sql', 'bin']) fs.cpSync(d, path.join(dir, d), { recursive: true });
  fs.mkdirSync(path.join(dir, 'client'));
  fs.copyFileSync('client/oq.py', path.join(dir, 'client/oq.py'));
  fs.mkdirSync(path.join(dir, 'config'));
  fs.mkdirSync(path.join(dir, 'storage'));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  fs.writeFileSync(path.join(dir, 'config/config.php'), `<?php return json_decode(${JSON.stringify(JSON.stringify(config))}, true) + ['app_url' => '${base}', 'env' => 'dev', 'db' => ['dsn' => 'sqlite:' . __DIR__ . '/../storage/t.sqlite', 'user' => null, 'password' => null],
    'orcid' => ['client_id' => '', 'client_secret' => '', 'sandbox' => true], 'storage_path' => __DIR__ . '/../storage', 'max_upload_mb' => 8, 'project_creators' => [], 'feedback_admins' => ${JSON.stringify(feedbackAdmins)}];`);
  execFileSync('php', ['bin/install.php'], { cwd: dir });
  const server = spawn('php', ['-S', `127.0.0.1:${port}`, '-t', 'public', 'bin/dev-router.php'], { cwd: dir, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    try { await fetch(`${base}/api/me`); break; } catch { await new Promise((r) => setTimeout(r, 50)); }
  }
  const signIn = async (orcid) => {
    const r = await fetch(`${base}/auth/dev-login?orcid=${orcid}&name=U${orcid.slice(-4)}`, { redirect: 'manual' });
    const cookie = r.headers.get('set-cookie').split(';')[0];
    const me = await (await fetch(`${base}/api/me`, { headers: { Cookie: cookie } })).json();
    return { cookie, csrf: me.csrf, id: me.user.id };
  };
  const call = async (who, method, url, body) => {
    const headers = { Accept: 'application/json' };
    if (who.token) headers.Authorization = `Bearer ${who.token}`;
    else { headers.Cookie = who.cookie; if (method !== 'GET') headers['X-CSRF-Token'] = who.csrf; }
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const r = await fetch(base + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    let data = text;
    try { data = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status, data };
  };
  // With PHP_CLI_SERVER_WORKERS, the server's workers are processes of their own, which outlive it unless they are stopped too.
  const stop = () => {
    let workers = [];
    if (process.env.PHP_CLI_SERVER_WORKERS) { try { workers = execFileSync('pgrep', ['-P', String(server.pid)], { encoding: 'utf8' }).trim().split('\n').map(Number); } catch { /* none, or no pgrep */ } }
    server.kill();
    for (const pid of workers) { try { process.kill(pid); } catch { /* already gone */ } }
    fs.rmSync(dir, { recursive: true, force: true });
  };
  return { base, dir, signIn, call, stop, pid: server.pid };
}

// The first lines of a fake AI written in Python: like a real one, it reads the input file of its folder and repeats its
// "input_check" in its answer (run_ai in client/oq.py refuses an answer that does not). A Claude answer printed with json.dumps
// gets it in "structured_output"; a codex fake calls echo_check(answer) itself.
export const FAKE_AI_READS = `
import glob as _glob, json as _json
def _input_check():
    for _f in _glob.glob("*.json"):
        try:
            _v = _json.load(open(_f, encoding="utf-8"))
        except Exception:
            continue
        if isinstance(_v, dict) and _v.get("input_check"):
            return _v["input_check"]
_CHECK = _input_check()
def echo_check(answer):
    if _CHECK and isinstance(answer, dict):
        answer.setdefault("input_check", _CHECK)
    return answer
_dumps = _json.dumps
def _dumps_checked(obj, *args, **kwargs):
    if isinstance(obj, dict) and isinstance(obj.get("structured_output"), dict):
        echo_check(obj["structured_output"])
    return _dumps(obj, *args, **kwargs)
_json.dumps = _dumps_checked
`;

/**
 * Facts as Danus, an earlier prover, sent them through the removed batch format "danus" (until 15 December 2026), written with the
 * native format so that tests can make the data older clients left: `tool: "danus"`, the Danus id as `external_id`, a `danus:` label.
 */
export function legacyDanus(facts) {
  return facts.map((f) => ({
    ref: f.fact_id, external_id: f.fact_id, label: f.label || `danus:${f.fact_id.slice(0, 16)}`, tool: 'danus', method: 'deduced',
    kind: f.kind || 'lemma', labels: f.labels || ['conclusion'], title: f.title || `Danus fact ${f.fact_id}`,
    statement_text: f.statement, proof_text: f.proof || '', intuition_text: f.intuition || '', depends_on: f.predecessors || [],
    glossary: f.glossary_introduces ?? null, external_refs: f.external_refs ?? null,
  }));
}
