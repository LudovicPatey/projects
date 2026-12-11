import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const workflow = fs.readFileSync(new URL('../.github/workflows/installers.yml', import.meta.url), 'utf8');
const step = workflow.match(/- name: Build the disk image\n([\s\S]*?)(?=\n      - )/)[1];
const script = step.match(/        run: \|\n((?:          .*\n?)+)/)[1]
  .replace(/^          /gm, '')
  .replaceAll('${{ matrix.arch }}', 'x64');

function build(mode) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-mac-build-'));
  try {
    fs.writeFileSync(path.join(dir, 'npm'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    fs.writeFileSync(path.join(dir, 'sleep'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    fs.writeFileSync(path.join(dir, 'npx'), `#!/bin/sh
echo "$*" >> "$CALLS"
case "$MODE" in
  busy-once) [ "$(wc -l < "$CALLS")" -gt 1 ] && exit 0 ;;
  success) exit 0 ;;
  other) echo "unrelated build failure" >&2; exit 1 ;;
esac
echo "dmgbuild.core.DMGError: Unable to detach device cleanly: hdiutil: couldn't eject disk2 - Resource busy" >&2
exit 1
`, { mode: 0o755 });
    const calls = path.join(dir, 'calls');
    const result = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', script], {
      cwd: dir, encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, CALLS: calls, MODE: mode },
    });
    return { status: result.status, output: result.stdout + result.stderr, calls: fs.readFileSync(calls, 'utf8').trim().split('\n') };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// dmgbuild can fail to eject its temporary image when macOS reports the device is busy.
test('the macOS installer retries a busy eject, but not unrelated failures', () => {
  for (const [mode, status, attempts] of [['success', 0, 1], ['busy-once', 0, 2], ['busy', 1, 3], ['other', 1, 1]]) {
    const result = build(mode);
    assert.equal(result.status, status, `${mode}: ${result.output}`);
    assert.equal(result.calls.length, attempts, mode);
    assert.ok(result.calls.every(call => call === 'electron-builder --mac dmg --x64 --publish never'));
  }
});
