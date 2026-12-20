// Agent console API: the site talks to the real Rumour crew logic.
// A drill here is not a simulation — the backup is restored into a
// sandbox, the sample app is booted against it as a separate process,
// smoke queries run, and counts reconcile, all as an Omega governed
// command. No Omega receipt, no verdict: same rule as the night crew.
//
// Honest limits: this console drills the seeded sample backups that
// ship with the repo. A real team's backups never leave their own
// machine — they run the CLI there. Load is never claimed.
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineHarness } from '@future-agi/omega-sdk';

export const ROOT = process.cwd();
export const BACKUPS_DIR = join(ROOT, 'backups');
const VERIFY_ONE = join(ROOT, 'src', 'verify-one.js');

export function manifestEntries() {
  const manifest = JSON.parse(readFileSync(join(BACKUPS_DIR, 'manifest.json'), 'utf8'));
  // Only backups actually present in this deployment are listed.
  return manifest.backups.filter((b) => existsSync(join(BACKUPS_DIR, b.file)));
}

export function publicEntry(b) {
  return { file: b.file, date: b.date, bytes: b.bytes, claimed: b.claimed };
}

// Which drill stages a verdict proves were reached, from its code.
// This is derived from the real outcome, never staged in advance.
export function stagesFor(verdict) {
  const order = ['scout', 'restore', 'integrity', 'boot', 'smoke', 'reconcile'];
  const reached = {
    EMPTY: 'restore', MISSING: 'scout', OUTSIDE: 'scout', TOO_LARGE: 'scout',
    CHECKSUM_MISMATCH: 'restore', CORRUPT: 'integrity', BOOT_FAILED: 'boot',
    SMOKE_FAILED: 'smoke', COUNT_MISMATCH: 'reconcile', OK: 'reconcile',
  }[verdict.code] || 'scout';
  const idx = order.indexOf(reached);
  return order.map((stage, i) => ({
    stage,
    state: i < idx ? 'done' : i === idx ? (verdict.verdict === 'PASS' ? 'done' : 'refused') : 'skipped',
  }));
}

export async function runDrill(file) {
  const entry = manifestEntries().find((b) => b.file === file);
  if (!entry) {
    const err = new Error(`backup not in manifest: ${file}`);
    err.status = 404;
    throw err;
  }
  const work = mkdtempSync(join(tmpdir(), 'rumour-console-'));
  const outJson = join(work, 'verdict.json');
  const harness = await defineHarness({
    name: 'rumour-console', rootDir: join(work, '.omega'), sandbox: 'local',
  }).start();
  try {
    const governed = await harness.runGovernedCommand({
      command: process.execPath,
      args: [VERIFY_ONE, BACKUPS_DIR, entry.file, outJson],
      label: `verify-${entry.file}`,
    });
    const receipt = governed?.receipt?.id;
    if (!receipt) throw new Error('Omega governed command returned no receipt; verdict refused');
    const verdict = JSON.parse(readFileSync(outJson, 'utf8'));
    return {
      ...verdict,
      omegaReceipt: receipt,
      omegaReceiptStatus: governed.receipt.status,
      stages: stagesFor(verdict),
      checkedAt: new Date().toISOString(),
      crew: { scout: 'listed and queued', verifier: 'restored, booted, reconciled', reporter: 'verdict recorded with receipt' },
    };
  } finally {
    await harness.stop().catch(() => {});
  }
}

export function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}
