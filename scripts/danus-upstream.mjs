// Follows the original Danus, so that its improvements can be audited and carried over to the native prover, which adapts its
// instructions. (The client's own Danus integration was removed on 15 December 2026.)
//
//   npm run danus:upstream                 what changed upstream since the commit we follow
//   npm run danus:upstream -- --branch main   the same for another branch (main runs its lead agent on Claude Code)
//   npm run danus:upstream -- --vendor     writes the copies of the files we adapt, at the commit we follow
//   npm run danus:upstream -- --accept     after the audit: follow the upstream head (manifest and copies)
//
// The full report goes to cache/danus-upstream-report.md. Environment (for tests): DANUS_UPSTREAM_URL, DANUS_UPSTREAM_DIR, and
// DANUS_UPSTREAM_PIN, a commit to compare with instead of the manifest's.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const here = path.join(root, 'third_party/danus');
const manifestPath = path.join(here, 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const branch = option('--branch', manifest.branch);
const url = process.env.DANUS_UPSTREAM_URL || manifest.repository;
const repo = process.env.DANUS_UPSTREAM_DIR || path.join(root, 'cache/danus-upstream');
const reportPath = option('--report', path.join(root, 'cache/danus-upstream-report.md'));

const git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
const tryGit = (...a) => { try { return git(...a); } catch { return null; } };

// A local clone, kept in cache/ (never committed), fetched again each time.
if (!fs.existsSync(path.join(repo, '.git'))) {
  fs.mkdirSync(path.dirname(repo), { recursive: true });
  execFileSync('git', ['clone', '--quiet', '--no-checkout', url, repo]);
} else {
  git('remote', 'set-url', 'origin', url);
}
git('fetch', '--quiet', '--prune', 'origin');
const head = git('rev-parse', `origin/${branch}`).trim();
const pin = process.env.DANUS_UPSTREAM_PIN || manifest.commit;
const show = (commit, file) => tryGit('show', `${commit}:${file}`);

/** The copies of what the native prover adapts, with the license, at one commit. */
function vendor(commit) {
  const dir = path.join(here, 'upstream');
  fs.rmSync(dir, { recursive: true, force: true });
  for (const file of [...Object.keys(manifest.adapted), 'LICENSE', 'NOTICE']) {
    const text = show(commit, file);
    if (text === null) { if (file !== 'NOTICE') console.log(`missing at ${commit.slice(0, 7)}: ${file}`); continue; }
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  }
}

if (flag('--vendor')) {
  vendor(pin);
  console.log(`Copied ${Object.keys(manifest.adapted).length} files and the license of Danus at ${pin.slice(0, 7)} into third_party/danus/upstream.`);
  process.exit(0);
}

if (flag('--accept')) {
  if (head === pin) { console.log('Already following the upstream head.'); process.exit(0); }
  vendor(head);
  fs.writeFileSync(manifestPath, `${JSON.stringify({ ...manifest, branch, commit: head }, null, 2)}\n`);
  console.log(`Now following ${branch} at ${head.slice(0, 7)}: manifest and copies updated.`);
  process.exit(0);
}

// ----- the audit -----
const out = [`# Danus upstream audit`, '', `Following ${manifest.repository}, branch \`${manifest.branch}\` at \`${pin.slice(0, 7)}\`. Compared with \`${branch}\` at \`${head.slice(0, 7)}\`.`, ''];
const say = (...lines) => { out.push(...lines); };
const commits = head === pin ? [] : (tryGit('log', '--oneline', '--no-decorate', `${pin}..${head}`) ?? '').trim().split('\n').filter(Boolean);
const diverged = head !== pin && tryGit('merge-base', '--is-ancestor', pin, head) === null;

say(`## Commits since the pin (${commits.length})`, '');
if (diverged) say('The branch does not contain the pinned commit: it was rewritten, or this is another line of work. Compare the files below.');
for (const c of commits.slice(0, 200)) say(`- ${c}`);
say('');

const changed = [];
say('## Files the native prover adapts', '');
for (const [file, where] of Object.entries(manifest.adapted)) {
  const before = show(pin, file); const after = show(head, file);
  if (after === null) { changed.push(file); say(`- **${file}**: removed or moved upstream. Used by ${where}.`); continue; }
  if (before === after) continue;
  changed.push(file);
  const diff = tryGit('diff', pin, head, '--', file) ?? '';
  say(`### ${file}`, '', `Used by ${where}.`, '', '```diff', diff.trim(), '```', '');
}
if (!changed.length) say('No change.', '');

say('## What to do', '', commits.length || changed.length
  ? '1. Read the changes above. 2. Carry the improvements of the adapted files into client/oq.py (PROVER_*), as text adapted to the platform. 3. Run `npm run danus:upstream -- --accept`, raise the client version if PROVER_* changed, and run `npm test`.'
  : 'Nothing to do: upstream has not changed since the pin.');
fs.mkdirSync(path.dirname(reportPath), { recursive: true });
fs.writeFileSync(reportPath, `${out.join('\n')}\n`);

console.log(`Danus ${branch}: ${head === pin ? 'at the pinned commit' : `${commits.length} commit(s) since ${pin.slice(0, 7)}${diverged ? ' (diverged)' : ''}`}.`);
console.log(`Adapted files changed: ${changed.length ? changed.join(', ') : 'none'}.`);
console.log(`Report: ${path.relative(root, reportPath)}`);
