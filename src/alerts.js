// Morning-report alert: POST the report summary to a webhook
// (Slack/Discord/Teams incoming-webhook shape: { text }). The URL is a
// secret and comes from the environment variable named in config
// (alerts.webhookEnv); it is never logged or written to the report.
export function alertPayload(report) {
  const s = report.summary;
  const failed = report.results.filter((r) => r.verdict === 'FAIL');
  const lines = [
    `Rumour morning report: ${s.passed} proved good, ${s.failed} refused, of ${s.checked} checked.`,
    ...failed.map((r) => `REFUSED ${r.file} — ${r.reason}${r.detail ? ` (${r.detail})` : ''}`),
    'Your backup is a rumour until it boots. Restore test only; load was not measured.',
  ];
  return { text: lines.join('\n'), summary: s, generatedAt: report.generatedAt };
}

export async function sendMorningAlert({ report, config = {}, webhookUrl = null, fetchImpl = fetch, env = process.env }) {
  const url = webhookUrl || env[config.alerts?.webhookEnv || 'RUMOUR_WEBHOOK_URL'] || null;
  if (!url) return { attempted: false, ok: false, detail: 'no webhook configured' };
  if (config.alerts?.onFailureOnly && report.summary.failed === 0)
    return { attempted: false, ok: true, detail: 'onFailureOnly and nothing was refused' };
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(alertPayload(report)),
      signal: AbortSignal.timeout(10_000),
    });
    return { attempted: true, ok: res.ok, detail: res.ok ? 'webhook accepted the morning report' : `webhook returned ${res.status}` };
  } catch (err) {
    return { attempted: true, ok: false, detail: `webhook failed: ${err.message}` };
  }
}
