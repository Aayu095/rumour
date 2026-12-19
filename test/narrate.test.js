import { test } from 'node:test';
import assert from 'node:assert/strict';
import { narrate, templateNarration, narrationPrompt } from '../src/narrate.js';
import { mergeConfig, validateConfig } from '../src/config.js';
import { renderMarkdown } from '../src/report.js';

const report = {
  summary: { checked: 3, passed: 2, failed: 1, latestBackup: { file: 'c.db', verdict: 'PASS' } },
  results: [
    { file: 'a.db', verdict: 'PASS', reason: 'app booted, counts reconcile' },
    { file: 'b.db', verdict: 'FAIL', reason: 'stale schema' },
    { file: 'c.db', verdict: 'PASS', reason: 'app booted, counts reconcile' },
  ],
  resumedFromCheckpoint: false,
  honesty: [],
};

test('narration disabled or unconfigured falls back to template with real counts', async () => {
  const off = await narrate(report, mergeConfig({}));
  assert.equal(off.source, 'template');
  assert.match(off.text, /drilled 3 backups: 2 proved good.*1 refused/);
  assert.match(off.text, /b\.db \(stale schema\)/);
  const noKey = await narrate(report, mergeConfig({ narration: { enabled: true } }), { env: {} });
  assert.equal(noKey.source, 'template');
});

test('Gemini narration via API key env summarises final verdicts', async () => {
  let seen = null;
  const fetchImpl = async (url, opts) => {
    seen = { url, key: opts.headers['x-goog-api-key'], body: JSON.parse(opts.body) };
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'Two proved good, one refused.' }] } }] }) };
  };
  const out = await narrate(report, mergeConfig({ narration: { enabled: true } }),
    { fetchImpl, env: { GEMINI_API_KEY: 'test-key' } });
  assert.equal(out.source, 'gemini');
  assert.equal(out.model, 'gemini-2.5-flash');
  assert.match(seen.url, /gemini-2\.5-flash:generateContent/);
  assert.match(seen.body.contents[0].parts[0].text, /"failed":1/);
});

test('Gemini failure falls back to template, report never waits on a model', async () => {
  const fetchImpl = async () => ({ ok: false, status: 503, json: async () => ({}) });
  const out = await narrate(report, mergeConfig({ narration: { enabled: true } }),
    { fetchImpl, env: { GEMINI_API_KEY: 'test-key' } });
  assert.equal(out.source, 'template');
  assert.equal(out.text, templateNarration(report));
});

test('narration helper command route needs no raw key', async () => {
  const cfg = mergeConfig({ narration: { enabled: true, helper: [process.execPath, '-e', 'process.stdin.resume();process.stdin.on("end",()=>console.log("helper paragraph"))'] } });
  const out = await narrate(report, cfg, { env: {} });
  assert.equal(out.source, 'gemini');
  assert.equal(out.text, 'helper paragraph');
});

test('narration config validation refuses unsafe values', () => {
  assert.ok(validateConfig({ narration: { helper: 'rm -rf' } }).length);
  assert.ok(validateConfig({ narration: { apiKeyEnv: 'not env!' } }).length);
  assert.ok(validateConfig({ narration: { bogus: 1 } }).length);
  assert.equal(validateConfig({ narration: { enabled: true, model: 'gemini-2.5-flash' } }).length, 0);
});

test('prompt carries facts only and forbids deciding; markdown labels source', () => {
  assert.match(narrationPrompt(report), /invent nothing/);
  const md = renderMarkdown({ ...report, narration: { text: 'Para.', source: 'gemini', model: 'gemini-2.5-flash' },
    generatedAt: 'x', startedAt: 'y', analytics: null });
  assert.match(md, /Para\./);
  assert.match(md, /verdicts are deterministic and never model-decided/);
});
