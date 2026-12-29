import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { pageChunks, tooLarge } from './check-web-budgets.mjs';

function build(t, clientModules) {
  const next = mkdtempSync(join(tmpdir(), 'web-budget-'));
  t.after(() => rmSync(next, { recursive: true, force: true }));
  const files = {
    'build-manifest.json': JSON.stringify({ rootMainFiles: ['root.js', 'shared.js'] }),
    'server/app/robot/[...parts]/page_client-reference-manifest.js':
      `globalThis.__RSC_MANIFEST = ${JSON.stringify({ '/robot/[...parts]/page': { clientModules } })};`,
    'root.js': 'x'.repeat(5),
    'shared.js': 'x'.repeat(5),
    'static/chunks/app/robot/[...parts]/page-abc.js': 'x'.repeat(5),
  };
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(next, name)), { recursive: true });
    writeFileSync(join(next, name), content);
  }
  return next;
}
const page = '/robot/[...parts]/page';
const own = { chunks: ['17', 'shared.js', 'static/chunks/app/robot/%5B...parts%5D/page-abc.js'] };

test('counts every file of the page once and leaves out the layouts', (t) => {
  const next = build(t, { first: own, second: own, layout: { chunks: ['1', 'layout-only.js'] } });
  assert.deepEqual(pageChunks(next, page), ['root.js', 'shared.js', 'static/chunks/app/robot/[...parts]/page-abc.js']);
  assert.deepEqual(tooLarge(next, { [page]: 15 }), []);
  assert.deepEqual(tooLarge(next, { [page]: 14 }), [page]);
});

test('fails when the files of a page are unknown', (t) => {
  assert.throws(() => pageChunks(build(t, {}), page), /does not say which files/);
});
