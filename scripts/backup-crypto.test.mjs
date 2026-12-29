import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./backup-crypto.mjs', import.meta.url));

test('a backup opens only undamaged and with the right key', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'backup-crypto-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = (name) => join(folder, name);
  const run = (operation, from, to, key) =>
    spawnSync(process.execPath, [script, operation, file(from), file(to), file(key)], { encoding: 'utf8' });

  writeFileSync(file('plain'), 'backup payload');
  writeFileSync(file('key'), 'correct-backup-key-with-at-least-32-characters');
  writeFileSync(file('wrong-key'), 'wrong-backup-key-with-at-least-32-characters--');
  assert.equal(run('encrypt', 'plain', 'encrypted', 'key').status, 0);
  assert.equal(readFileSync(file('encrypted')).includes('backup payload'), false);
  assert.equal(run('decrypt', 'encrypted', 'restored', 'key').status, 0);
  assert.equal(readFileSync(file('restored'), 'utf8'), 'backup payload');

  const damaged = readFileSync(file('encrypted'));
  damaged[50] ^= 1;
  writeFileSync(file('damaged'), damaged);
  for (const [from, key] of [['encrypted', 'wrong-key'], ['damaged', 'key']]) {
    const result = run('decrypt', from, 'refused', key);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /the key is wrong or the archive is damaged/);
    assert.equal(existsSync(file('refused')), false);
  }
});
