# Security Policy

Rumour boots your application against restored backups, so its own safety
model matters. This document states what is supported, how to report a
vulnerability, and the boundaries the code is built to hold.

## Supported versions

| Version | Supported |
| ------- | --------- |
| 1.0.x   | Yes       |
| < 1.0   | No        |

Security fixes land on the latest release. Please reproduce against the
current `main` before reporting.

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub:
[open a private security advisory](https://github.com/Aayu095/rumour/security/advisories/new).
Do not open a public issue for a suspected vulnerability, and do not
include real credentials, webhook URLs, tokens or production backup data
in a report — a minimal reproduction with the sample app is enough.

You can expect an acknowledgement within 7 days. Once a fix is released,
the advisory is published with credit to the reporter unless anonymity is
requested. There is no paid bug-bounty programme.

For non-sensitive bugs and feature requests, use the public
[issue tracker](https://github.com/Aayu095/rumour/issues).

## What counts as a vulnerability in Rumour

- Escaping the restore sandbox: writing outside the fresh temp directory,
  modifying a source backup, or following a backup path outside the
  configured backups directory (path traversal).
- Command injection: any route by which config values, backup filenames,
  manifest contents or app output reach a shell. The app under drill and
  Tirion are spawned from argv arrays only, never shell strings.
- Secret leakage: credentials, webhook URLs or tokens appearing in logs,
  verdicts, reports, the audit chain or alert payloads, or being inherited
  by the app under drill (it receives a minimal environment).
- Verdict forgery: recording a verdict without its Omega receipt, or
  editing a verdict without breaking audit-chain verification.
- Resource-cap bypass: a backup, app output or run exceeding the
  configured size, output, verification or wall-clock caps without being
  refused or killed.

## Out of scope

- Vulnerabilities in the application under drill, in your backups, or in
  third-party services Rumour talks to (Omega, Tirion, SonarQube, Gemini,
  your webhook endpoint) — report those to their owners.
- The planted failures in the seeded sample backups (truncated copy,
  stale schema, missing table, empty file); refusing them is the product
  working as designed.
- Repair proposals: Tirion output is a proposal for a human and never
  auto-merges. A proposal that a human reviews and merges is a code-review
  decision, not a Rumour vulnerability — but a route by which a proposal
  could merge itself, or be marked ready without a passing SonarQube
  gate, very much is.

## Safety model, in brief

- Source backups are only ever read; restores happen on copies in fresh
  temp directories that are deleted afterwards.
- Backup paths must stay inside the backups directory; oversized backups
  and checksum mismatches are refused before any restore.
- The app is spawned from an argv array with a minimal environment (no
  inherited secrets), capped output, and is killed on every path.
- Secrets come from environment variables named in config
  (`alerts.webhookEnv`, `sonar.tokenEnv`, `narration.apiKeyEnv`); secret
  values never go in the config file, and `.env` is git-ignored.
- Configuration is validated strictly at startup: unknown keys and unsafe
  values fail loudly instead of silently drilling nothing.
