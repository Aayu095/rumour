import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stagesFor, manifestEntries, publicEntry } from '../api/_lib.js';

test('console stages derive from the real verdict code', () => {
  const pass = stagesFor({ code: 'OK', verdict: 'PASS' });
  assert.ok(pass.every((s) => s.state === 'done'));
  const corrupt = stagesFor({ code: 'CORRUPT', verdict: 'FAIL' });
  assert.equal(corrupt.find((s) => s.stage === 'integrity').state, 'refused');
  assert.equal(corrupt.find((s) => s.stage === 'boot').state, 'skipped');
  const stale = stagesFor({ code: 'BOOT_FAILED', verdict: 'FAIL' });
  assert.equal(stale.find((s) => s.stage === 'boot').state, 'refused');
});

test('console lists only backups present in the deployment', () => {
  const entries = manifestEntries();
  assert.ok(entries.length >= 7);
  for (const e of entries) {
    const pub = publicEntry(e);
    assert.equal(pub.file, e.file);
    assert.ok(pub.claimed && typeof pub.claimed.orders === 'number');
    assert.equal(pub.sha256, undefined);
  }
});
