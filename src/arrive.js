// Simulates the next nightly backup arriving during a long run.
// In production this is the team's real backup job writing a new file and
// appending its claim to the manifest; here the sample service generates
// one healthy dated backup per drill pass so the long run has genuinely
// new work each pass. Disclosed in the README.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { SCHEMA_V2, SCHEMA_VERSION } from '../sample-app/schema.js';

export function arriveBackup({ backupsDir, pass }) {
  const manifestPath = join(backupsDir, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const lastDate = manifest.backups.map((b) => b.date).sort().at(-1) || '2026-12-17';
  const next = new Date(`${lastDate}T00:00:00Z`);
  // Never open a file that already exists on disk: after a reseed the
  // manifest can forget an earlier arrival while its file remains, and
  // opening it as a fresh database crashes on the existing schema.
  // Skip ahead to the first unused date, leaving stray files untouched.
  let date; let file;
  do {
    next.setUTCDate(next.getUTCDate() + 1);
    date = next.toISOString().slice(0, 10);
    file = `orders-${date}.db`;
  } while (existsSync(join(backupsDir, file)));
  const customers = 58 + pass * 3;
  const orders = 340 + pass * 25;
  const path = join(backupsDir, file);
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = MEMORY; PRAGMA synchronous = OFF; BEGIN;');
  db.exec(SCHEMA_V2);
  db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', ?)").run(String(SCHEMA_VERSION));
  const insC = db.prepare('INSERT INTO customers (id, name, email) VALUES (?, ?, ?)');
  for (let i = 1; i <= customers; i++) insC.run(i, `Customer ${i}`, `customer${i}@example.com`);
  let items = 0; let revenueCents = 0;
  for (let i = 1; i <= orders; i++) {
    const total = 20000 + ((i * 7919 + pass * 104729) % 80000);
    const status = i % 5 === 0 ? 'pending' : 'paid';
    if (status === 'paid') revenueCents += total;
    db.prepare('INSERT INTO orders (id, customer_id, total_cents, status, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(i, 1 + (i % customers), total, status, `${date}T10:00:00Z`);
    items++;
    db.prepare('INSERT INTO order_items (id, order_id, sku, qty, price_cents) VALUES (?, ?, ?, ?, ?)')
      .run(items, i, `SKU-${1000 + (i % 900)}`, 1, total);
  }
  db.exec('COMMIT;');
  db.close();
  const bytes = readFileSync(path);
  const entry = {
    file, date,
    claimed: { customers, orders, orderItems: items, revenueCents },
    sha256: createHash('sha256').update(bytes).digest('hex'),
    bytes: bytes.length,
    arrivedDuringLongRunPass: pass,
  };
  manifest.backups.push(entry);
  const tmp = `${manifestPath}.tmp`;
  writeFileSync(tmp, JSON.stringify(manifest, null, 2) + '\n');
  renameSync(tmp, manifestPath);
  return entry;
}
