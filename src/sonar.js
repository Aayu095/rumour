// SonarQube quality gate check. The gate is a hard wall in Rumour's
// repair loop: a proposal is only marked ready when the gate passes.
// Unconfigured is reported honestly, never as a pass. The token comes
// from the environment variable named in config (sonar.tokenEnv) and
// is never logged.
export async function checkQualityGate({ sonar = {}, fetchImpl = fetch, env = process.env } = {}) {
  const host = (sonar.host || 'https://sonarcloud.io').replace(/\/$/, '');
  const projectKey = sonar.projectKey || null;
  const branch = sonar.branch || 'main';
  if (!projectKey) {
    return { configured: false, ok: false, status: 'UNCONFIGURED',
      detail: 'SonarQube project not configured (set sonar.projectKey after importing the repo into SonarQube Cloud)' };
  }
  const token = env[sonar.tokenEnv || 'SONAR_TOKEN'] || '';
  const url = `${host}/api/qualitygates/project_status?projectKey=${encodeURIComponent(projectKey)}&branch=${encodeURIComponent(branch)}`;
  try {
    const res = await fetchImpl(url, {
      headers: token ? { authorization: `Basic ${Buffer.from(`${token}:`).toString('base64')}` } : {},
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return { configured: true, ok: false, status: 'ERROR', detail: `SonarQube API returned ${res.status}` };
    const body = await res.json();
    const status = body?.projectStatus?.status || 'UNKNOWN';
    return { configured: true, ok: status === 'OK', status,
      detail: status === 'OK' ? `quality gate passes on ${branch}` : `quality gate status is ${status} on ${branch}`,
      conditions: body?.projectStatus?.conditions || [] };
  } catch (err) {
    return { configured: true, ok: false, status: 'ERROR', detail: `SonarQube check failed: ${err.message}` };
  }
}
