import { analyse, renderAnalytics } from './analytics.js';
// Morning report: what the night crew proved, and what it refused to claim.
export function buildReport({ results, startedAt, finishedAt, resumed, passes = [], caps = null }) {
  const passed = results.filter((r) => r.verdict === 'PASS');
  const failed = results.filter((r) => r.verdict === 'FAIL');
  const latest = results[results.length - 1];
  return {
    generatedAt: finishedAt,
    startedAt,
    resumedFromCheckpoint: Boolean(resumed),
    summary: {
      checked: results.length,
      passed: passed.length,
      failed: failed.length,
      latestBackup: latest ? { file: latest.file, verdict: latest.verdict } : null,
    },
    results,
    caps,
    analytics: analyse({ results, passes }),
    honesty: [
      'A backup is called good only when the app boots on the restored copy and counts reconcile with the manifest.',
      'This is a restore test, not a load test. Load behaviour was not measured and is not claimed.',
      'Source backups were read only; restores happened on copies in isolated sandboxes.',
    ],
  };
}

export function renderMarkdown(report) {
  const { summary, results } = report;
  const lines = [];
  lines.push('# Rumour — morning report');
  lines.push('');
  lines.push('> Your backup is a rumour until it boots.');
  lines.push('');
  lines.push(`Checked **${summary.checked}** backups overnight: **${summary.passed} proved good**, **${summary.failed} refused**.`);
  if (summary.latestBackup) {
    lines.push(`Latest backup \`${summary.latestBackup.file}\`: **${summary.latestBackup.verdict}**.`);
  }
  if (report.narration?.text) {
    lines.push('');
    lines.push(report.narration.text);
    lines.push('');
    lines.push(`_Narration: ${report.narration.source === 'gemini' ? `Gemini (${report.narration.model}) summarising final verdicts; verdicts are deterministic and never model-decided` : 'template (Gemini narration unavailable or disabled)'}_`);
  }
  if (report.resumedFromCheckpoint) {
    lines.push('This run resumed from a checkpoint after an interruption; finished backups were not rechecked.');
  }
  lines.push('');
  lines.push('| Backup | Verdict | Why |');
  lines.push('| --- | --- | --- |');
  for (const r of results) {
    const why = r.detail ? `${r.reason} (${r.detail})` : r.reason;
    lines.push(`| \`${r.file}\` | ${r.verdict === 'PASS' ? 'PASS' : '**FAIL**'} | ${why} |`);
  }
  if (report.caps) lines.push('', `Caps: ${report.caps.usedVerifications}/${report.caps.maxVerifications} verifications used, wall-clock budget ${report.caps.maxMinutes} min.`);
  if (report.audit) lines.push(`Audit chain: ${report.audit.ok ? `verified, ${report.audit.entries} entries` : 'BROKEN — do not trust this report'}.`);
  if (report.repairs?.length) {
    lines.push('', '## Repair proposals (nothing auto-merged)', '');
    for (const r of report.repairs)
      lines.push(`- \`${r.file}\`: ${r.ready ? 'READY — SonarQube gate passes' : `not ready (${r.blockedBy})`}`);
  }
  lines.push('');
  if (report.analytics) lines.push(renderAnalytics(report.analytics));
  lines.push('');
  lines.push('## What this does not claim');
  lines.push('');
  for (const note of report.honesty) lines.push(`- ${note}`);
  lines.push('');
  lines.push(`Run started ${report.startedAt}, report generated ${report.generatedAt}.`);
  lines.push('');
  return lines.join('\n');
}
