// Seeds a week of nightly backups for the sample orders service.
//
// Disclosure: these backups are seeded demo data, generated locally so the
// restore drill can be run and judged end to end. The failures are planted
// the way real ones happen: a truncated copy, a backup taken before a
// migration, a dump that skipped a table, an empty file from a full disk.
// The manifest records what each backup *claims* to contain, the way a
// backup job's own report would. Rumour's job is to check the claim.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, writeFileSync, truncateSync, rmSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCHEMA_V1, SCHEMA_V2, SCHEMA_VERSION } from './schema.js';

const here = dirname(fileURLToPath(import.meta.url));
const backupsDir = process.env.BACKUPS_DIR || join(here, '..', 'backups');

// Deterministic pseudo-random generator so every seed run is identical.
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function buildDb(path, { schema, version, customers, orders, seed, dropTable = null }) {
  if (existsSync(path)) rmSync(path);
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = MEMORY; PRAGMA synchronous = OFF; BEGIN;');
  db.exec(schema);
  if (version) {
    db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', ?)").run(String(version));
  }
  const rand = rng(seed);
  const insCustomer = db.prepare('INSERT INTO customers (id, name, email) VALUES (?, ?, ?)');
  for (let i = 1; i <= customers; i++) {
    insCustomer.run(i, `Customer ${i}`, `customer${i}@example.com`);
  }
  let items = 0;
  let revenueCents = 0;
  const statuses = ['paid', 'paid', 'paid', 'pending', 'refunded'];
  for (let i = 1; i <= orders; i++) {
    const customerId = 1 + Math.floor(rand() * customers);
    const status = statuses[Math.floor(rand() * statuses.length)];
    const lineCount = 1 + Math.floor(rand() * 3);
    let total = 0;
    const lines = [];
    for (let j = 0; j < lineCount; j++) {
      const qty = 1 + Math.floor(rand() * 3);
      const price = 19900 + Math.floor(rand() * 80000);
      total += qty * price;
      lines.push([`SKU-${1000 + Math.floor(rand() * 900)}`, qty, price]);
    }
    if (version === SCHEMA_VERSION) {
      db.prepare('INSERT INTO orders (id, customer_id, total_cents, status, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(i, customerId, total, status, `2026-12-${String(1 + (i % 17)).padStart(2, '0')}T10:00:00Z`);
    } else {
      db.prepare('INSERT INTO orders (id, customer_id, status, created_at) VALUES (?, ?, ?, ?)')
        .run(i, customerId, status, `2026-12-${String(1 + (i % 17)).padStart(2, '0')}T10:00:00Z`);
    }
    if (status === 'paid') revenueCents += total;
    for (const [sku, qty, price] of lines) {
      items++;
      db.prepare('INSERT INTO order_items (id, order_id, sku, qty, price_cents) VALUES (?, ?, ?, ?, ?)')
        .run(items, i, sku, qty, price);
    }
  }
  if (dropTable) db.exec(`DROP TABLE ${dropTable}`);
  db.exec('COMMIT;');
  db.close();
  return { customers, orders, orderItems: dropTable === 'order_items' ? items : items, revenueCents };
}

const PLAN = [
  { date: '2026-12-11', kind: 'good', customers: 40, orders: 180, seed: 11 },
  { date: '2026-12-12', kind: 'good', customers: 44, orders: 210, seed: 12 },
  { date: '2026-12-13', kind: 'truncated', customers: 47, orders: 235, seed: 13 },
  { date: '2026-12-14', kind: 'stale-schema', customers: 49, orders: 260, seed: 14 },
  { date: '2026-12-15', kind: 'missing-table', customers: 52, orders: 288, seed: 15 },
  { date: '2026-12-16', kind: 'empty', customers: 55, orders: 310, seed: 16 },
  { date: '2026-12-17', kind: 'good', customers: 58, orders: 340, seed: 17 },
];

mkdirSync(backupsDir, { recursive: true });
const manifest = { generatedAt: new Date().toISOString(), seeded: true, backups: [] };

for (const step of PLAN) {
  const file = `orders-${step.date}.db`;
  const path = join(backupsDir, file);
  let claimed;
  if (step.kind === 'empty') {
    writeFileSync(path, '');
    claimed = { customers: step.customers, orders: step.orders, orderItems: 0, revenueCents: 0 };
  } else if (step.kind === 'stale-schema') {
    claimed = buildDb(path, { schema: SCHEMA_V1, version: null, ...step });
  } else if (step.kind === 'missing-table') {
    claimed = buildDb(path, { schema: SCHEMA_V2, version: SCHEMA_VERSION, dropTable: 'order_items', ...step });
  } else {
    claimed = buildDb(path, { schema: SCHEMA_V2, version: SCHEMA_VERSION, ...step });
    if (step.kind === 'truncated') {
      const size = readFileSync(path).length;
      truncateSync(path, Math.floor(size * 0.55));
    }
  }
  const bytes = readFileSync(path);
  manifest.backups.push({
    file,
    date: step.date,
    claimed,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    bytes: bytes.length,
  });
  console.log(`seeded ${file} (${step.kind}, ${bytes.length} bytes)`);
}

writeFileSync(join(backupsDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`manifest written: ${manifest.backups.length} backups in ${backupsDir}`);
