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

import { runLongRun } from '../src/longrun.js';
import { copyFileSync, readdirSync, writeFileSync } from 'node:fs';

function freshBackups() {
  const dir = mkdtempSync(join(tmpdir(), 'rumour-long-backups-'));
  for (const f of readdirSync(backupsDir)) copyFileSync(join(backupsDir, f), join(dir, f));
  return dir;
}

test('long run: scheduled passes, new backup arrives each pass, all re-verified', async () => {
  const dir = freshBackups();
  const runsDir = mkdtempSync(join(tmpdir(), 'rumour-long-runs-'));
  const report = await runLongRun({ backupsDir: dir, runsDir, passes: 3, intervalMs: 50, log: () => {} });
  assert.equal(report.passesCompleted, 3);
  // 8 + 9 + 10 backups checked across passes (one arrival per pass)
  assert.equal(report.totalVerifications, 27);
  assert.equal(report.latestPass.checked, 10);
  assert.equal(report.latestPass.passed, 6);
  assert.equal(report.latestPass.failed, 4);
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.backups.length, 10);
  const log = readFileSync(join(runsDir, 'long-run.log'), 'utf8');
  assert.ok(log.includes('new backup arrived'));
  assert.ok(log.includes('sleeping'));
  assert.ok(existsSync(join(runsDir, 'long-run-report.md')));
  // The long run is Omega agent work, not a plain timer loop: every
  // verdict in every pass carries an Omega governed-command receipt.
  for (const pass of report.passes) {
    for (const verdict of Object.values(pass.results)) {
      assert.ok(verdict.omegaReceipt, `pass ${pass.pass} ${verdict.file} carries an Omega receipt`);
    }
  }
  assert.ok(log.includes('omega receipt'));
  // The finished long run carries Reporter narration over the last
  // pass (template here: no Gemini configured in the test).
  assert.equal(report.narration.source, 'template');
  assert.ok(report.narration.text.includes('10 backups: 6 proved good'));
  assert.ok(readFileSync(join(runsDir, 'long-run-report.md'), 'utf8').includes('Morning narration'));
});

test('long run: verification budget cap stops the run honestly', async () => {
  const dir = freshBackups();
  const runsDir = mkdtempSync(join(tmpdir(), 'rumour-long-cap-'));
  const report = await runLongRun({ backupsDir: dir, runsDir, passes: 7, intervalMs: 10, maxVerifications: 5, log: () => {} });
  assert.equal(report.totalVerifications, 5);
  assert.ok(report.stoppedReason.includes('budget'));
});

test('long run: graceful stop, then resume finishes without redoing', async () => {
  const dir = freshBackups();
  const runsDir = mkdtempSync(join(tmpdir(), 'rumour-long-resume-'));
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 1200);
  const stopped = await runLongRun({ backupsDir: dir, runsDir, passes: 2, intervalMs: 60_000, signal: controller.signal, log: () => {} });
  assert.ok(stopped.stoppedReason.includes('graceful'));
  const before = stopped.totalVerifications;
  const resumed = await runLongRun({ backupsDir: dir, runsDir, passes: 2, intervalMs: 10, log: () => {} });
  assert.equal(resumed.passesCompleted, 2);
  // The earlier invocation's stop does not stain the completed run.
  assert.equal(resumed.stoppedReason, null);
  assert.ok(resumed.finishedAt);
  assert.ok(resumed.totalVerifications > before);
  const log = readFileSync(join(runsDir, 'long-run.log'), 'utf8');
  assert.ok(log.includes('resumed'));
});

test('long run: a stray backup file left by an earlier attempt does not crash the arrival', async () => {
  const dir = freshBackups();
  const runsDir = mkdtempSync(join(tmpdir(), 'rumour-long-stray-'));
  // A file from a previous attempt that the reseeded manifest forgot.
  writeFileSync(join(dir, 'orders-2026-12-18.db'), 'stray file from an earlier attempt');
  const report = await runLongRun({ backupsDir: dir, runsDir, passes: 1, intervalMs: 10, log: () => {} });
  assert.equal(report.passesCompleted, 1);
  assert.equal(report.latestPass.checked, 8);
  assert.equal(readFileSync(join(dir, 'orders-2026-12-18.db'), 'utf8'), 'stray file from an earlier attempt');
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  assert.ok(manifest.backups.some((b) => b.file === 'orders-2026-12-19.db'));
});

test('missing backup file is refused, never passed', async () => {
  const entry = { file: 'orders-2099-01-01.db', claimed: null };
  const verdict = await verifyBackup({ backupsDir, entry });
  assert.equal(verdict.verdict, 'FAIL');
  assert.equal(verdict.code, 'MISSING');
});
