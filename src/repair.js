// Repair loop — the closed loop where the sponsor stack is load-bearing:
//
//   finding (Omega crew refuses a backup for schema drift)
//     -> Tirion headless (`tirion --prompt`) writes/reviews the fix
//     -> SonarQube quality gate is checked through its API
//     -> proposal is marked READY only when the gate passes
//
// Nothing auto-merges, ever. When Tirion or SonarQube is not configured
// the proposal says so plainly and stays NOT READY — an unconfigured
// gate is never reported as a pass.
import { execFile } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkQualityGate } from './sonar.js';

export function isDriftFailure(verdict) {
  return verdict && verdict.verdict === 'FAIL' &&
    (verdict.code === 'BOOT_FAILED' || verdict.code === 'SMOKE_FAILED');
}

export function buildProposal(verdict, gate = null) {
  const missing = /no such table: (\w+)/.exec(verdict.detail || '')?.[1];
  const patch = [
    `# Rumour repair proposal for ${verdict.file}`,
    `# Failure: ${verdict.code} — ${verdict.detail || verdict.reason}`,
    missing
      ? `-- The restored backup predates the migration that created "${missing}".\n-- Ship the migration with the backup job, or backfill before restore:\n-- CREATE TABLE IF NOT EXISTS ${missing} (...); -- fill from the app migration, do not guess columns.`
      : '-- Diagnose boot failure against the restored copy; do not edit the source backup.',
    '-- Guardrail: apply only on a restored copy, re-run the drill, merge only after SonarQube gate passes.',
  ].join('\n') + '\n';
  const gateLine = gate?.ok
    ? `- [x] SonarQube quality gate passes (${gate.detail})`
    : `- [ ] SonarQube quality gate passes on main${gate ? ` — currently ${gate.status}: ${gate.detail}` : ''}`;
  const pr = [
    `## Restore drill repair: ${verdict.file}`,
    '', `Rumour refused this backup overnight: **${verdict.code}** (${verdict.detail || verdict.reason}).`,
    '', '### What this proposal does',
    '- Names the drift that stopped the app booting on the restored copy.',
    '- Proposes the migration/backfill fix for human review.',
    '- Nothing was auto-merged; the source backup was never modified.',
    '', '### Proof required before merge',
    '- [ ] Re-run Rumour drill on the repaired restore — app boots, counts reconcile',
    gateLine,
    '- [ ] Backup job updated so future backups carry the migration',
  ].join('\n') + '\n';
  return { patch, pr };
}

function runTirion(command, prompt, execImpl) {
  return new Promise((resolve) => {
    execImpl(command[0], [...command.slice(1), '--prompt', prompt],
      { timeout: 180_000, maxBuffer: 256 * 1024 },
      (err, stdout) => resolve(err
        ? { ok: false, note: `Tirion call failed honestly: ${err.message}` }
        : { ok: true, note: `Tirion reviewed the proposal:\n${String(stdout).slice(0, 4000)}` }));
  });
}

export async function proposeRepair({
  verdict, outDir, config = {},
  tirion = null, execImpl = execFile, fetchImpl = fetch, env = process.env,
} = {}) {
  if (!isDriftFailure(verdict)) return null;
  mkdirSync(outDir, { recursive: true });
  const stem = verdict.file.replace(/[^a-z0-9.-]/gi, '_');

  // Step 1: the finding becomes a proposal.
  const { patch } = buildProposal(verdict);
  const patchPath = join(outDir, `${stem}.patch`);
  writeFileSync(patchPath, patch);

  // Step 2: Omega hands the code change to Tirion (headless).
  const tirionEnabled = tirion ?? (config.tirion?.enabled || env.RUMOUR_TIRION === '1');
  let tirionResult = { ok: false, note: 'Tirion not configured (run tirion auth, then set tirion.enabled in rumour.config.json); proposal written without it.' };
  if (tirionEnabled) {
    tirionResult = await runTirion(config.tirion?.command || ['tirion'],
      `Review this restore-drift repair proposal and improve the patch. Do not merge anything.\n\n${patch}`,
      execImpl);
    writeFileSync(join(outDir, `${stem}.tirion.md`), tirionResult.note + '\n');
  }

  // Step 3: SonarQube gate decides whether the proposal may be ready.
  const gate = await checkQualityGate({ sonar: config.sonar || {}, fetchImpl, env });
  const ready = gate.ok; // gate PASS is required; nothing else marks ready
  const { pr } = buildProposal(verdict, gate);
  const prPath = join(outDir, `${stem}.pr.md`);
  writeFileSync(prPath, pr);

  const status = {
    file: verdict.file, code: verdict.code, autoMerged: false, ready,
    loop: 'finding -> Tirion fix -> SonarQube gate -> proposal',
    tirion: { configured: Boolean(tirionEnabled), ok: tirionResult.ok, note: tirionResult.note },
    sonarGate: gate,
    blockedBy: ready ? null : gate.configured ? 'sonarqube-gate-not-passing' : 'sonarqube-not-configured',
  };
  const statusPath = join(outDir, `${stem}.proposal.json`);
  writeFileSync(statusPath, JSON.stringify(status, null, 2) + '\n');
  return { patchPath, prPath, statusPath, tirionNote: tirionResult.note, gate, ready, autoMerged: false };
}
