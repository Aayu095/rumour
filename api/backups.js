import { manifestEntries, publicEntry, sendJson } from './_lib.js';

export default function handler(req, res) {
  sendJson(res, 200, {
    seeded: true,
    note: 'Seeded sample backups shipped with the repo. A real team drills its own backups with the CLI on its own machine.',
    backups: manifestEntries().map(publicEntry),
  });
}
