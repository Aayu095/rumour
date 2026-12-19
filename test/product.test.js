import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verifyBackup } from '../src/engine.js';
import { mergeConfig, validateConfig } from '../src/config.js';
import { runCrew, requireOmegaReceipt } from '../src/crew.js';
import { checkQualityGate } from '../src/sonar.js';
import { proposeRepair } from '../src/repair.js';
import { sendMorningAlert, alertPayload } from '../src/alerts.js';
import { verifyAudit } from '../src/audit.js';

// A completely different app: plain-text backup, counts lines. If the
// engine were still sample-shaped, this could not pass.
function genericFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'rumour-generic-'));
  writeFileSync(join(dir, 'app.js'), `
    import { createServer } from 'node:http';
    import { readFileSync } from 'node:fs';
    const lines = readFileSync(process.env.DATA_FILE, 'utf8').trim().split('\\n');
    if (lines[0] !== 'LEDGER-V2') { console.error('ledger format too old'); process.exit(3); }
    createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      if (req.url === '/healthz') return res.end(JSON.stringify({ ok: true }));
      if (req.url === '/totals') return res.end(JSON.stringify({ entries: lines.length - 1 }));
      res.end('{}');
    }).listen(Number(process.env.PORT || 0), '127.0.0.1', function () {
      console.log('LISTENING ' + this.address().port);
    });`);
  const backupsDir = join(dir, 'backups');
  mkdirSync(backupsDir);
  writeFileSync(join(backupsDir, 'ledger-2026-12-18.txt'), 'LEDGER-V2\na\nb\nc\n');
  writeFileSync(join(backupsDir, 'ledger-2026-12-17.txt'), 'LEDGER-V1\na\n');
  const config = mergeConfig({
    backupsDir, manifest: null, backupPattern: '.txt', integrity: 'none',
    app: { command: ['node', join(dir, 'app.js')], healthPath: '/healthz',
      readyPattern: 'LISTENING (\\d+)', dataEnv: 'DATA_FILE' },
    smokeChecks: [{ path: '/totals', counts: true }],
  }, dir);
  return { dir, backupsDir, config };
}

test('engine boots ANY configured app, not the sample shape', async () => {
  const { backupsDir, config } = genericFixture();
  const good = await verifyBackup({ backupsDir, config,
    entry: { file: 'ledger-2026-12-18.txt', claimed: { entries: 3 } } });
  assert.equal(good.verdict, 'PASS');
  assert.deepEqual(good.counts, { entries: 3 });
  const stale = await verifyBackup({ backupsDir, config,
    entry: { file: 'ledger-2026-12-17.txt', claimed: { entries: 1 } } });
  assert.equal(stale.code, 'BOOT_FAILED');
  const lying = await verifyBackup({ backupsDir, config,
    entry: { file: 'ledger-2026-12-18.txt', claimed: { entries: 99 } } });
  assert.equal(lying.code, 'COUNT_MISMATCH');
});

test('config refuses unknown nested keys and secret-shaped values', () => {
  assert.ok(validateConfig({ sonar: { token: 'abc' } }).length > 0);
  assert.ok(validateConfig({ app: { command: ['node'], shell: true } }).length > 0);
  assert.deepEqual(validateConfig({ alerts: { webhookEnv: 'MY_HOOK' } }), []);
});

test('Omega hero rule: no receipt, no verdict', () => {
  assert.throws(() => requireOmegaReceipt({ file: 'a.db' }, { receipt: null }), /no receipt/);
  assert.throws(() => requireOmegaReceipt({ file: 'a.db' }, {}), /no receipt/);
  const v = requireOmegaReceipt({ file: 'a.db', verdict: 'PASS' },
    { receipt: { id: 'rcpt-1', status: 'completed' } });
  assert.equal(v.omegaReceipt, 'rcpt-1');
});

