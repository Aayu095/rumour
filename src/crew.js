// The night crew, running on Omega (Future AGI).
//
// Roles:
//   Scout    — reads the backup manifest, queues one task per backup.
//   Verifier — restores each backup in a sandbox and boots the app on it,
//              executed as an Omega governed command so every verdict has
//              a durable receipt in the harness ledger.
//   Reporter — writes the morning report from checkpointed verdicts.
//
// Durability: progress is checkpointed to runs/state.json after every
// backup (atomic rename). Kill the process mid-run, start it again, and
// finished backups are not rechecked — the pull-the-plug test.
//
// The crew's tools are deterministic. A model is optional: set
// GEMINI_API_KEY and OMEGA_MODEL=google:gemini-2.5-flash to let the agents
// narrate; verdicts never depend on model output.
import { defineHarness, agent, tool } from '@future-agi/omega-sdk';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildReport, renderMarkdown } from './report.js';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, '..');
const VERIFY_ONE = join(here, 'verify-one.js');

export function crewRoster() {
  const model = process.env.OMEGA_MODEL || 'echo';
  const listBackups = tool({
    name: 'list_backups',
    description: 'List backups from the manifest with their claimed counts.',
    parameters: { type: 'object', properties: {} },
    execute: async () => ({ ok: true }),
  });
  const verifyBackupTool = tool({
    name: 'verify_backup',
    description: 'Restore one backup in a sandbox, boot the app, reconcile counts. Refuses to call a backup good unless the app boots.',
    parameters: { type: 'object', properties: { file: { type: 'string' } }, required: ['file'] },
    execute: async () => ({ ok: true }),
  });
  const writeReport = tool({
    name: 'write_morning_report',
    description: 'Write the morning report (markdown + JSON) from checkpointed verdicts.',
    parameters: { type: 'object', properties: {} },
    execute: async () => ({ ok: true }),
  });
  return [
    agent({ name: 'scout', model, instructions: 'Read the backup manifest. Queue one verification task per backup, oldest first. Never skip a backup because it looks fine.', tools: [listBackups] }),
    agent({ name: 'verifier', model, instructions: 'For each queued backup: restore into an isolated sandbox, boot the real app, reconcile counts against the manifest. Refuse to call a backup good unless the app boots and counts reconcile. Never modify a source backup.', tools: [verifyBackupTool] }),
    agent({ name: 'reporter', model, instructions: 'Write the morning report. Lead with counts, name every failure with its reason, and state plainly what was not tested. Load is never claimed.', tools: [writeReport] }),
  ];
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

export async function runCrew({ backupsDir = join(ROOT, 'backups'), runsDir = join(ROOT, 'runs'), delayMs = 0, log = console.log } = {}) {
  mkdirSync(runsDir, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(backupsDir, 'manifest.json'), 'utf8'));
  const statePath = join(runsDir, 'state.json');
  const logPath = join(runsDir, 'night-shift.log');
  const stamp = () => new Date().toISOString();
  const writeLog = (role, message) => {
    const line = `[${stamp()}] [${role}] ${message}`;
    appendFileSync(logPath, line + '\n');
    log(line);
  };

  let state = loadState(statePath);
  const resumed = Boolean(state && Object.keys(state.results || {}).length > 0 && !state.finishedAt);
  if (!state || state.finishedAt) {
    state = { startedAt: stamp(), finishedAt: null, results: {} };
  }
  saveState(statePath, state);

  const roster = crewRoster();
  writeLog('scout', `crew on shift: ${roster.map((a) => a.spec.name).join(', ')} (model: ${roster[0].spec.model})`);
  writeLog('scout', `${manifest.backups.length} backups in manifest${resumed ? `; resuming, ${Object.keys(state.results).length} already proved` : ''}`);

  const harness = await defineHarness({ name: 'rumour-night-shift', rootDir: join(runsDir, '.omega'), sandbox: 'local' }).start();
  try {
    for (const entry of manifest.backups) {
      if (state.results[entry.file]) {
        writeLog('verifier', `skip ${entry.file} (already proved before interruption)`);
        continue;
      }
      const outJson = join(runsDir, `verdict-${entry.file}.json`);
      writeLog('verifier', `restore drill: ${entry.file}`);
      const governed = await harness.runGovernedCommand({
        command: process.execPath,
        args: [VERIFY_ONE, backupsDir, entry.file, outJson],
        label: `verify-${entry.file}`,
      });
      const verdict = JSON.parse(readFileSync(outJson, 'utf8'));
      verdict.omegaReceipt = governed.receipt.id;
      verdict.omegaReceiptStatus = governed.receipt.status;
      state.results[entry.file] = verdict;
      saveState(statePath, state);
      writeLog('verifier', `${verdict.verdict} ${entry.file} — ${verdict.reason}${verdict.detail ? ` (${verdict.detail})` : ''}`);
      if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
    }
  } finally {
    await harness.stop();
  }

  const results = manifest.backups.map((b) => state.results[b.file]).filter(Boolean);
  const report = buildReport({ results, startedAt: state.startedAt, finishedAt: stamp(), resumed });
  writeFileSync(join(runsDir, 'morning-report.json'), JSON.stringify(report, null, 2) + '\n');
  writeFileSync(join(runsDir, 'morning-report.md'), renderMarkdown(report));
  state.finishedAt = report.generatedAt;
  saveState(statePath, state);
  writeLog('reporter', `morning report written: ${report.summary.passed} proved good, ${report.summary.failed} refused, of ${report.summary.checked} checked`);
  return report;
}
