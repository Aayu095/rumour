// Repair loop: a refused backup is not the end of the night. When drift
// (stale schema / missing migration) stops the app booting, Rumour writes
// a fix proposal — patch + PR description — for a human to review.
// Nothing auto-merges, ever. If Tirion is configured (RUMOUR_TIRION=1 and
// the tirion CLI is on PATH), the proposal is handed to Tirion headless
// and its output is attached; otherwise the proposal says so honestly.
import { execFile } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function isDriftFailure(verdict) {
  return verdict && verdict.verdict === 'FAIL' &&
    (verdict.code === 'BOOT_FAILED' || verdict.code === 'SMOKE_FAILED');
}

export function buildProposal(verdict) {
  const missing = /no such table: (\w+)/.exec(verdict.detail || '')?.[1];
  const patch = [
    `# Rumour repair proposal for ${verdict.file}`,
    `# Failure: ${verdict.code} — ${verdict.detail || verdict.reason}`,
    missing
      ? `-- The restored backup predates the migration that created "${missing}".\n-- Ship the migration with the backup job, or backfill before restore:\n-- CREATE TABLE IF NOT EXISTS ${missing} (...); -- fill from the app migration, do not guess columns.`
      : '-- Diagnose boot failure against the restored copy; do not edit the source backup.',
    '-- Guardrail: apply only on a restored copy, re-run the drill, merge only after SonarQube gate passes.',
  ].join('\n') + '\n';
  const pr = [
    `## Restore drill repair: ${verdict.file}`,
    '', `Rumour refused this backup overnight: **${verdict.code}** (${verdict.detail || verdict.reason}).`,
    '', '### What this proposal does',
    '- Names the drift that stopped the app booting on the restored copy.',
    '- Proposes the migration/backfill fix for human review.',
    '- Nothing was auto-merged; the source backup was never modified.',
    '', '### Proof required before merge',
    '- [ ] Re-run Rumour drill on the repaired restore — app boots, counts reconcile',
    '- [ ] SonarQube quality gate passes on main',
    '- [ ] Backup job updated so future backups carry the migration',
  ].join('\n') + '\n';
  return { patch, pr };
}

export async function proposeRepair({ verdict, outDir, tirion = process.env.RUMOUR_TIRION === '1' }) {
  if (!isDriftFailure(verdict)) return null;
  mkdirSync(outDir, { recursive: true });
  const { patch, pr } = buildProposal(verdict);
  const stem = verdict.file.replace(/[^a-z0-9.-]/gi, '_');
  const patchPath = join(outDir, `${stem}.patch`);
  const prPath = join(outDir, `${stem}.pr.md`);
  writeFileSync(patchPath, patch);
  writeFileSync(prPath, pr);
  let tirionNote = 'Tirion not configured (set RUMOUR_TIRION=1 after tirion auth); proposal written without it.';
  if (tirion) {
    tirionNote = await new Promise((resolve) => {
      execFile('tirion', ['--prompt', `Review this restore-drift repair proposal and improve the patch. Do not merge anything.\n\n${patch}`],
        { timeout: 120_000, maxBuffer: 256 * 1024 },
        (err, stdout) => resolve(err ? `Tirion call failed honestly: ${err.message}` : `Tirion reviewed the proposal:\n${stdout.slice(0, 4000)}`));
    });
    writeFileSync(join(outDir, `${stem}.tirion.md`), tirionNote + '\n');
  }
  return { patchPath, prPath, tirionNote, autoMerged: false };
}
