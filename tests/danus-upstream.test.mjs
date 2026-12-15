// Following the original Danus, whose instructions the native prover adapts: the copies of what we adapt, the pin, and the audit
// of upstream changes. The client's own Danus integration was removed on 15 December 2026: nothing of it is checked any more.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const manifest = JSON.parse(fs.readFileSync('third_party/danus/manifest.json', 'utf8'));

test('we keep a copy of every Danus file the native prover adapts, with its license, and where each is used', () => {
  assert.match(manifest.commit, /^[0-9a-f]{40}$/);
  assert.equal(manifest.integration, undefined, 'the client no longer installs Danus');
  assert.match(fs.readFileSync('third_party/danus/upstream/LICENSE', 'utf8'), /Apache License\s+Version 2\.0/);
  const client = fs.readFileSync('client/oq.py', 'utf8');
  assert.doesNotMatch(client, /^DANUS_COMMIT = /m, 'no pin of an installed Danus');
  for (const [file, where] of Object.entries(manifest.adapted)) {
    assert.ok(fs.existsSync(path.join('third_party/danus/upstream', file)), file);
    for (const name of where.match(/\bPROVER_[A-Z]+/g) || []) assert.ok(client.includes(name), `${name} still exists in the client`);
  }
  assert.equal(JSON.parse(fs.readFileSync('package.json', 'utf8')).scripts['danus:upstream'], 'node scripts/danus-upstream.mjs');
});

test('the audit reports what changed upstream in the files the native prover adapts', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-upstream-'));
  const git = (...a) => execFileSync('git', ['-C', up, '-c', 'user.name=t', '-c', 'user.email=t@example.test', ...a], { encoding: 'utf8' });
  const up = path.join(tmp, 'up');
  try {
    // An upstream made of our copies, then one new commit on the branch we follow: a change to the worker's contract.
    fs.cpSync('third_party/danus/upstream', up, { recursive: true });
    execFileSync('git', ['init', '--quiet', up]); git('checkout', '--quiet', '-b', manifest.branch);
    git('add', '-A'); git('commit', '--quiet', '-m', 'Copies');
    const pin = git('rev-parse', 'HEAD').trim();
    fs.appendFileSync(path.join(up, 'agents/contracts/worker.md'), '\n- A new rule for workers.\n');
    git('commit', '--quiet', '-am', 'Workers: a new rule');
    const report = path.join(tmp, 'report.md');
    const r = spawnSync('node', ['scripts/danus-upstream.mjs', '--report', report], { encoding: 'utf8',
      env: { ...process.env, DANUS_UPSTREAM_URL: up, DANUS_UPSTREAM_DIR: path.join(tmp, 'cache'), DANUS_UPSTREAM_PIN: pin } });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /1 commit\(s\) since/); assert.match(r.stdout, /Adapted files changed: agents\/contracts\/worker\.md\./);
    assert.doesNotMatch(r.stdout, /Integration|macOS patch|Merge/);
    const text = fs.readFileSync(report, 'utf8');
    assert.match(text, /Workers: a new rule/); assert.match(text, /### agents\/contracts\/worker\.md[\s\S]*Used by client\/oq\.py PROVER_WORKER[\s\S]*\+- A new rule for workers\./);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
