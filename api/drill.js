import { runDrill, sendJson } from './_lib.js';

export default async function handler(req, res) {
  let file = null;
  try {
    const url = new URL(req.url, 'http://localhost');
    file = url.searchParams.get('file');
    if (!file && req.method === 'POST') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      if (chunks.length) file = JSON.parse(Buffer.concat(chunks).toString('utf8')).file;
    }
  } catch { /* fall through to 400 */ }
  if (!file) return sendJson(res, 400, { error: 'file is required' });
  try {
    sendJson(res, 200, await runDrill(file));
  } catch (err) {
    sendJson(res, err.status || 500, { error: err.message });
  }
}
