// Stream server.
//   • serves the 3D page in public/
//   • POST /api/request {name, by}   ← n8n (or anything) sends one viewer message here
//   • Twitch / YouTube chat readers   ← messages starting with the chat prefix (default !build)
//   • WS   /ws                        → the page receives {type:'request', name, by} and builds it
// No AI yet: the page only knows its built-in models (public/models.js) and says so for anything else.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const PORT = Number(process.env.PORT || 8140);
const HOST = process.env.HOST || '127.0.0.1';              // keep local; expose via a tunnel/n8n on the same machine
const TOKEN = process.env.REQUEST_TOKEN || '';              // optional shared secret for POST /api/request
const COOLDOWN_MS = Number(process.env.USER_COOLDOWN_S ?? 20) * 1000;
const PREFIX = process.env.CHAT_PREFIX ?? '!build';
const PUBLIC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };

const clients = new Set();
const send = (msg) => { const s = JSON.stringify(msg); for (const c of clients) if (c.readyState === 1) c.send(s); };

async function serveStatic(res, url) {
  let p = decodeURIComponent(url.pathname); if (p === '/') p = '/index.html';
  const file = path.join(PUBLIC, p);
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(404); return res.end('not found'); }
  try {
    const buf = await fs.readFile(file);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  } catch { res.writeHead(404); res.end('not found'); }
}

/** Shared by POST /api/request and the chat readers: sanitising and a per-user cooldown, then on to the page. */
const lastByUser = new Map();
function accept(rawName, rawBy, { local = false } = {}) {
  const name = String(rawName ?? '').replace(/\s+/g, ' ').trim().slice(0, 60), by = String(rawBy ?? 'chat').replace(/[^\w .\-@]/g, '').slice(0, 24).trim() || 'chat';
  if (name.length < 2) return { status: 400, body: { error: 'name required' } };
  const now = Date.now(), last = lastByUser.get(by) || 0;
  if (COOLDOWN_MS && !local && now - last < COOLDOWN_MS) return { status: 429, body: { error: 'cooldown', retry_in_s: Math.ceil((COOLDOWN_MS - (now - last)) / 1000) } };
  lastByUser.set(by, now);
  send({ type: 'request', name, by });
  return { status: 202, body: { status: 'accepted' } };
}

function body(req, max = 4096) {
  return new Promise((resolve, reject) => { let n = 0; const ch = []; req.on('data', (d) => { n += d.length; if (n > max) { reject(new Error('too large')); req.destroy(); } else ch.push(d); }); req.on('end', () => resolve(Buffer.concat(ch).toString('utf8'))); req.on('error', reject); });
}
const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(obj)); };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type,x-token', 'Access-Control-Allow-Methods': 'GET,POST' }); return res.end(); }
  if (url.pathname === '/api/health') return json(res, 200, { ok: true, clients: clients.size });
  if (url.pathname === '/api/request' && req.method === 'POST') {
    if (TOKEN && req.headers['x-token'] !== TOKEN) return json(res, 401, { error: 'bad token' });
    let d; try { d = JSON.parse(await body(req)); } catch { return json(res, 400, { error: 'bad json' }); }
    const r = accept(d.name, d.by, { local: true });
    return json(res, r.status, r.body);
  }
  if (req.method === 'GET') return serveStatic(res, url);
  res.writeHead(405); res.end();
});

const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
  if (new URL(req.url, 'http://x').pathname !== '/ws') return socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => {
    clients.add(ws); ws.on('close', () => clients.delete(ws)); ws.on('error', () => {});
    ws.send(JSON.stringify({ type: 'hello', prefix: PREFIX }));
  });
});

await new Promise((r) => server.listen(PORT, HOST, r));
console.log(`Brick builder on http://${HOST}:${PORT}  (add ?dev for test controls)`);

if (process.env.YOUTUBE_VIDEO_ID && process.env.YOUTUBE_API_KEY) {
  const { startYouTubeChat } = await import('./youtube.js');
  startYouTubeChat({
    videoId: process.env.YOUTUBE_VIDEO_ID.trim(), apiKey: process.env.YOUTUBE_API_KEY.trim(), prefix: PREFIX,
    pollMs: Number(process.env.CHAT_POLL_MS || 15000), skipBacklog: process.env.CHAT_REPLAY !== '1',
    submit: (text, by) => { const r = accept(text, by); console.log(`[youtube] ${by}: ${text.slice(0, 40)} -> ${r.status}`); },
  });
  console.log(`youtube chat: video ${process.env.YOUTUBE_VIDEO_ID.trim()}, requests start with "${PREFIX}"`);
}
if (process.env.TWITCH_CHANNEL) {
  const { startTwitchChat } = await import('./twitch.js');
  startTwitchChat({
    channel: process.env.TWITCH_CHANNEL, prefix: PREFIX,
    submit: (text, by) => { const r = accept(text, by); console.log(`[twitch] ${by}: ${text.slice(0, 40)} -> ${r.status}`); },
  });
  console.log(`twitch chat: #${process.env.TWITCH_CHANNEL.replace(/^#/, '')}, requests start with "${PREFIX}"`);
}
if (!process.env.TWITCH_CHANNEL && !(process.env.YOUTUBE_VIDEO_ID && process.env.YOUTUBE_API_KEY)) console.log('chat: off (set TWITCH_CHANNEL in .env to read Twitch chat). You can still use ?dev or POST /api/request.');
