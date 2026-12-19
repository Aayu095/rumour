// Real-team configuration: point Rumour at your own app and backups.
// Copy rumour.config.example.json to rumour.config.json. Paths are
// relative to the config file. Validation is strict: unknown keys and
// unsafe values are refused, so a typo fails loudly at startup instead
// of silently drilling nothing. Secrets never live in this file: the
// alert webhook URL and the Sonar token are read from the environment
// variables named here (alerts.webhookEnv, sonar.tokenEnv).
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const DEFAULT_CONFIG = {
  backupsDir: './backups',
  manifest: 'manifest.json', // or null: Scout lists backupPattern files
  backupPattern: '.db',
  integrity: 'sqlite', // 'sqlite' | 'none'
  app: {
    command: null, // argv array, never a shell string; null = sample app
    cwd: null,
    healthPath: '/health',
    readyPattern: 'READY (\\d+)', // capture group 1 = port the app chose
    bootTimeoutMs: 10_000,
    dataEnv: 'DB_PATH', // env var carrying the restored backup path
    portEnv: 'PORT',
    port: 0, // 0 = app picks a free port and prints it via readyPattern
    env: {}, // extra non-secret env for the app under drill
  },
  smokeChecks: [{ path: '/orders/count', counts: true }, { path: '/orders?limit=3' }],
  limits: { maxBackupBytes: 50 * 1024 * 1024, maxOutputBytes: 64 * 1024, maxVerifications: 500, maxMinutes: 480 },
  alerts: { webhookEnv: 'RUMOUR_WEBHOOK_URL', onFailureOnly: false },
  tirion: { enabled: false, command: ['tirion'] },
  sonar: { host: 'https://sonarcloud.io', projectKey: null, branch: 'main', tokenEnv: 'SONAR_TOKEN' },
  // Reporter narration: Gemini writes the morning paragraph from final
  // verdicts; it never decides one. helper = argv command reading a
  // prompt on stdin (credential-surrogate route, no raw key here);
  // otherwise apiKeyEnv names the env var holding the Gemini key.
  narration: { enabled: false, model: 'gemini-2.5-flash', apiKeyEnv: 'GEMINI_API_KEY', helper: null, timeoutMs: 30_000 },
};

const TOP = new Set(Object.keys(DEFAULT_CONFIG));
const NESTED = Object.fromEntries(
  ['app', 'limits', 'alerts', 'tirion', 'sonar', 'narration'].map((s) => [s, new Set(Object.keys(DEFAULT_CONFIG[s]))]),
);
const ENV_NAME = /^[A-Z][A-Z0-9_]*$/;
const isArgv = (v) => Array.isArray(v) && v.length > 0 && v.every((c) => typeof c === 'string' && c);

