import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyBackup } from '../src/engine.js';
import { validateConfig, loadConfig } from '../src/config.js';
import { appendAudit, verifyAudit } from '../src/audit.js';
import { analyse } from '../src/analytics.js';
import { proposeRepair, isDriftFailure } from '../src/repair.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let backupsDir, manifest;
before(() => {
  backupsDir = mkdtempSync(join(tmpdir(), 'rumour-depth-'));
  execFileSync(process.execPath, [join(ROOT, 'sample-app', 'seed.js')],
    { env: { ...process.env, BACKUPS_DIR: backupsDir }, stdio: 'pipe' });
  manifest = JSON.parse(readFileSync(join(backupsDir, 'manifest.json'), 'utf8'));
});
const entry = (d) => manifest.backups.find((b) => b.date === d);

test('config: valid real-team config loads, invalid is refused loudly', () => {
  assert.deepEqual(validateConfig({ backupsDir: './b', app: { command: ['node', 's.js'] } }), []);
  assert.ok(validateConfig({ bogus: 1 }).length > 0);
  assert.ok(validateConfig({ app: { command: 'node s.js' } }).length > 0);
  const dir = mkdtempSync(join(tmpdir(), 'rumour-cfg-'));
  writeFileSync(join(dir, 'rumour.config.json'), JSON.stringify({ backupsDir: './my-backups', manifest: null }));
  const cfg = loadConfig(join(dir, 'rumour.config.json'));
  assert.equal(cfg.manifest, null);
  assert.ok(cfg.backupsDir.endsWith('my-backups'));
});

test('checksum: tampered backup refused before restore', async () => {
  const e = { ...entry('2026-12-17'), sha256: '0'.repeat(64) };
  const v = await verifyBackup({ backupsDir, entry: e });
  assert.equal(v.code, 'CHECKSUM_MISMATCH');
});

test('sandbox cap: configured maxBackupBytes is enforced', async () => {
  const v = await verifyBackup({ backupsDir, entry: entry('2026-12-17'), limits: { maxBackupBytes: 10 } });
  assert.equal(v.code, 'TOO_LARGE');
});

test('audit hash chain: appends verify, tampering is caught', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rumour-audit-'));
  const path = join(dir, 'audit.log');
  appendAudit(path, { type: 'verdict', file: 'a.db', verdict: 'PASS' });
  appendAudit(path, { type: 'verdict', file: 'b.db', verdict: 'FAIL' });
  assert.deepEqual(verifyAudit(path), { ok: true, entries: 2 });
  const lines = readFileSync(path, 'utf8').replace('PASS', 'FAIL');
  writeFileSync(path, lines);
  assert.equal(verifyAudit(path).ok, false);
});

test('analytics: trend, RPO, grouped refusals', () => {
  const results = [
    { file: 'orders-2026-12-17.db', verdict: 'PASS', code: 'OK', ms: 120 },
    { file: 'orders-2026-12-16.db', verdict: 'FAIL', code: 'EMPTY', ms: 5 },
    { file: 'orders-2026-12-14.db', verdict: 'FAIL', code: 'BOOT_FAILED', ms: 300 },
  ];
  const a = analyse({ results, now: Date.parse('2026-12-19T00:00:00Z') });
  assert.equal(a.refusalsByCode.EMPTY, 1);
  assert.equal(a.restoreMs.slowest, 300);
  assert.ok(a.rpoHours >= 48);
});

test('repair loop: drift failure yields patch + PR, nothing auto-merges', async () => {
  const verdict = await verifyBackup({ backupsDir, entry: entry('2026-12-14') });
  assert.ok(isDriftFailure(verdict));
  const outDir = mkdtempSync(join(tmpdir(), 'rumour-repair-'));
  const proposal = await proposeRepair({ verdict, outDir, tirion: false });
  assert.equal(proposal.autoMerged, false);
  assert.ok(existsSync(proposal.patchPath));
  assert.ok(readFileSync(proposal.prPath, 'utf8').includes('Nothing was auto-merged'));
  assert.ok(proposal.tirionNote.includes('not configured'));
});
