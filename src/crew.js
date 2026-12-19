// The night crew, running on Omega (Future AGI). Omega is load-bearing:
// every verdict is produced by an Omega governed command and is only
// recorded when it carries the harness receipt — no receipt, no verdict.
// Remove Omega and the crew cannot produce a report at all.
//
// Roles:
//   Scout    — lists backups (manifest, or the backups directory) and
//              queues one task per backup.
//   Verifier — restores each backup in a sandbox and boots the app on
//              it, as an Omega governed command; appends every verdict
//              to the hash-chained audit log.
//   Reporter — writes the morning report, opens repair proposals for
//              drift failures (Tirion + SonarQube gate loop), and sends
//              the webhook alert when one is configured.
//
// Durability: progress is checkpointed after every backup (atomic
// rename). Kill the process mid-run, start it again, and finished
// backups are not rechecked — the pull-the-plug test.
//
// Caps are visible in every report: verification budget and wall-clock
// budget from config.limits. Verdicts are deterministic; a model is
// optional Gemini narration (config.narration) and never decides.
import { defineHarness, agent, tool } from '@future-agi/omega-sdk';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, appendFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildReport, renderMarkdown } from './report.js';
import { loadConfig, mergeConfig } from './config.js';
import { appendAudit, verifyAudit } from './audit.js';
import { proposeRepair, isDriftFailure } from './repair.js';
import { sendMorningAlert } from './alerts.js';
import { narrate } from './narrate.js';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, '..');
const VERIFY_ONE = join(here, 'verify-one.js');

export function crewRoster() {
  const model = process.env.OMEGA_MODEL || 'echo';
  const listBackups = tool({
    name: 'list_backups',
    description: 'List backups from the manifest or directory with their claimed counts.',
    parameters: { type: 'object', properties: {} },
    execute: async () => ({ ok: true }),
  });
  const verifyBackupTool = tool({
    name: 'verify_backup',
    description: 'Restore one backup in a sandbox, boot the app, reconcile counts. Refuses to call a backup good unless the app boots. Runs as an Omega governed command; the verdict is recorded only with its receipt.',
    parameters: { type: 'object', properties: { file: { type: 'string' } }, required: ['file'] },
    execute: async () => ({ ok: true }),
  });
  const writeReport = tool({
    name: 'write_morning_report',
    description: 'Write the morning report (markdown + JSON) from checkpointed, receipt-carrying verdicts.',
    parameters: { type: 'object', properties: {} },
    execute: async () => ({ ok: true }),
  });
  return [
    agent({ name: 'scout', model, instructions: 'List the backups. Queue one verification task per backup, oldest first. Never skip a backup because it looks fine.', tools: [listBackups] }),
    agent({ name: 'verifier', model, instructions: 'For each queued backup: restore into an isolated sandbox, boot the real app, reconcile counts against the manifest. Refuse to call a backup good unless the app boots and counts reconcile. Never modify a source backup. A verdict without an Omega receipt does not exist.', tools: [verifyBackupTool] }),
    agent({ name: 'reporter', model, instructions: 'Write the morning report. Lead with counts, name every failure with its reason, state the caps used, and state plainly what was not tested. Load is never claimed.', tools: [writeReport] }),
  ];
}

// The Omega hero rule, in code: a verdict enters the record only with
// its governed-command receipt. Anything else is a hard error, not a
// silently ungoverned result.
export function requireOmegaReceipt(verdict, governed) {
  const id = governed?.receipt?.id;
  if (!id) throw new Error(`Omega governed command returned no receipt for ${verdict.file}; verdict refused`);
  return { ...verdict, omegaReceipt: id, omegaReceiptStatus: governed.receipt.status };
}

export function listBackups(cfg, backupsDir) {
  if (cfg.manifest) {
    const manifest = JSON.parse(readFileSync(join(backupsDir, cfg.manifest), 'utf8'));
    return manifest.backups;
  }
  return readdirSync(backupsDir)
    .filter((f) => f.endsWith(cfg.backupPattern))
    .sort()
    .map((file) => ({ file, claimed: null }));
}

// The governed verify-one process needs the same config the crew is
// running. Secrets are never in config (only env var names), so the
// effective config is safe to write into runs/ and hand over.
export function writeEffectiveConfig(cfg, runsDir) {
  const { baseDir, configPath, ...rest } = cfg;
  const path = join(runsDir, 'rumour.effective.config.json');
  writeFileSync(path, JSON.stringify(rest, null, 2) + '\n');
  return path;
}