export function validateConfig(raw) {
  const errors = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return ['config must be a JSON object'];
  for (const k of Object.keys(raw)) if (!TOP.has(k)) errors.push(`unknown key: ${k}`);
  for (const [section, keys] of Object.entries(NESTED)) {
    if (raw[section] === undefined) continue;
    if (!raw[section] || typeof raw[section] !== 'object' || Array.isArray(raw[section])) {
      errors.push(`${section} must be an object`); continue;
    }
    for (const k of Object.keys(raw[section])) if (!keys.has(k)) errors.push(`unknown key: ${section}.${k}`);
  }
  if (raw.backupsDir !== undefined && typeof raw.backupsDir !== 'string') errors.push('backupsDir must be a string');
  if (raw.manifest !== undefined && raw.manifest !== null && typeof raw.manifest !== 'string') errors.push('manifest must be a string or null');
  if (raw.backupPattern !== undefined && typeof raw.backupPattern !== 'string') errors.push('backupPattern must be a string');
  if (raw.integrity !== undefined && !['sqlite', 'none'].includes(raw.integrity)) errors.push('integrity must be "sqlite" or "none"');
  const app = raw.app || {};
  if (app.command !== undefined && app.command !== null && !isArgv(app.command))
    errors.push('app.command must be a non-empty array of strings (no shell)');
  if (app.healthPath !== undefined && app.healthPath !== null && !String(app.healthPath).startsWith('/'))
    errors.push('app.healthPath must start with / or be null');
  if (app.bootTimeoutMs !== undefined && !(app.bootTimeoutMs >= 100 && app.bootTimeoutMs <= 120_000))
    errors.push('app.bootTimeoutMs must be 100..120000');
  if (app.readyPattern !== undefined && app.readyPattern !== null) {
    try { new RegExp(app.readyPattern); } catch { errors.push('app.readyPattern is not a valid regex'); }
  }
  for (const key of ['dataEnv', 'portEnv'])
    if (app[key] !== undefined && !ENV_NAME.test(app[key])) errors.push(`app.${key} must be an environment variable name`);
  if (app.port !== undefined && !(Number.isInteger(app.port) && app.port >= 0 && app.port <= 65535))
    errors.push('app.port must be 0..65535');
  if (app.env !== undefined) {
    if (!app.env || typeof app.env !== 'object' || Array.isArray(app.env)) errors.push('app.env must be an object');
    else for (const [k, v] of Object.entries(app.env)) {
      if (!ENV_NAME.test(k)) errors.push(`app.env key ${k} is not a valid environment variable name`);
      if (typeof v !== 'string') errors.push(`app.env.${k} must be a string`);
    }
  }
  if (raw.smokeChecks !== undefined) {
    if (!Array.isArray(raw.smokeChecks)) errors.push('smokeChecks must be an array');
    else for (const s of raw.smokeChecks) {
      if (!s || !String(s.path || '').startsWith('/')) errors.push('each smokeChecks entry needs a path starting with /');
      for (const k of Object.keys(s || {}))
        if (!['path', 'counts', 'expectStatus'].includes(k)) errors.push(`unknown key: smokeChecks.${k}`);
    }
  }
  const lim = raw.limits || {};
  if (lim.maxBackupBytes !== undefined && !(lim.maxBackupBytes > 0)) errors.push('limits.maxBackupBytes must be positive');
  if (lim.maxOutputBytes !== undefined && !(lim.maxOutputBytes >= 1024)) errors.push('limits.maxOutputBytes must be >= 1024');
  if (lim.maxVerifications !== undefined && !(lim.maxVerifications > 0)) errors.push('limits.maxVerifications must be positive');
  if (lim.maxMinutes !== undefined && !(lim.maxMinutes > 0)) errors.push('limits.maxMinutes must be positive');
  if (raw.alerts?.webhookEnv !== undefined && !ENV_NAME.test(raw.alerts.webhookEnv))
    errors.push('alerts.webhookEnv must be an environment variable name');
  if (raw.tirion?.command !== undefined && !isArgv(raw.tirion.command))
    errors.push('tirion.command must be a non-empty array of strings (no shell)');
  if (raw.sonar?.host !== undefined && !/^https:\/\//.test(raw.sonar.host)) errors.push('sonar.host must be an https URL');
  if (raw.sonar?.tokenEnv !== undefined && !ENV_NAME.test(raw.sonar.tokenEnv))
    errors.push('sonar.tokenEnv must be an environment variable name');
  if (raw.narration?.apiKeyEnv !== undefined && !ENV_NAME.test(raw.narration.apiKeyEnv))
    errors.push('narration.apiKeyEnv must be an environment variable name');
  if (raw.narration?.helper !== undefined && raw.narration.helper !== null && !isArgv(raw.narration.helper))
    errors.push('narration.helper must be a non-empty array of strings (no shell) or null');
  if (raw.narration?.model !== undefined && !/^[a-z0-9][a-z0-9.-]*$/i.test(raw.narration.model))
    errors.push('narration.model must be a model name');
  if (raw.narration?.timeoutMs !== undefined && !(raw.narration.timeoutMs >= 1000 && raw.narration.timeoutMs <= 120_000))
    errors.push('narration.timeoutMs must be 1000..120000');
  return errors;
}

export function mergeConfig(input = {}, baseDir = ROOT) {
  const { baseDir: _b, configPath: _c, ...raw } = input || {};
  const errors = validateConfig(raw);
  if (errors.length) throw new Error(`invalid rumour config: ${errors.join('; ')}`);
  const cfg = {
    ...structuredClone(DEFAULT_CONFIG), ...raw,
    app: { ...structuredClone(DEFAULT_CONFIG.app), ...(raw.app || {}) },
    limits: { ...DEFAULT_CONFIG.limits, ...(raw.limits || {}) },
    alerts: { ...DEFAULT_CONFIG.alerts, ...(raw.alerts || {}) },
    tirion: { ...structuredClone(DEFAULT_CONFIG.tirion), ...(raw.tirion || {}) },
    sonar: { ...DEFAULT_CONFIG.sonar, ...(raw.sonar || {}) },
    narration: { ...structuredClone(DEFAULT_CONFIG.narration), ...(raw.narration || {}) },
    baseDir,
  };
  cfg.backupsDir = isAbsolute(cfg.backupsDir) ? cfg.backupsDir : resolve(baseDir, cfg.backupsDir);
  if (cfg.app.cwd) cfg.app.cwd = isAbsolute(cfg.app.cwd) ? cfg.app.cwd : resolve(baseDir, cfg.app.cwd);
  return cfg;
}

export function loadConfig(path) {
  const candidate = path || join(ROOT, 'rumour.config.json');
  if (!existsSync(candidate)) return { ...mergeConfig({}), configPath: null };
  const cfg = mergeConfig(JSON.parse(readFileSync(candidate, 'utf8')), dirname(resolve(candidate)));
  cfg.configPath = resolve(candidate);
  return cfg;
}
