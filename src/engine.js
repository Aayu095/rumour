// Rumour engine: restore one backup into an isolated sandbox, boot the
// real app against it, and reconcile what the app sees against what the
// backup job claimed.
//
// The guardrail, in one sentence: Rumour refuses to call a backup good
// unless the app boots on it and the counts reconcile.
//
// Safety properties:
//   - The source backup is only ever read, never written, never moved.
//   - The restore happens on a copy inside a fresh temp directory.
//   - Backup paths must stay inside the backups directory (no traversal).
//   - Oversized backups are refused before any work happens.
//   - The app child process gets a minimal environment (no inherited
//     secrets), binds to 127.0.0.1 only, and is killed on every path.
//   - Nothing from the environment is logged.
import { spawn } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const here = dirname(fileURLToPath(import.meta.url));
export const APP_ENTRY = join(here, '..', 'sample-app', 'server.js');
export const MAX_BACKUP_BYTES = 50 * 1024 * 1024;
const BOOT_TIMEOUT_MS = 10_000;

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

function bootApp(dbPath) {
  return new Promise((resolveBoot) => {
    const child = spawn(process.execPath, [APP_ENTRY], {
      env: { PATH: process.env.PATH || '', DB_PATH: dbPath, PORT: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveBoot({ child, ...result });
    };
    const timer = setTimeout(() => finish({ ok: false, detail: 'boot timed out' }), BOOT_TIMEOUT_MS);
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      const match = stdout.match(/READY (\d+)/);
      if (match) finish({ ok: true, port: Number(match[1]) });
    });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('exit', (code) => {
      if (!settled) finish({ ok: false, detail: stderr.trim().split('\n').pop() || `exited with code ${code}` });
    });
    child.on('error', (err) => finish({ ok: false, detail: err.message }));
  });
}

async function getJson(port, path) {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, { signal: AbortSignal.timeout(5_000) });
  if (!res.ok) throw new Error(`${path} returned ${res.status}`);
  return res.json();
}

export async function verifyBackup({ backupsDir, entry, limits = {} }) {
  const maxBytes = limits.maxBackupBytes || MAX_BACKUP_BYTES;
  const started = Date.now();
  const file = entry.file;
  const sourcePath = resolveBackupPath(backupsDir, file);
  if (!sourcePath) return { ...fail(file, 'OUTSIDE'), ms: Date.now() - started };
  if (!existsSync(sourcePath)) return { ...fail(file, 'MISSING'), ms: Date.now() - started };

  const { size } = statSync(sourcePath);
  if (size === 0) return { ...fail(file, 'EMPTY'), claimed: entry.claimed, ms: Date.now() - started };
  if (size > maxBytes) return { ...fail(file, 'TOO_LARGE', `${size} bytes`), claimed: entry.claimed, ms: Date.now() - started };

  if (entry.sha256 && sha256Of(sourcePath) !== entry.sha256) {
    return { ...fail(file, 'CHECKSUM_MISMATCH'), claimed: entry.claimed, ms: Date.now() - started };
  }
  const sandbox = mkdtempSync(join(tmpdir(), 'rumour-restore-'));
  let child = null;
  try {
    const restoredPath = join(sandbox, 'restored.db');
    copyFileSync(sourcePath, restoredPath);

    const integrity = integrityCheck(restoredPath);
    if (!integrity.ok) {
      return { ...fail(file, 'CORRUPT', integrity.detail), claimed: entry.claimed, ms: Date.now() - started };
    }

    const boot = await bootApp(restoredPath);
    child = boot.child;
    if (!boot.ok) {
      return { ...fail(file, 'BOOT_FAILED', boot.detail), claimed: entry.claimed, ms: Date.now() - started };
    }

    let counts;
    try {
      const health = await getJson(boot.port, '/health');
      if (!health.ok) throw new Error('health check not ok');
      counts = await getJson(boot.port, '/orders/count');
      const recent = await getJson(boot.port, '/orders?limit=3');
      if (!Array.isArray(recent.orders)) throw new Error('orders smoke query malformed');
    } catch (err) {
      return { ...fail(file, 'SMOKE_FAILED', err.message), claimed: entry.claimed, ms: Date.now() - started };
    }

    const mismatches = [];
    for (const key of ['customers', 'orders', 'orderItems', 'revenueCents']) {
      if (entry.claimed && counts[key] !== entry.claimed[key]) {
        mismatches.push(`${key}: manifest claims ${entry.claimed[key]}, app sees ${counts[key]}`);
      }
    }
    if (mismatches.length > 0) {
      return {
        file, verdict: 'FAIL', code: 'COUNT_MISMATCH', reason: REASONS.COUNT_MISMATCH,
        detail: mismatches.join('; '), counts, claimed: entry.claimed, ms: Date.now() - started,
      };
    }

    return {
      file, verdict: 'PASS', code: 'OK', reason: REASONS.OK, detail: '',
      counts, claimed: entry.claimed, ms: Date.now() - started,
    };
  } finally {
    if (child && !child.killed) child.kill('SIGKILL');
    rmSync(sandbox, { recursive: true, force: true });
  }
}

export function sha256Of(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}
