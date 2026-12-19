// Verifies a single backup and writes the verdict as JSON. Run as an
// Omega governed command by the crew (the receipt is attached by the
// crew; a verdict file alone is not a recorded verdict), and directly
// in tests. Usage: node src/verify-one.js <backupsDir> <file> <outJson> [configPath]
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { verifyBackup } from './engine.js';
import { loadConfig } from './config.js';

const [backupsDir, file, outJson, configPath] = process.argv.slice(2);
if (!backupsDir || !file || !outJson) {
  console.error('usage: verify-one <backupsDir> <file> <outJson> [configPath]');
  process.exit(2);
}
const cfg = loadConfig(configPath);
let entry = { file, claimed: null };
if (cfg.manifest) {
  const manifest = JSON.parse(readFileSync(join(backupsDir, cfg.manifest), 'utf8'));
  entry = manifest.backups.find((b) => b.file === file);
  if (!entry) { console.error(`backup not in manifest: ${file}`); process.exit(2); }
}
const verdict = await verifyBackup({ backupsDir, entry, config: cfg });
writeFileSync(outJson, JSON.stringify(verdict, null, 2) + '\n');
console.log(`${verdict.verdict} ${verdict.file} ${verdict.code}`);
process.exit(verdict.verdict === 'PASS' ? 0 : 1);
