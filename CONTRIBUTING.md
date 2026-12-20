# Contributing to Rumour

Thanks for helping make backups prove themselves. This guide covers setup,
the layout of the codebase, and the rules that keep Rumour honest — please
read the invariants before changing behaviour.

## Development setup

Requires Node.js 22.18 or later. No other services are needed for the demo
or the test suite.

```sh
git clone https://github.com/Aayu095/rumour.git
cd rumour
npm install
npm run seed     # create a week of sample backups + manifest
npm start        # run the night crew once
npm test         # full test suite
```

To try your working copy as the installed command:

```sh
npm link         # exposes your checkout as `rumour` on PATH
rumour --help
```

## Project layout

| Path | What lives there |
| ---- | ---------------- |
| `src/cli.js` | CLI entry point (`rumour` bin): single run, scheduled passes, `--demo` |
| `src/engine.js` | Restore-drill engine: sandbox restore, app boot, health and smoke checks, count reconciliation |
| `src/crew.js` | Omega crew (Scout, Verifier, Reporter), governed commands, receipts, checkpoint/resume |
| `src/longrun.js` | Scheduled overnight passes and the long-run report |
| `src/repair.js` | Finding → Tirion headless fix proposal |
| `src/sonar.js`, `src/sonar-gate.js` | SonarQube quality-gate check |
| `src/narrate.js` | Optional Gemini morning-report narration with template fallback |
| `src/alerts.js`, `src/audit.js`, `src/report.js` | Webhook alerts, hash-chained audit log, morning report |
| `src/config.js` | Strict config loading and validation |
| `sample-app/` | Bundled sample orders service and backup seeder |
| `site/index.html` | Single self-contained page showing the drill and proof |
| `test/` | Test suite (`node --test`) |

## Invariants — do not break these

These are the product, not implementation details. A change that weakens
one will not be merged, however convenient it is.

1. **No receipt, no verdict.** A verdict is recorded only when it carries
   its Omega receipt (`requireOmegaReceipt` in `src/crew.js`).
2. **Refuse unless it boots and reconciles.** A backup is good only when
   the real app boots on the restored copy, health and smoke checks pass,
   and counts reconcile against the manifest claim.
3. **Source backups are read-only.** Restores happen on copies in fresh
   temp directories; backup paths must stay inside the backups directory.
4. **No shell, ever.** The app under drill and Tirion are spawned from
   argv arrays. Config values, filenames and app output must never reach
   a shell string.
5. **Secrets stay in the environment.** Config names the environment
   variable (`alerts.webhookEnv`, `sonar.tokenEnv`,
   `narration.apiKeyEnv`); secret values never enter the config file,
   logs, verdicts, reports or the audit chain, and the app under drill
   gets a minimal environment with no inherited secrets.
6. **Nothing auto-merges.** Tirion fixes are proposals for a human, marked
   ready only when the SonarQube quality gate passes. A red, unconfigured
   or unreachable gate is never reported as a pass.
7. **Verdicts are deterministic.** Models may narrate final verdicts
   (labelled, with template fallback); they never decide one.
8. **Honest claims.** Restore test only — load and performance are not
   measured and must not be claimed. Sleep between passes is logged as
   sleep. Numbers in docs carry their caveats and their source.

## Making a change

1. Open an issue first for anything beyond a small fix, so the approach
   can be agreed before you build it.
2. Branch from `main`, keep the change focused, and add or update tests
   for any behaviour change. `npm test` must pass in full.
3. Match the existing style: plain ES modules, no new runtime
   dependencies without discussion, comments that explain why.
4. Update `README.md` and `CHANGELOG.md` (under Unreleased) when behaviour,
   config or proof numbers change.
5. Write commit messages as a careful developer would: what was built or
   changed, in plain professional words.
6. Open a pull request describing the change, how it was tested, and any
   invariant above that it touches.

## Reporting bugs and vulnerabilities

- Bugs and feature requests: the public
  [issue tracker](https://github.com/Aayu095/rumour/issues). Include your
  Node version, the command you ran, and the relevant report excerpt —
  never real credentials or production backup data.
- Suspected vulnerabilities: privately, per [SECURITY.md](SECURITY.md).

## License

By contributing, you agree that your contributions are licensed under the
[MIT License](LICENSE).
