// Rumour engine: restore one backup into an isolated sandbox, boot the
// configured app against it, and reconcile what the app sees against
// what the backup job claimed. App-agnostic: the boot command, health
// path, smoke checks and count reconciliation all come from
// rumour.config.json (see src/config.js). The bundled sample app is
// only the demo configuration.
//
// The guardrail, in one sentence: Rumour refuses to call a backup good
// unless the app boots on it and the counts reconcile.
//
// Safety properties:
//   - The source backup is only ever read, never written, never moved.
//   - The restore happens on a copy inside a fresh temp directory.
//   - Backup paths must stay inside the backups directory (no traversal).
//   - Oversized backups are refused before any work happens.
//   - The app is spawned from an argv array (never a shell), gets a
//     minimal environment (no inherited secrets), is expected to bind
//     127.0.0.1, has its output capped, and is killed on every path.
//   - Nothing from the environment is logged.
import { spawn } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync, statSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { mergeConfig } from './config.js';

const here = dirname(fileURLToPath(import.meta.url));
export const APP_ENTRY = join(here, '..', 'sample-app', 'server.js');
export const MAX_BACKUP_BYTES = 50 * 1024 * 1024;

export const REASONS = {
  OK: 'app booted on the restored backup and counts reconciled',
  EMPTY: 'backup file is empty',
  TOO_LARGE: 'backup exceeds the size cap and was refused',
  OUTSIDE: 'backup path escapes the backups directory and was refused',
  MISSING: 'backup file does not exist',
  CORRUPT: 'database integrity check failed on the restored copy',
  BOOT_FAILED: 'app refused to boot on the restored backup',
  COUNT_MISMATCH: 'app booted but counts do not match the backup manifest',
  SMOKE_FAILED: 'app booted but a smoke query failed',
  CHECKSUM_MISMATCH: 'backup bytes do not match the manifest sha256 and were refused',
};

function fail(file, code, detail = '') {
  return { file, verdict: 'FAIL', code, reason: REASONS[code], detail, counts: null, claimed: null };
}

export function resolveBackupPath(backupsDir, file) {
  const root = resolve(backupsDir);
  const target = resolve(root, file);
  if (target !== root && !target.startsWith(root + sep)) return null;
  return target;
}

function integrityCheck(dbPath) {
  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const row = db.prepare('PRAGMA integrity_check').get();
    const value = row ? Object.values(row)[0] : 'no result';
    return value === 'ok' ? { ok: true } : { ok: false, detail: String(value) };
  } catch (err) {
    return { ok: false, detail: err.message };
  } finally {
    try { db?.close(); } catch { /* already closed */ }
  }
}

function bootApp(cfg, restoredPath, sandbox) {
  const app = cfg.app;
  const argv = app.command ? [...app.command] : [process.execPath, APP_ENTRY];
  if (argv[0] === 'node') argv[0] = process.execPath;
  const env = {
    PATH: process.env.PATH || '',
    ...app.env,
    [app.dataEnv]: restoredPath,
    RESTORED_PATH: restoredPath,
    SANDBOX_DIR: sandbox,
    [app.portEnv]: String(app.port),
  };
  return new Promise((resolveBoot) => {
    const child = spawn(argv[0], argv.slice(1), {
      cwd: app.cwd || cfg.baseDir || undefined,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const ready = app.readyPattern ? new RegExp(app.readyPattern) : null;
    const cap = cfg.limits.maxOutputBytes;
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveBoot({ child, ...result });
    };
    const timer = setTimeout(() => finish({ ok: false, detail: 'boot timed out' }), app.bootTimeoutMs);
    child.stdout.on('data', (chunk) => {
      stdout = (stdout + chunk).slice(-cap);
      if (ready) {
        const match = stdout.match(ready);
        if (match) finish({ ok: true, port: Number(match[1] || app.port) });
      } else if (app.port > 0) {
        finish({ ok: true, port: app.port });
      }
    });
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-cap); });
    child.on('exit', (code) => {
      if (!settled) finish({ ok: false, detail: stderr.trim().split('\n').pop() || `exited with code ${code}` });
    });
    child.on('error', (err) => finish({ ok: false, detail: err.message }));
  });
}

