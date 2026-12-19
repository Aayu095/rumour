// Tamper-evident audit log: each entry hash-chains to the previous one,
// so editing or deleting a verdict breaks verification. This is how a
// team can trust last night's report without trusting the machine.
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync, existsSync } from 'node:fs';

const hash = (s) => createHash('sha256').update(s).digest('hex');
export function auditEntry(prevHash, event) {
  const body = { at: new Date().toISOString(), prevHash: prevHash || 'GENESIS', ...event };
  return { ...body, hash: hash(JSON.stringify(body)) };
}
export function appendAudit(path, event) {
  let prev = 'GENESIS';
  if (existsSync(path)) {
    const lines = readFileSync(path, 'utf8').trim().split('\n').filter(Boolean);
    if (lines.length) prev = JSON.parse(lines.at(-1)).hash;
  }
  const entry = auditEntry(prev, event);
  appendFileSync(path, JSON.stringify(entry) + '\n');
  return entry;
}
export function verifyAudit(path) {
  if (!existsSync(path)) return { ok: false, entries: 0, error: 'audit log missing' };
  const lines = readFileSync(path, 'utf8').trim().split('\n').filter(Boolean);
  let prev = 'GENESIS';
  for (let i = 0; i < lines.length; i++) {
    const e = JSON.parse(lines[i]);
    const { hash: h, ...body } = e;
    if (body.prevHash !== prev) return { ok: false, entries: lines.length, error: `chain broken at entry ${i + 1}` };
    if (hash(JSON.stringify(body)) !== h) return { ok: false, entries: lines.length, error: `entry ${i + 1} was modified` };
    prev = h;
  }
  return { ok: true, entries: lines.length };
}