test('crew end to end on a foreign app: audit chain, caps, alert, repairs', async () => {
  const { backupsDir, config } = genericFixture();
  const runsDir = mkdtempSync(join(tmpdir(), 'rumour-crew-runs-'));
  const sent = [];
  const fetchImpl = async (url, opts) => { sent.push({ url, body: JSON.parse(opts.body) }); return { ok: true, status: 200 }; };
  const report = await runCrew({ backupsDir, runsDir, config, log: () => {},
    webhookUrl: 'https://hooks.example.test/x', fetchImpl });
  assert.equal(report.summary.checked, 2); // manifest-less Scout listing
  assert.equal(report.summary.passed, 1);
  assert.equal(report.summary.failed, 1);
  for (const r of report.results) assert.ok(r.omegaReceipt);
  assert.equal(report.caps.usedVerifications, 2);
  assert.equal(report.audit.ok, true);
  assert.deepEqual(verifyAudit(join(runsDir, 'audit.log')), { ok: true, entries: 2 });
  assert.equal(report.alert.ok, true);
  assert.ok(sent[0].body.text.includes('1 proved good, 1 refused'));
  // Drift failure entered the repair loop and stayed not-ready:
  // SonarQube is unconfigured, and unconfigured is never a pass.
  assert.equal(report.repairs.length, 1);
  assert.equal(report.repairs[0].ready, false);
  assert.equal(report.repairs[0].blockedBy, 'sonarqube-not-configured');
  const md = readFileSync(join(runsDir, 'morning-report.md'), 'utf8');
  assert.ok(md.includes('Caps: 2/500'));
  assert.ok(md.includes('Audit chain: verified'));
});

test('SonarQube gate: pass, fail, and unconfigured are distinct', async () => {
  const okFetch = async () => ({ ok: true, json: async () => ({ projectStatus: { status: 'OK', conditions: [] } }) });
  const badFetch = async () => ({ ok: true, json: async () => ({ projectStatus: { status: 'ERROR', conditions: [] } }) });
  assert.equal((await checkQualityGate({ sonar: { projectKey: 'p' }, fetchImpl: okFetch, env: {} })).ok, true);
  assert.equal((await checkQualityGate({ sonar: { projectKey: 'p' }, fetchImpl: badFetch, env: {} })).ok, false);
  const none = await checkQualityGate({ sonar: {}, env: {} });
  assert.equal(none.configured, false);
  assert.equal(none.ok, false);
});

test('closed loop: finding -> Tirion -> gate decides ready', async () => {
  const verdict = { file: 'orders-x.db', verdict: 'FAIL', code: 'BOOT_FAILED',
    reason: 'app refused to boot', detail: 'no such table: meta' };
  const outDir = mkdtempSync(join(tmpdir(), 'rumour-loop-'));
  const calls = [];
  const execImpl = (cmd, args, opts, cb) => { calls.push([cmd, ...args]); cb(null, 'tirion fix notes'); };
  const gateOk = async () => ({ ok: true, json: async () => ({ projectStatus: { status: 'OK' } }) });
  const ready = await proposeRepair({ verdict, outDir, tirion: true, execImpl, fetchImpl: gateOk,
    config: { tirion: { command: ['tirion'] }, sonar: { projectKey: 'p' } }, env: {} });
  assert.equal(ready.ready, true);
  assert.equal(ready.autoMerged, false);
  assert.equal(calls[0][0], 'tirion');
  assert.equal(calls[0][1], '--prompt');
  assert.ok(existsSync(join(outDir, 'orders-x.db.tirion.md')));
  assert.ok(readFileSync(ready.prPath, 'utf8').includes('[x] SonarQube quality gate passes'));

  const gateBad = async () => ({ ok: true, json: async () => ({ projectStatus: { status: 'ERROR' } }) });
  const blocked = await proposeRepair({ verdict, outDir, tirion: true, execImpl, fetchImpl: gateBad,
    config: { tirion: { command: ['tirion'] }, sonar: { projectKey: 'p' } }, env: {} });
  assert.equal(blocked.ready, false);
  const status = JSON.parse(readFileSync(blocked.statusPath, 'utf8'));
  assert.equal(status.blockedBy, 'sonarqube-gate-not-passing');
  assert.equal(status.loop, 'finding -> Tirion fix -> SonarQube gate -> proposal');
});

test('alert payload names refusals and never claims load', async () => {
  const report = { generatedAt: 't', summary: { checked: 2, passed: 1, failed: 1 },
    results: [{ file: 'a.db', verdict: 'FAIL', reason: 'empty', detail: '' }] };
  const payload = alertPayload(report);
  assert.ok(payload.text.includes('REFUSED a.db'));
  assert.ok(payload.text.includes('load was not measured'));
  const none = await sendMorningAlert({ report, config: {}, env: {} });
  assert.equal(none.attempted, false);
});
