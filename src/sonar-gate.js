// CLI: check the SonarQube quality gate from rumour.config.json.
//   node src/sonar-gate.js [--config rumour.config.json]
// Exit 0 only when the gate passes. Unconfigured exits 2, honestly.
import { loadConfig } from './config.js';
import { checkQualityGate } from './sonar.js';

const i = process.argv.indexOf('--config');
const cfg = loadConfig(i >= 0 ? process.argv[i + 1] : undefined);
const gate = await checkQualityGate({ sonar: cfg.sonar });
console.log(`SonarQube quality gate: ${gate.status} — ${gate.detail}`);
process.exit(gate.ok ? 0 : gate.configured ? 1 : 2);
