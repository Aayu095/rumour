# Rumour — morning report

> Your backup is a rumour until it boots.

Checked **7** backups overnight: **3 proved good**, **4 refused**.
Latest backup `orders-2026-12-17.db`: **PASS**.

| Backup | Verdict | Why |
| --- | --- | --- |
| `orders-2026-12-11.db` | PASS | app booted on the restored backup and counts reconciled |
| `orders-2026-12-12.db` | PASS | app booted on the restored backup and counts reconciled |
| `orders-2026-12-13.db` | **FAIL** | database integrity check failed on the restored copy (database disk image is malformed) |
| `orders-2026-12-14.db` | **FAIL** | app refused to boot on the restored backup (database open failed: no such table: meta) |
| `orders-2026-12-15.db` | **FAIL** | app booted but a smoke query failed (/orders/count returned 500) |
| `orders-2026-12-16.db` | **FAIL** | backup file is empty |
| `orders-2026-12-17.db` | PASS | app booted on the restored backup and counts reconciled |

## What this does not claim

- A backup is called good only when the app boots on the restored copy and counts reconcile with the manifest.
- This is a restore test, not a load test. Load behaviour was not measured and is not claimed.
- Source backups were read only; restores happened on copies in isolated sandboxes.

Run started 2026-12-18T16:39:24.148Z, report generated 2026-12-18T16:39:25.899Z.
