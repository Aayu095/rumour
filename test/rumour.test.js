import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyBackup, resolveBackupPath, sha256Of } from '../src/engine.js';
import { runCrew } from '../src/crew.js';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, '..');
let backupsDir;
let manifest;

before(() => {
  backupsDir = mkdtempSync(join(tmpdir(), 'rumour-test-backups-'));
  execFileSync(process.execPath, [join(ROOT, 'sample-app', 'seed.js')], {
    env: { ...process.env, BACKUPS_DIR: backupsDir },
    stdio: 'pipe',
  });
  manifest = JSON.parse(readFileSync(join(backupsDir, 'manifest.json'), 'utf8'));
});

const entry = (date) => manifest.backups.find((b) => b.date === date);

test('good backup passes: app boots and counts reconcile', async () => {
  const verdict = await verifyBackup({ backupsDir, entry: entry('2026-12-17') });
  assert.equal(verdict.verdict, 'PASS');
  assert.deepEqual(verdict.counts, entry('2026-12-17').claimed);
});

test('truncated backup fails integrity check', async () => {
  const verdict = await verifyBackup({ backupsDir, entry: entry('2026-12-13') });
  assert.equal(verdict.verdict, 'FAIL');
  assert.equal(verdict.code, 'CORRUPT');
});

test('stale-schema backup fails because the app refuses to boot', async () => {
  const verdict = await verifyBackup({ backupsDir, entry: entry('2026-12-14') });
  assert.equal(verdict.verdict, 'FAIL');
  assert.equal(verdict.code, 'BOOT_FAILED');
});

test('missing-table backup fails the smoke query', async () => {
  const verdict = await verifyBackup({ backupsDir, entry: entry('2026-12-15') });
  assert.equal(verdict.verdict, 'FAIL');
  assert.equal(verdict.code, 'SMOKE_FAILED');
});

test('empty backup is refused', async () => {
  const verdict = await verifyBackup({ backupsDir, entry: entry('2026-12-16') });
  assert.equal(verdict.verdict, 'FAIL');
  assert.equal(verdict.code, 'EMPTY');
});

test('path traversal outside the backups directory is refused', async () => {
  assert.equal(resolveBackupPath(backupsDir, '../secret.db'), null);
  const verdict = await verifyBackup({
    backupsDir,
    entry: { file: '../secret.db', claimed: null },
  });
  assert.equal(verdict.code, 'OUTSIDE');
});

test('source backup is never modified', async () => {
  const path = join(backupsDir, entry('2026-12-11').file);
  const beforeHash = sha256Of(path);
  await verifyBackup({ backupsDir, entry: entry('2026-12-11') });
  assert.equal(sha256Of(path), beforeHash);
});

test('full crew run: 3 proved good, 4 refused, report written', async () => {
  const runsDir = mkdtempSync(join(tmpdir(), 'rumour-test-runs-'));
  const report = await runCrew({ backupsDir, runsDir, log: () => {} });
  assert.equal(report.summary.checked, 7);
  assert.equal(report.summary.passed, 3);
  assert.equal(report.summary.failed, 4);
  assert.ok(existsSync(join(runsDir, 'morning-report.md')));
  assert.ok(existsSync(join(runsDir, 'morning-report.json')));
  assert.ok(existsSync(join(runsDir, 'night-shift.log')));
  for (const result of report.results) {
    assert.ok(result.omegaReceipt, 'every verdict carries an Omega receipt');
  }
});

test('pull-the-plug: killed mid-run, restart resumes without redoing finished backups', async () => {
  const runsDir = mkdtempSync(join(tmpdir(), 'rumour-test-plug-'));
  const child = spawn(process.execPath, [
    join(ROOT, 'src', 'cli.js'),
    '--backups', backupsDir,
    '--runs', runsDir,
    '--delay-ms', '700',
  ], { stdio: 'pipe' });

  // Wait until at least two backups are checkpointed, then pull the plug.
  const statePath = join(runsDir, 'state.json');
  await new Promise((resolveWait, rejectWait) => {
    const deadline = Date.now() + 30_000;
    const tick = () => {
      try {
        const state = JSON.parse(readFileSync(statePath, 'utf8'));
        if (Object.keys(state.results).length >= 2) return resolveWait();
      } catch { /* state not written yet */ }
      if (Date.now() > deadline) return rejectWait(new Error('checkpoint never reached 2 backups'));
      setTimeout(tick, 100);
    };
    tick();
  });
  const provedBeforeKill = Object.keys(JSON.parse(readFileSync(statePath, 'utf8')).results);
  child.kill('SIGKILL');
  await new Promise((r) => child.on('exit', r));

  const report = await runCrew({ backupsDir, runsDir, log: () => {} });
  assert.equal(report.summary.checked, 7);
  assert.equal(report.summary.passed, 3);
  assert.equal(report.resumedFromCheckpoint, true);
  const log = readFileSync(join(runsDir, 'night-shift.log'), 'utf8');
  for (const file of provedBeforeKill) {
    assert.ok(log.includes(`skip ${file}`), `${file} was not rechecked after resume`);
  }
});
