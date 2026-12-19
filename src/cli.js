// Rumour CLI.
//   node src/cli.js                          one crew run
//   node src/cli.js --passes 7 --interval-min 60
//       honest long run: 7 scheduled drill passes an hour apart
//       (>=6h unattended), new backup arrives each pass, every backup
//       re-verified from scratch, checkpointed, capped.
//   node src/cli.js --demo                   short demo: 3 passes, 5s apart
// Options: --config FILE --backups DIR --runs DIR --delay-ms N --passes N
//          --interval-min N --interval-sec N --max-minutes N
//          --max-verifications N --no-arrive
// Exit code 0 when the latest pass proved every backup good, else 1.
import { runCrew } from './crew.js';
import { runLongRun } from './longrun.js';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const has = (name) => args.includes(name);

if (has('--passes') || has('--demo')) {
  const controller = new AbortController();
  for (const sig of ['SIGTERM', 'SIGINT']) {
    process.on(sig, () => controller.abort());
  }
  const demo = has('--demo');
  const intervalMs = demo
    ? Number(opt('--interval-sec', '5')) * 1000
    : opt('--interval-sec') !== undefined
      ? Number(opt('--interval-sec')) * 1000
      : Number(opt('--interval-min', '60')) * 60_000;
  const report = await runLongRun({
    backupsDir: opt('--backups', undefined),
    runsDir: opt('--runs', undefined),
    passes: Number(opt('--passes', demo ? '3' : '7')),
    intervalMs,
    maxMinutes: Number(opt('--max-minutes', '480')),
    maxVerifications: Number(opt('--max-verifications', '500')),
    arrive: !has('--no-arrive'),
    signal: controller.signal,
    configPath: opt('--config', undefined),
  });
  process.exit(report.latestPass && report.latestPass.failed === 0 ? 0 : 1);
}

const report = await runCrew({
  backupsDir: opt('--backups', undefined),
  runsDir: opt('--runs', undefined),
  delayMs: Number(opt('--delay-ms', '0')),
  configPath: opt('--config', undefined),
});
process.exit(report.summary.failed === 0 ? 0 : 1);
