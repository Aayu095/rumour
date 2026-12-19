// Morning-report analytics: trend, restore time, RPO, grouped refusals.
// RPO estimate = age of the newest backup that actually proved good:
// if production died now, that is how much data you would lose.
export function analyse({ results = [], passes = [], now = Date.now() } = {}) {
  const passed = results.filter((r) => r.verdict === 'PASS');
  const failed = results.filter((r) => r.verdict === 'FAIL');
  const refusalsByCode = {};
  for (const r of failed) refusalsByCode[r.code] = (refusalsByCode[r.code] || 0) + 1;
  const restoreMs = results.map((r) => r.ms).filter((n) => typeof n === 'number');
  const dateOf = (r) => {
    const m = String(r.file).match(/(\d{4}-\d{2}-\d{2})/);
    return m ? Date.parse(m[1] + 'T00:00:00Z') : null;
  };
  const goodDates = passed.map(dateOf).filter(Boolean).sort((a, b) => a - b);
  const newestGood = goodDates.at(-1) || null;
  const trend = passes.filter((p) => p.finishedAt).map((p) => {
    const rs = Object.values(p.results || {});
    return { pass: p.pass, checked: rs.length,
      passed: rs.filter((r) => r.verdict === 'PASS').length,
      failed: rs.filter((r) => r.verdict === 'FAIL').length };
  });
  return {
    trend,
    restoreMs: restoreMs.length ? {
      fastest: Math.min(...restoreMs), slowest: Math.max(...restoreMs),
      average: Math.round(restoreMs.reduce((a, b) => a + b, 0) / restoreMs.length),
    } : null,
    oldestGoodBackupAgeDays: goodDates.length ? Math.floor((now - goodDates[0]) / 86_400_000) : null,
    rpoHours: newestGood ? Math.round(((now - newestGood) / 3_600_000) * 10) / 10 : null,
    refusalsByCode,
    verdict: failed.length === 0 ? 'every backup proved good'
      : passed.length === 0 ? 'no backup proved good — restore path is broken'
      : `${failed.length} backup(s) refused; newest good backup is the recovery point`,
  };
}
export function renderAnalytics(a) {
  const lines = ['', '## Depth', ''];
  if (a.trend.length) lines.push(`- Trend: ${a.trend.map((t) => `pass ${t.pass}: ${t.passed}/${t.checked} good`).join(' · ')}`);
  if (a.restoreMs) lines.push(`- Time to restore+boot: fastest ${a.restoreMs.fastest}ms, average ${a.restoreMs.average}ms, slowest ${a.restoreMs.slowest}ms`);
  if (a.rpoHours !== null) lines.push(`- Recovery point (RPO estimate): newest proved-good backup is ${a.rpoHours}h old`);
  if (a.oldestGoodBackupAgeDays !== null) lines.push(`- Oldest proved-good backup: ${a.oldestGoodBackupAgeDays} day(s) old`);
  const codes = Object.entries(a.refusalsByCode);
  if (codes.length) lines.push(`- Refusals grouped: ${codes.map(([c, n]) => `${c} ×${n}`).join(', ')}`);
  lines.push(`- Verdict: ${a.verdict}`);
  return lines.join('\n');
}
