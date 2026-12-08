// Local API server (port 8787) for development against the Firebase emulators. Not deployed.
import http from 'node:http';
import { devApp, outbox } from './harness.mjs';

const app = devApp();
const PORT = Number(process.env.API_PORT || 8787);

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname === '/__dev/outbox') {
    const phone = url.searchParams.get('phone');
    const items = outbox.filter(o => !phone || o.phone10 === phone || o.email === phone);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    return res.end(JSON.stringify(items.slice(-10)));
  }
  if (url.pathname === '/__dev/cron') {
    await app.scheduled();
    res.writeHead(200, { 'Access-Control-Allow-Origin': '*' });
    return res.end('ok');
  }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const request = new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body });
  const r = await app.fetch(request);
  const headers = Object.fromEntries(r.headers.entries());
  res.writeHead(r.status, headers);
  res.end(Buffer.from(await r.arrayBuffer()));
}).listen(PORT, () => console.log(`Sri Sai dev API on http://127.0.0.1:${PORT}`));
