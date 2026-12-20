#!/usr/bin/env node
// Rumour CLI.
//   rumour                                   one crew run
//   rumour --passes 8 --interval-min 60
//       honest long run: 8 scheduled drill passes an hour apart
//       (>=6h unattended), new backup arrives each pass, every backup
//       re-verified from scratch, checkpointed, capped.
//   rumour --demo                            short demo: 3 passes, 5s apart
// Options: --config FILE --backups DIR --runs DIR --delay-ms N --passes N
//          --interval-min N --interval-sec N --max-minutes N
//          --max-verifications N --no-arrive
// Exit code 0 when the latest pass proved every backup good, else 1.
import { runCrew } from './crew.js';
import { runLongRun } from './longrun.js';
import pkg from '../package.json' with { type: 'json' };

const args = process.argv.slice(2);

if (args.includes('--help') || args.includes('-h')) {
  console.log(`rumour ${pkg.version} — your backup is a rumour until it boots.

Usage:
  rumour [options]                          one restore-drill crew run
  rumour --passes N --interval-min N        scheduled overnight passes
  rumour --demo                             short demo: 3 passes, 5s apart

Options:
  --config FILE          config file (default: rumour.config.json in the
                         package root; paths resolve relative to the config)
  --backups DIR          backups directory override
  --runs DIR             output directory override (reports, verdicts, audit)
  --delay-ms N           delay between backups in a single run (default 0)
  --passes N             number of scheduled passes (long-run mode)
  --interval-min N       minutes between passes (default 60)
  --interval-sec N       seconds between passes (overrides --interval-min)
  --max-minutes N        wall-clock cap for the long run (default 480)
  --max-verifications N  verification cap for the long run (default 500)
  --no-arrive            do not generate an arriving backup each pass
  --help, -h             show this help
  --version, -v          show version

Exit code: 0 when every backup in the latest pass proved good, else 1.
Docs: https://github.com/Aayu095/rumour#readme`);
  process.exit(0);
}
if (args.includes('--version') || args.includes('-v')) {
  console.log(pkg.version);
  process.exit(0);
}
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
