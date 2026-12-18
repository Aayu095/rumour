# Rumour

**Your backup is a rumour until it boots.**

Every team takes backups. Almost nobody checks that a backup can actually
bring the app back. The backup job reports success, the file exists, and
the truth only shows up on the worst possible day.

Rumour is a night crew of agents that settles the question while you
sleep. For every backup it:

1. restores the backup into an isolated sandbox (the source is read-only,
   never modified),
2. boots the real app against the restored data,
3. runs health and smoke queries,
4. reconciles what the app sees against what the backup job claimed,
5. and writes a morning report: what proved good, what was refused, and why.

The guardrail is the product: **Rumour refuses to call a backup good
unless the app boots on it and the counts reconcile.**

This is a restore test, not a load test. Load behaviour is not measured
and never claimed.

## The crew

Rumour runs on [Omega](https://docs.futureagi.com/docs/omega/) (Future
AGI), with three roles:

- **Scout** reads the backup manifest and queues one task per backup.
- **Verifier** runs each restore drill as an Omega governed command, so
  every verdict carries a durable receipt in the harness ledger.
- **Reporter** writes the morning report from checkpointed verdicts.

Progress is checkpointed after every backup. Kill the process mid-run,
start it again, and finished backups are not rechecked — try it:

```sh
node src/cli.js --delay-ms 700   # Ctrl-C or kill it halfway
node src/cli.js                  # resumes where it stopped
```

The crew's tools are deterministic; verdicts never depend on model
output. A model is optional narration: set `GEMINI_API_KEY` and
`OMEGA_MODEL=google:gemini-2.5-flash` in `.env` (see `.env.example`).

## Quick start

Requires Node.js 22.18 or later. No other services.

```sh
npm install
npm run seed     # create a week of sample backups + manifest
npm start        # run the night crew once
npm test         # engine, crew, and pull-the-plug tests
```

Exit code is `0` when every backup proved good, `1` when any was
refused, so Rumour can gate a pipeline or page a human.

Outputs land in `runs/`:

- `morning-report.md` / `morning-report.json` — the report
- `night-shift.log` — timestamped crew log
- `state.json` — checkpoint (safe to delete for a fresh run)
- `verdict-<file>.json` — per-backup verdict with its Omega receipt id

## Sample data disclosure

The bundled sample is a small orders API (`sample-app/`) with a week of
seeded backups, generated locally by `npm run seed` so the drill can be
run end to end. The failures are planted the way real ones happen:

| Backup | Planted state | Expected verdict |
| --- | --- | --- |
| `orders-2026-12-11.db` | healthy | PASS |
| `orders-2026-12-12.db` | healthy | PASS |
| `orders-2026-12-13.db` | truncated copy | FAIL — integrity check |
| `orders-2026-12-14.db` | taken before a schema migration | FAIL — app refuses to boot |
| `orders-2026-12-15.db` | dump skipped a table | FAIL — smoke query |
| `orders-2026-12-16.db` | empty file (full disk) | FAIL — empty |
| `orders-2026-12-17.db` | healthy, latest | PASS |

Point Rumour at a real service by replacing the sample app with your own
boot command and writing a manifest with the counts your backup job
claims. The engine (`src/engine.js`) is app-agnostic: sandbox restore,
boot, health, smoke, reconcile, verdict.

## Safety

- Source backups are only ever read; restores happen on copies in fresh
  temp directories that are deleted afterwards.
- Backup paths must stay inside the backups directory; traversal is
  refused. Oversized backups are refused before any work happens.
- The app child process gets a minimal environment (no inherited
  secrets), binds to `127.0.0.1` only, and is killed on every path.
- Secrets are never logged. `.env` is git-ignored; see `.env.example`.

## Built with

- [Tirion](https://tirioncode.com) (Sonar's coding agent) as the main
  build tool, with SonarQube checks on the code it writes.
- [Omega](https://docs.futureagi.com/docs/omega/) (Future AGI) as the
  agent runtime: governed commands, durable receipts, checkpointed crew.
- Node.js built-ins only for the engine itself (`node:sqlite`, `node:http`,
  `node:test`) — no runtime dependencies beyond Omega.

## License

MIT. See [LICENSE](LICENSE).