function loadState(statePath) {
  if (!existsSync(statePath)) return null;
  try { return JSON.parse(readFileSync(statePath, 'utf8')); } catch { return null; }
}
function saveState(statePath, state) {
  const tmp = `${statePath}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n');
  renameSync(tmp, statePath);
}

export async function runCrew({
  backupsDir = null, runsDir = join(ROOT, 'runs'), delayMs = 0, log = console.log,
  config = null, configPath = null, fetchImpl = fetch, webhookUrl = null,
} = {}) {
  const cfg = config ? mergeConfig(config, config.baseDir) : loadConfig(configPath);
  const dir = backupsDir || cfg.backupsDir;
  mkdirSync(runsDir, { recursive: true });
  const entries = listBackups(cfg, dir);
  const statePath = join(runsDir, 'state.json');
  const logPath = join(runsDir, 'night-shift.log');
  const auditPath = join(runsDir, 'audit.log');
  const stamp = () => new Date().toISOString();
  const writeLog = (role, message) => {
    const line = `[${stamp()}] [${role}] ${message}`;
    appendFileSync(logPath, line + '\n');
    log(line);
  };

  let state = loadState(statePath);
  const resumed = Boolean(state && Object.keys(state.results || {}).length > 0 && !state.finishedAt);
  if (!state || state.finishedAt) state = { startedAt: stamp(), finishedAt: null, results: {} };
  saveState(statePath, state);

  const effectiveConfigPath = writeEffectiveConfig(cfg, runsDir);
  const roster = crewRoster();
  const caps = { maxVerifications: cfg.limits.maxVerifications, maxMinutes: cfg.limits.maxMinutes, usedVerifications: 0 };
  writeLog('scout', `crew on shift: ${roster.map((a) => a.spec.name).join(', ')} (model: ${roster[0].spec.model}); caps: ${caps.maxVerifications} verifications / ${caps.maxMinutes} min`);
  writeLog('scout', `${entries.length} backups queued${resumed ? `; resuming, ${Object.keys(state.results).length} already proved` : ''}`);

  const harness = await defineHarness({ name: 'rumour-night-shift', rootDir: join(runsDir, '.omega'), sandbox: 'local' }).start();
  try {
    for (const entry of entries) {
      if (state.results[entry.file]) {
        writeLog('verifier', `skip ${entry.file} (already proved before interruption)`);
        continue;
      }
      if (caps.usedVerifications >= caps.maxVerifications) {
        writeLog('verifier', `verification cap ${caps.maxVerifications} reached; ${entry.file} not drilled`);
        break;
      }
      const outJson = join(runsDir, `verdict-${entry.file}.json`);
      writeLog('verifier', `restore drill: ${entry.file}`);
      const governed = await harness.runGovernedCommand({
        command: process.execPath,
        args: [VERIFY_ONE, dir, entry.file, outJson, effectiveConfigPath],
        label: `verify-${entry.file}`,
      });
      const verdict = requireOmegaReceipt(JSON.parse(readFileSync(outJson, 'utf8')), governed);
      verdict.checkedAt = stamp();
      caps.usedVerifications += 1;
      state.results[entry.file] = verdict;
      saveState(statePath, state);
      appendAudit(auditPath, { type: 'verdict', file: verdict.file, verdict: verdict.verdict,
        code: verdict.code, omegaReceipt: verdict.omegaReceipt });
      writeLog('verifier', `${verdict.verdict} ${entry.file} — ${verdict.reason}${verdict.detail ? ` (${verdict.detail})` : ''} (omega receipt ${verdict.omegaReceipt})`);
      if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
    }
  } finally {
    await harness.stop();
  }

  const results = entries.map((b) => state.results[b.file]).filter(Boolean);
  const report = buildReport({ results, startedAt: state.startedAt, finishedAt: stamp(), resumed, caps });
  report.audit = verifyAudit(auditPath);

  // Drift failures enter the repair loop: finding -> Tirion -> gate.
  report.repairs = [];
  for (const verdict of results.filter(isDriftFailure)) {
    const proposal = await proposeRepair({ verdict, outDir: join(runsDir, 'repairs'), config: cfg, fetchImpl });
    if (proposal) {
      report.repairs.push({ file: verdict.file, ready: proposal.ready, gate: proposal.gate.status,
        blockedBy: proposal.ready ? null : (proposal.gate.configured ? 'sonarqube-gate-not-passing' : 'sonarqube-not-configured') });
      writeLog('reporter', `repair proposal for ${verdict.file}: ${proposal.ready ? 'READY (SonarQube gate passes)' : `not ready (${proposal.gate.detail})`}; nothing auto-merged`);
    }
  }

  // Reporter narration: Gemini summarises final verdicts when
  // configured; template otherwise. Never decides a verdict.
  report.narration = await narrate(report, cfg, { fetchImpl });
  writeLog('reporter', `morning narration: ${report.narration.source}${report.narration.model ? ` (${report.narration.model})` : ''}`);

  report.alert = await sendMorningAlert({ report, config: cfg, webhookUrl, fetchImpl });
  if (report.alert.attempted) writeLog('reporter', `morning alert: ${report.alert.detail}`);

  writeFileSync(join(runsDir, 'morning-report.json'), JSON.stringify(report, null, 2) + '\n');
  writeFileSync(join(runsDir, 'morning-report.md'), renderMarkdown(report));
  state.finishedAt = report.generatedAt;
  saveState(statePath, state);
  writeLog('reporter', `morning report written: ${report.summary.passed} proved good, ${report.summary.failed} refused, of ${report.summary.checked} checked; audit chain ${report.audit.ok ? `verified (${report.audit.entries} entries)` : 'BROKEN'}`);
  return report;
}
