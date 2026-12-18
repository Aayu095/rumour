// Verifies a single backup and writes the verdict as JSON.
// Run as a governed command by the Omega crew, and directly in tests.
// Usage: node src/verify-one.js <backupsDir> <file> <outJson>
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { verifyBackup } from './engine.js';

const [backupsDir, file, outJson] = process.argv.slice(2);
if (!backupsDir || !file || !outJson) {
  console.error('usage: verify-one <backupsDir> <file> <outJson>');
  process.exit(2);
}
const manifest = JSON.parse(readFileSync(join(backupsDir, 'manifest.json'), 'utf8'));
const entry = manifest.backups.find((b) => b.file === file);
if (!entry) {
  console.error(`backup not in manifest: ${file}`);
  process.exit(2);
}
const verdict = await verifyBackup({ backupsDir, entry });
writeFileSync(outJson, JSON.stringify(verdict, null, 2) + '\n');
console.log(`${verdict.verdict} ${verdict.file} ${verdict.code}`);
process.exit(verdict.verdict === 'PASS' ? 0 : 1);
