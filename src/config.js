// Real-team configuration: point Rumour at your own app and backups.
// rumour.config.json (all paths relative to the config file):
// {
//   "backupsDir": "./backups", "manifest": "manifest.json" | null,
//   "app": { "command": ["node","server.js"], "healthPath": "/health",
//            "readyPattern": "READY (\\d+)", "bootTimeoutMs": 10000 },
//   "smokeChecks": [{ "path": "/orders/count" }],
//   "limits": { "maxBackupBytes": 52428800, "maxOutputBytes": 65536 }
// }
// Validation is strict: unknown keys and unsafe values are refused, so a
// typo fails loudly at startup instead of silently drilling nothing.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve, isAbsolute } from 'node:path';

export const DEFAULT_CONFIG = {
  backupsDir: './backups',
  manifest: 'manifest.json',
  app: { command: null, healthPath: '/health', readyPattern: 'READY (\\d+)', bootTimeoutMs: 10_000 },
  smokeChecks: [{ path: '/orders/count' }, { path: '/orders?limit=3' }],
  limits: { maxBackupBytes: 50 * 1024 * 1024, maxOutputBytes: 64 * 1024 },
};

const TOP = new Set(Object.keys(DEFAULT_CONFIG));
export function validateConfig(raw) {
  const errors = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return ['config must be a JSON object'];
  for (const k of Object.keys(raw)) if (!TOP.has(k)) errors.push(`unknown key: ${k}`);
  if (raw.backupsDir !== undefined && typeof raw.backupsDir !== 'string') errors.push('backupsDir must be a string');
  if (raw.manifest !== undefined && raw.manifest !== null && typeof raw.manifest !== 'string') errors.push('manifest must be a string or null');
  const app = raw.app || {};
  if (app.command !== undefined && app.command !== null &&
      (!Array.isArray(app.command) || app.command.length === 0 || app.command.some((c) => typeof c !== 'string' || !c)))
    errors.push('app.command must be a non-empty array of strings (no shell)');
  if (app.healthPath !== undefined && !String(app.healthPath).startsWith('/')) errors.push('app.healthPath must start with /');
  if (app.bootTimeoutMs !== undefined && !(app.bootTimeoutMs >= 100 && app.bootTimeoutMs <= 120_000)) errors.push('app.bootTimeoutMs must be 100..120000');
  if (app.readyPattern !== undefined) { try { new RegExp(app.readyPattern); } catch { errors.push('app.readyPattern is not a valid regex'); } }
  if (raw.smokeChecks !== undefined) {
    if (!Array.isArray(raw.smokeChecks)) errors.push('smokeChecks must be an array');
    else for (const s of raw.smokeChecks) if (!s || !String(s.path || '').startsWith('/')) errors.push('each smokeChecks entry needs a path starting with /');
  }
  const lim = raw.limits || {};
  if (lim.maxBackupBytes !== undefined && !(lim.maxBackupBytes > 0)) errors.push('limits.maxBackupBytes must be positive');
  if (lim.maxOutputBytes !== undefined && !(lim.maxOutputBytes >= 1024)) errors.push('limits.maxOutputBytes must be >= 1024');
  return errors;
}

export function loadConfig(path) {
  if (!path || !existsSync(path)) return { ...structuredClone(DEFAULT_CONFIG), configPath: null };
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  const errors = validateConfig(raw);
  if (errors.length) throw new Error(`invalid rumour config ${path}: ${errors.join('; ')}`);
  const base = dirname(resolve(path));
  const cfg = {
    ...structuredClone(DEFAULT_CONFIG), ...raw,
    app: { ...DEFAULT_CONFIG.app, ...(raw.app || {}) },
    limits: { ...DEFAULT_CONFIG.limits, ...(raw.limits || {}) },
    configPath: resolve(path),
  };
  cfg.backupsDir = isAbsolute(cfg.backupsDir) ? cfg.backupsDir : resolve(base, cfg.backupsDir);
  return cfg;
}
