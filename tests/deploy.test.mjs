import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { changedFiles, curlConfig, deployFiles, fetchInstallers, installerFiles, sftpBatch, updatedManifest, uploadRank, uploadSftp } from '../scripts/lib/deploy.mjs';

const files = deployFiles('.');
const remotes = files.map((f) => f.remote);

test('uploads what the site needs', () => {
  for (const r of ['.htaccess', '.ovhconfig', 'public/index.php', 'public/app.html', 'public/.htaccess', 'public/.user.ini', 'public/assets/js/main.js',
    'public/assets/css/app.css', 'public/assets/img/landing/files.webp', 'src/Db.php', 'src/Controllers/FactController.php', 'src/.htaccess',
    'sql/schema.mysql.sql', 'sql/.htaccess', 'bin/backup.php', 'bin/restore.php', 'bin/install.php', 'bin/.htaccess', 'config/.htaccess', 'config/config.example.php']) {
    assert.ok(remotes.includes(r), r);
  }
});

test('never uploads secrets, data or development files', () => {
  for (const r of remotes) {
    assert.ok(!/(^|\/)config\.php$/.test(r), r);
    assert.ok(!/^(storage|cache|docs|examples|tests|scripts|\.git|\.claude)\//.test(r), r);
    assert.ok(!/\.(sqlite|zip|md|mjs|json|DS_Store)$/.test(r), r);
    assert.notEqual(r, 'bin/dev-router.php');
  }
});

test('protection rules go first and the entry point last', () => {
  assert.equal(remotes[0], '.htaccess');
  assert.equal(remotes.at(-1), 'public/index.php');
  const lastRule = Math.max(...remotes.flatMap((r, i) => (r.endsWith('.htaccess') ? [i] : [])));
  const firstCode = remotes.findIndex((r) => r.endsWith('.php') || r.endsWith('.sql'));
  assert.ok(lastRule < firstCode);
  assert.ok(uploadRank('src/Db.php') < uploadRank('public/index.php'));
});

test('only changed files are sent, and the manifest records them', () => {
  const a = { remote: 'a', hash: '1' }, b = { remote: 'b', hash: '2' };
  assert.deepEqual(changedFiles([a, b], { a: '1', b: 'old' }), [b]);
  assert.deepEqual(updatedManifest({ a: '1', b: 'old' }, [b]), { a: '1', b: '2' });
  assert.deepEqual(updatedManifest({}, [{ remote: 'config/config.php', private: true }]), {}, 'the config is not tracked');
});

test('the sftp batch creates parents and never deletes', () => {
  const batch = sftpBatch([{ local: 'x.js', remote: 'public/assets/js/x.js' }, { local: 'c.php', remote: 'config/config.php', private: true }], { dir: 'projects' });
  const lines = batch.trim().split('\n');
  const at = (s) => lines.indexOf(`-mkdir "${s}"`);
  assert.ok(at('projects') >= 0 && at('projects') < at('projects/public') && at('projects/public') < at('projects/public/assets') && at('projects/public/assets') < at('projects/public/assets/js'));
  assert.ok(lines.some((l) => l.startsWith('put ') && l.endsWith('"projects/.next/public/assets/js/x.js"')));
  assert.ok(lines.includes('chmod 600 "projects/.next/config/config.php"'), 'private before it is in place');
  assert.ok(!/^(rm|rmdir)\b/m.test(batch));
});

// Files sent straight into place left the live site half updated for 20 seconds: a new index.php called a method its class did not have
// yet, and the searches under way got 500 for every request, a round's end included (30 December 2026).
test('every file is sent aside first, then all are moved into place, in order; protection rules go straight and first', () => {
  const f = (remote) => ({ local: remote, remote });
  const lines = sftpBatch([f('.htaccess'), f('src/A.php'), f('src/B.php'), f('public/index.php')], { dir: 'projects' }).trim().split('\n').filter((l) => !l.startsWith('-mkdir'));
  assert.ok(lines[0].endsWith('.htaccess" "projects/.htaccess"'));
  assert.deepEqual(lines.slice(4), ['src/A.php', 'src/B.php', 'public/index.php'].map((r) => `rename "projects/.next/${r}" "projects/${r}"`));
  assert.ok(lines.slice(1, 4).every((l) => /^put .* "projects\/\.next\//.test(l)), 'nothing goes live before every file has arrived');
});

// The host cut the session during an installer: the whole deployment had to be sent again, straight over the live file, and a second cut
// left the site offering 29 MB of a 133 MB installer (22 December 2026).
test('an upload the host cuts goes on where it stopped, and an installer replaces the live one only when complete', async () => {
  const small = (r) => ({ local: r, remote: r, size: 10, hash: r }); const big = { local: 'a.dmg', remote: 'public/downloads/a.dmg', size: 133e6, hash: 'h' };
  const play = async (results, attempts) => {
    const sent = []; const online = []; let error = null;
    try { await uploadSftp([small('src/a.php'), small('src/b.php'), big, small('a.sha256')], { attempts, wait: 0, done: (g) => online.push(...g.map((f) => f.remote)),
      run: (b) => { sent.push(b.split('\n').filter((l) => l && !l.startsWith('-mkdir')).map((l) => l.split(' ')[0]).join()); return results.shift() ?? { status: 0 }; } }); } catch (e) { error = e.message; }
    return { sent, online, error };
  };
  const cut = { status: null, stderr: 'Connection reset by peer' };
  const ok = { status: 0 };
  let r = await play([ok, cut, cut], 8);
  assert.deepEqual(r.sent, ['put,put,rename,rename', 'put,rename', 'reput,rename', 'reput,rename', 'put,rename']);
  assert.deepEqual(r.online, ['src/a.php', 'src/b.php', 'public/downloads/a.dmg', 'a.sha256']); assert.equal(r.error, null);
  r = await play([ok, cut, cut, cut], 3);
  assert.deepEqual(r.sent, ['put,put,rename,rename', 'put,rename', 'reput,rename', 'put,rename'], 'the last attempt starts the file over');
  assert.deepEqual(r.online, ['src/a.php', 'src/b.php'], 'what is online is recorded, not the rest'); assert.match(r.error, /a\.dmg after 3 attempts/);
  r = await play([{ status: 255, stderr: 'user@host: Permission denied (publickey,password).' }], 8);
  assert.equal(r.sent.length, 1, 'a wrong password is sent once'); assert.match(r.error, /access refused/);
  let batch = ''; await uploadSftp([big], { dir: 'projects', run: (b) => { batch = b; return ok; } });
  assert.match(batch, /put ".*a\.dmg" "projects\/public\/downloads\/a\.dmg\.part"\nrename "projects\/public\/downloads\/a\.dmg\.part" "projects\/public\/downloads\/a\.dmg"\n$/);
});

test('installers are sent only on request, with their checksum and version, and never when stale', () => {
  assert.ok(!remotes.some((r) => /\.(dmg|exe|AppImage|sha256|version)$/.test(r)), 'a normal deployment has no installer');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-installers-'));
  try {
    for (const d of ['client/desktop/dist', 'client/releases']) fs.mkdirSync(path.join(root, d), { recursive: true });
    const put = (f, text) => fs.writeFileSync(path.join(root, f), text);
    put('client/oq.py', 'VERSION = "2.0.0"\n'); put('client/desktop/package.json', '{"version":"2.0.0"}');
    assert.throws(() => installerFiles(root), /no installer/);
    const dmg = path.join(root, 'client/desktop/dist/open-questions-ai-mac-arm64.dmg');
    put('client/desktop/dist/open-questions-ai-mac-arm64.dmg', 'image');
    const future = new Date(Date.now() + 5000); fs.utimesSync(dmg, future, future);
    const list = installerFiles(root);
    assert.deepEqual(list.map((f) => path.posix.basename(f.remote)), ['open-questions-ai-mac-arm64.dmg', 'open-questions-ai-mac-arm64.dmg.sha256', 'open-questions-ai-mac-arm64.dmg.version']);
    // The installer is a static file of the site; its checksum and version stay with the application.
    assert.deepEqual(list.map((f) => f.remote.split('/').slice(0, -1).join('/')), ['public/downloads', 'client/releases', 'client/releases']);
    assert.equal(fs.readFileSync(list[2].local, 'utf8'), '2.0.0\n');
    assert.equal(fs.readFileSync(list[1].local, 'utf8').split(' ')[0], list[0].hash);
    const past = new Date(Date.now() - 60000); fs.utimesSync(dmg, past, past);
    assert.throws(() => installerFiles(root), /older than the client/);
    fs.utimesSync(dmg, future, future);
    put('client/oq.py', 'VERSION = "2.0.1"\n');
    assert.throws(() => installerFiles(root), /versions differ/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('ftp requires TLS by default', () => {
  const c = curlConfig([{ local: 'x', remote: 'a b.js' }], { host: 'h', user: 'u', password: 'p"w', dir: 'projects' });
  assert.match(c, /ssl-reqd/);
  assert.match(c, /ftp:\/\/h\/projects\/a%20b\.js/);
  assert.match(c, /user = "u:p\\"w"/);
});

test('the installers GitHub built for this version are downloaded; an up-to-date local build is kept', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-fetch-'));
  try {
    for (const d of ['client/desktop/dist']) fs.mkdirSync(path.join(root, d), { recursive: true });
    fs.writeFileSync(path.join(root, 'client/oq.py'), 'VERSION = "2.0.0"\nGITHUB_REPO = "me/repo"\n');
    fs.writeFileSync(path.join(root, 'client/desktop/package.json'), '{"version":"2.0.0"}');
    const local = path.join(root, 'client/desktop/dist/open-questions-ai-mac-arm64.dmg');
    fs.writeFileSync(local, 'built here'); const future = new Date(Date.now() + 5000); fs.utimesSync(local, future, future);
    const exe = Buffer.from('windows'); const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
    const assets = [
      { name: 'open-questions-ai-windows.exe', url: 'https://api/assets/1', size: exe.length, digest: `sha256:${sha(exe)}` },
      { name: 'open-questions-ai-mac-arm64.dmg', url: 'https://api/assets/2', size: 3, digest: null },
    ];
    const calls = [];
    const fake = (draft, body = exe) => async (url, opts) => {
      calls.push([url, opts.headers.Authorization || null]);
      if (url.includes('/releases?')) return { ok: true, json: async () => [{ tag_name: 'v2.0.0', draft, assets }] };
      if (url.includes('/releases/tags/')) return draft ? { ok: false, status: 404 } : { ok: true, json: async () => ({ tag_name: 'v2.0.0', draft: false, assets }) };
      if (url === 'https://api/assets/1') return { ok: true, arrayBuffer: async () => body };
      throw new Error(`unexpected ${url}`);
    };
    let r = await fetchInstallers(root, { token: '', fetch: fake(false) });
    assert.deepEqual([r.release, r.draft, r.fetched, r.kept], ['v2.0.0', false, ['open-questions-ai-windows.exe'], ['open-questions-ai-mac-arm64.dmg']]);
    assert.deepEqual(r.missing, ['open-questions-ai-mac-x64.dmg', 'open-questions-ai-linux.AppImage']);
    assert.equal(fs.readFileSync(path.join(root, 'client/desktop/dist/open-questions-ai-windows.exe'), 'utf8'), 'windows');
    assert.equal(fs.readFileSync(local, 'utf8'), 'built here', 'an up-to-date local build is kept');
    assert.ok(calls.every(([, a]) => a === null), 'no token, none sent');
    fs.rmSync(path.join(root, 'client/desktop/dist/open-questions-ai-windows.exe'));
    r = await fetchInstallers(root, { token: '', fetch: fake(true) });
    assert.equal(r.release, null, 'a draft is invisible without a token');
    calls.length = 0;
    r = await fetchInstallers(root, { token: 't0k', fetch: fake(true) });
    assert.equal(r.draft, true); assert.deepEqual(r.fetched, ['open-questions-ai-windows.exe']); assert.ok(calls.every(([, a]) => a === 'Bearer t0k'));
    fs.rmSync(path.join(root, 'client/desktop/dist/open-questions-ai-windows.exe'));
    await assert.rejects(fetchInstallers(root, { token: '', fetch: fake(false, Buffer.from('wind0ws')) }), /checksum/);
    assert.ok(!fs.existsSync(path.join(root, 'client/desktop/dist/open-questions-ai-windows.exe')), 'nothing written when the file does not match');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
