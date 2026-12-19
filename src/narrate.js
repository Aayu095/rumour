// Reporter narration: one plain paragraph summarising the night, for
// the human who reads the morning report. Gemini writes the words
// when configured; the verdicts it describes are already final and
// deterministic. The model never decides pass or fail, never sees a
// backup, and its paragraph is labelled with its source. When Gemini
// is unavailable for any reason, a template paragraph says the same
// counts — the report never waits on a model.
import { execFile } from 'node:child_process';

export function templateNarration(report) {
  const { checked, passed, failed, latestBackup } = report.summary;
  const latest = latestBackup ? ` The latest backup, ${latestBackup.file}, ${latestBackup.verdict === 'PASS' ? 'proved good' : 'was refused'}.` : '';
  const failures = report.results.filter((r) => r.verdict === 'FAIL')
    .map((r) => `${r.file} (${r.reason})`).join(', ');
  return `Overnight the crew drilled ${checked} backups: ${passed} proved good by booting the app on the restored copy, ${failed} refused.${latest}`
    + (failures ? ` Refused: ${failures}.` : ' Nothing was refused.')
    + ' Load was not measured and is not claimed.';
}

export function narrationPrompt(report) {
  const facts = {
    checked: report.summary.checked,
    passed: report.summary.passed,
    failed: report.summary.failed,
    latestBackup: report.summary.latestBackup,
    failures: report.results.filter((r) => r.verdict === 'FAIL')
      .map((r) => ({ file: r.file, reason: r.reason })),
    resumedFromCheckpoint: report.resumedFromCheckpoint,
  };
  return [
    'Write one short paragraph (60-90 words) for the morning report of Rumour, an overnight backup restore-drill agent.',
    'Use only these facts; invent nothing. A backup counts as good only because the app booted on the restored copy and counts reconciled.',
    'Name every refused backup with its reason. Say plainly that load was not measured. No hype, no emoji, no markdown.',
    `Facts: ${JSON.stringify(facts)}`,
  ].join('\n');
}

function runHelper(argv, prompt, timeoutMs) {
  return new Promise((resolvePromise, reject) => {
    const child = execFile(argv[0], argv.slice(1), { timeout: timeoutMs }, (err, stdout) => {
      if (err) reject(err);
      else resolvePromise(String(stdout).trim());
    });
    child.stdin.end(prompt);
  });
}

async function viaApi({ model, apiKey, prompt, fetchImpl, timeoutMs }) {
  const res = await fetchImpl(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
      signal: AbortSignal.timeout(timeoutMs),
    },
  );
  if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
  const data = await res.json();
  return data.candidates[0].content.parts[0].text.trim();
}

// Returns { text, source: 'gemini' | 'template', model? }.
// Config: narration.enabled turns it on; narration.helper (argv) is a
// command that reads a prompt on stdin and prints generated text
// (e.g. a credential-surrogate helper, so no raw key exists here);
// otherwise narration.apiKeyEnv names the env var holding the key.
export async function narrate(report, config, { fetchImpl = fetch, env = process.env } = {}) {
  const cfg = config?.narration || {};
  const fallback = { text: templateNarration(report), source: 'template' };
  if (!cfg.enabled) return fallback;
  const model = cfg.model || 'gemini-2.5-flash';
  const timeoutMs = cfg.timeoutMs || 30_000;
  const prompt = narrationPrompt(report);
  try {
    let text;
    if (Array.isArray(cfg.helper) && cfg.helper.length) {
      text = await runHelper(cfg.helper, prompt, timeoutMs);
    } else if (env[cfg.apiKeyEnv || 'GEMINI_API_KEY']) {
      text = await viaApi({ model, apiKey: env[cfg.apiKeyEnv || 'GEMINI_API_KEY'], prompt, fetchImpl, timeoutMs });
    } else {
      return fallback;
    }
    if (!text) return fallback;
    return { text, source: 'gemini', model };
  } catch {
    return fallback;
  }
}