async function getJson(port, path, expectStatus = 200) {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, { signal: AbortSignal.timeout(5_000) });
  if (res.status !== expectStatus) throw new Error(`${path} returned ${res.status}, expected ${expectStatus}`);
  const text = await res.text();
  try { return JSON.parse(text); } catch { return { raw: text.slice(0, 500) }; }
}

export async function verifyBackup({ backupsDir, entry, limits = {}, config = null }) {
  const cfg = config ? mergeConfig(config, config.baseDir) : mergeConfig({});
  if (limits.maxBackupBytes) cfg.limits.maxBackupBytes = limits.maxBackupBytes;
  if (limits.maxOutputBytes) cfg.limits.maxOutputBytes = limits.maxOutputBytes;
  const started = Date.now();
  const file = entry.file;
  const done = (v) => ({ ...v, ms: Date.now() - started });
  const sourcePath = resolveBackupPath(backupsDir, file);
  if (!sourcePath) return done(fail(file, 'OUTSIDE'));
  if (!existsSync(sourcePath)) return done(fail(file, 'MISSING'));

  const { size } = statSync(sourcePath);
  if (size === 0) return done({ ...fail(file, 'EMPTY'), claimed: entry.claimed ?? null });
  if (size > cfg.limits.maxBackupBytes)
    return done({ ...fail(file, 'TOO_LARGE', `${size} bytes`), claimed: entry.claimed ?? null });
  if (entry.sha256 && sha256Of(sourcePath) !== entry.sha256)
    return done({ ...fail(file, 'CHECKSUM_MISMATCH'), claimed: entry.claimed ?? null });

  const sandbox = mkdtempSync(join(tmpdir(), 'rumour-restore-'));
  let child = null;
  try {
    const restoredPath = join(sandbox, `restored${extname(file) || '.db'}`);
    copyFileSync(sourcePath, restoredPath);

    if (cfg.integrity === 'sqlite') {
      const integrity = integrityCheck(restoredPath);
      if (!integrity.ok)
        return done({ ...fail(file, 'CORRUPT', integrity.detail), claimed: entry.claimed ?? null });
    }

    const boot = await bootApp(cfg, restoredPath, sandbox);
    child = boot.child;
    if (!boot.ok)
      return done({ ...fail(file, 'BOOT_FAILED', boot.detail), claimed: entry.claimed ?? null });

    let counts = null;
    try {
      if (cfg.app.healthPath) {
        const health = await getJson(boot.port, cfg.app.healthPath);
        if (health && health.ok === false) throw new Error('health check not ok');
      }
      for (const check of cfg.smokeChecks) {
        const body = await getJson(boot.port, check.path, check.expectStatus || 200);
        if (check.counts) counts = body;
      }
    } catch (err) {
      return done({ ...fail(file, 'SMOKE_FAILED', err.message), claimed: entry.claimed ?? null });
    }

    if (entry.claimed) {
      if (!counts || typeof counts !== 'object')
        return done({ ...fail(file, 'SMOKE_FAILED', 'manifest claims counts but no smoke check is marked counts:true'),
          claimed: entry.claimed });
      const mismatches = [];
      for (const [key, claimed] of Object.entries(entry.claimed)) {
        if (counts[key] !== claimed)
          mismatches.push(`${key}: manifest claims ${claimed}, app sees ${counts[key]}`);
      }
      if (mismatches.length > 0)
        return done({ file, verdict: 'FAIL', code: 'COUNT_MISMATCH', reason: REASONS.COUNT_MISMATCH,
          detail: mismatches.join('; '), counts, claimed: entry.claimed });
    }

    return done({ file, verdict: 'PASS', code: 'OK', reason: REASONS.OK, detail: '',
      counts, claimed: entry.claimed ?? null });
  } finally {
    if (child && !child.killed) child.kill('SIGKILL');
    rmSync(sandbox, { recursive: true, force: true });
  }
}

export function sha256Of(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}
