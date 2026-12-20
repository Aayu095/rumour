import { manifestEntries, sendJson } from './_lib.js';

export default function handler(req, res) {
  sendJson(res, 200, {
    crew: [
      { name: 'Scout', job: 'Lists backups and queues one drill per backup. Never skips one because it looks fine.' },
      { name: 'Verifier', job: 'Restores each backup in a sandbox, boots the real app on it, reconciles counts. Refuses to call a backup good unless the app boots.' },
      { name: 'Reporter', job: 'Writes the morning report, names every refusal, opens repair proposals. Nothing auto-merges.' },
    ],
    guardrail: 'Rumour refuses to call a backup good unless the app boots on it and the counts reconcile.',
    queued: manifestEntries().length,
    proof: {
      longRun: '8 hourly passes, 132 verifications, 100 proved, 32 refused, 132 Omega receipts, 6h 55m (19 Dec 2026)',
      load: 'not measured, not claimed',
    },
  });
}
