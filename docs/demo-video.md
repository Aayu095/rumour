# Rumour — demo video plan (≤ 3 minutes)

Target runtime **2:45**. One big line per scene: the narration line and the
on-screen line are the same words, with the key word in colour, so the
video works muted, captioned, or voiced. If narration is used, it is one
continuous female voice reading exactly these lines — no filler between
scenes. If the event requires the builder's own voice or prohibits AI
voice, record her voice or ship the no-voice big-line version; never an
AI voice in that case.

Everything shown must be the real product: real terminal output, the real
19 Dec long-run report, a real Tirion session. Speed ramps are labelled
on screen ("8× speed"); timestamps and numbers are never edited.

## Shot list

| # | Time | Scene (what is on screen) | Big line (narration + on-screen text) |
| - | ---- | ------------------------- | ------------------------------------- |
| 1 | 0:00–0:12 | A backup job reporting success: green check, "backup completed". Slow push-in. | "Your backup says **success**. Nobody checked if it can bring your app back." |
| 2 | 0:12–0:30 | Four backup files appear one by one, each stamped with its hidden failure: truncated copy, stale schema, missing table, empty file. | "A truncated copy. A stale schema. A missing table. An empty file. All four reported **success**." |
| 3 | 0:30–0:58 | Terminal: `rumour` runs. Backups restore one by one, the sample app boots on each, verdicts stream in — proved, proved, **refused** with reason. | "Rumour restores every backup, boots the **real app** on it, and refuses to call it good unless the counts reconcile." |
| 4 | 0:58–1:16 | Zoom into one verdict JSON: verdict, reason, Omega receipt id. Receipt counter ticks to 132 / 132. | "**No Omega receipt, no verdict.** 132 drills. 132 receipts." |
| 5 | 1:16–1:36 | Pull-the-plug: a run in progress, Ctrl-C mid-drill, restart — finished backups are skipped from the checkpoint, the run completes. | "Kill it **mid-run**. It resumes exactly where it stopped." |
| 6 | 1:36–2:02 | Schema-drift finding → real headless Tirion session (`tirion --prompt`) → fix returns as a proposal diff. On-screen note: "SonarQube gate PASSED on main (built-in Sonar way gate unchanged, Automatic Analysis on; Security A · Reliability A; project Aayu095_rumour)." | "When drift breaks the boot, **Tirion writes the fix** as a proposal. A human merges. Nothing auto-merges." |
| 7 | 2:02–2:27 | The real morning report (`runs/long-run-report.md`): 8 passes, 6h 55m, 100 proved good, 32 refused, latest pass 16 of 20. | "Eight passes overnight. **100 proved good. 32 refused** — with reasons, before they mattered." |
| 8 | 2:27–2:45 | Site hero / title card, then repo URL held for 3 seconds. | "Your backup is a **rumour** until it boots." |

Total: 2:45, leaving headroom under the 3-minute cap for title and end
cards.

## Assets to capture

- [ ] Terminal recording: single `rumour` crew run with proved + refused
      verdicts visible (scene 3).
- [ ] One verdict JSON from `runs/` showing the Omega receipt id, zoomed
      (scene 4).
- [ ] Terminal recording: pull-the-plug kill + resume (scene 5).
- [ ] Terminal recording: real Tirion headless session and the resulting
      `git diff` proposal (scene 6).
- [ ] `runs/long-run-report.md` from the real 19 Dec run, proof numbers
      legible (scene 7). Do not regenerate this report for the video.
- [ ] Site hero screenshot from `site/index.html` (scene 8) and a title
      card with the tagline.
- [ ] Backup-success visual for scene 1 (simple terminal/log mock is fine;
      label nothing as a real customer system).
- [ ] Captions file (`.srt`) with the eight big lines, timed to scenes.
- [ ] Thumbnail frame: tagline + "132 drills · 132 receipts".

## Recording steps

Record in a **scratch clone**, never in the proof checkout — seeding and
demo runs write into `backups/` and `runs/`, and the 19 Dec proof
artifacts must stay untouched.

```sh
git clone https://github.com/Aayu095/rumour.git ~/rumour-demo
cd ~/rumour-demo
npm install
npm run seed
```

Terminal setup for every take: dark theme, font ≥ 18pt, window maximised,
notifications off, prompt trimmed to the command being shown. Record at
1080p; check each take at full size for legible text before moving on.

### Omega drill (scene 3) and receipt (scene 4)

```sh
rumour --delay-ms 400    # or: node src/cli.js --delay-ms 400
```

Let the full run finish on camera; trim only dead air at the ends. Then
open one refused verdict from `runs/` and zoom to the verdict, reason and
Omega receipt id. If a take shows a different result than the script
expects, keep the real result and adjust the line — never re-run until
the output matches the script.

### Pull-the-plug (scene 5)

```sh
rumour --delay-ms 700    # press Ctrl-C halfway through the verdicts
rumour                   # resumes; finished backups are skipped
```

Both commands stay in one continuous take so the resume is visibly the
same run continuing from the checkpoint.

### Tirion session (scene 6)

Pre-check before recording: Tirion is authenticated (GitHub Copilot
sign-in) and `tirion --prompt` answers headless. Record the real session
in the scratch clone, aimed at the schema-drift finding, e.g.:

```sh
tirion --prompt "The orders app refuses to boot on the restored backup orders-2026-12-14.db because of schema drift. Propose the migration fix as a diff. Do not commit."
git diff                 # the proposal, shown for human review
```

Show the diff, not just the command. Keep the honest on-screen note that
the SonarQube Cloud gate connection is still pending, so the proposal
stays not ready until the gate is live — that restraint is part of the
product. If the session fails on camera, show the failure and the
proposal staying not ready; do not stage a success.

### Morning report (scene 7)

Open the real report from the proof checkout (read-only viewing is fine):

```sh
less runs/long-run-report.md   # in ~/workspace/night-shift/rumour
```

Hold on the headline numbers — 8 passes, 132 verifications, latest pass
16 proved / 4 refused — then the narration paragraph. The 6h 55m runtime
and the 100 / 32 split come from this same run; if any number on screen
disagrees with the report, the report wins and the script changes.

## Edit and export checklist

- [ ] Runtime ≤ 3:00 including title/end cards (plan: 2:45).
- [ ] One big line per scene; key word in colour; captions match the
      spoken/on-screen words exactly.
- [ ] Speed ramps labelled; no edited timestamps, numbers or verdicts.
- [ ] SonarQube-pending note visible in scene 6; no claim the live gate
      exists yet.
- [ ] Repo URL legible and held ≥ 3 seconds at the end.
- [ ] Audio checked on headphones; narration continuous, no gaps of
      dead air between scenes (no-voice version: music bed only).
- [ ] Export 1080p MP4, upload unlisted first, watch the uploaded copy
      end to end, then put the final link in `docs/submission-pack.md`.
