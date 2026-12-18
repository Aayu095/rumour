// Sample orders API. This stands in for "your app": the thing that has to
// boot on a restored backup before anyone may call that backup good.
//
// Boot contract (what Rumour checks):
//   GET /health        -> { ok: true, schemaVersion }
//   GET /orders/count  -> { orders, customers, orderItems, revenueCents }
//   GET /orders?limit= -> recent orders joined with customer names
//
// The app refuses to boot on a database whose schema is older than it
// expects, mirroring a real service that shipped a migration.
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { SCHEMA_VERSION } from './schema.js';

const dbPath = process.env.DB_PATH;
const port = Number(process.env.PORT || 0);
if (!dbPath) {
  console.error('DB_PATH is required');
  process.exit(2);
}

let db;
try {
  db = new DatabaseSync(dbPath, { readOnly: true });
  const row = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get();
  const found = row ? Number(row.value) : null;
  if (found !== SCHEMA_VERSION) {
    console.error(`schema mismatch: app expects v${SCHEMA_VERSION}, database is ${found ?? 'unknown'}`);
    process.exit(3);
  }
} catch (err) {
  console.error(`database open failed: ${err.message}`);
  process.exit(3);
}

function counts() {
  const one = (sql) => db.prepare(sql).get().n;
  return {
    customers: one('SELECT COUNT(*) AS n FROM customers'),
    orders: one('SELECT COUNT(*) AS n FROM orders'),
    orderItems: one('SELECT COUNT(*) AS n FROM order_items'),
    revenueCents: one("SELECT COALESCE(SUM(total_cents),0) AS n FROM orders WHERE status = 'paid'"),
  };
}

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const json = (code, body) => {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  try {
    if (url.pathname === '/health') return json(200, { ok: true, schemaVersion: SCHEMA_VERSION });
    if (url.pathname === '/orders/count') return json(200, counts());
    if (url.pathname === '/orders') {
      const limit = Math.min(Math.max(Number(url.searchParams.get('limit') || 5), 1), 50);
      const rows = db.prepare(
        `SELECT o.id, c.name AS customer, o.total_cents AS totalCents, o.status, o.created_at AS createdAt
         FROM orders o JOIN customers c ON c.id = o.customer_id
         ORDER BY o.id DESC LIMIT ?`,
      ).all(limit);
      return json(200, { orders: rows });
    }
    return json(404, { error: 'not found' });
  } catch (err) {
    return json(500, { error: err.message });
  }
});

server.listen(port, '127.0.0.1', () => {
  // Machine-readable ready line; Rumour waits for exactly this.
  console.log(`READY ${server.address().port}`);
});
