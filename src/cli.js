// Rumour CLI: run the night crew once, unattended.
//   node src/cli.js [--backups DIR] [--runs DIR] [--delay-ms N]
// Exit code 0 when every backup proved good, 1 when any was refused.
import { runCrew } from './crew.js';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};

const report = await runCrew({
  backupsDir: opt('--backups', undefined),
  runsDir: opt('--runs', undefined),
  delayMs: Number(opt('--delay-ms', '0')),
});
process.exit(report.summary.failed === 0 ? 0 : 1);
