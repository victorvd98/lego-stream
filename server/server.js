// Stream server.
//   • serves the 3D page in public/
//   • POST /api/request {name, by}   ← n8n (or anything) sends one viewer message here
//   • Twitch / YouTube chat readers   ← messages starting with the chat prefix (default !build)
//   • WS   /ws                        → the page receives {type:'build'|'status'|'rejected', ...}
// Pipeline per request: built-in model? → cache → guard (cheap model) → agent designs it → cache → page builds it.
import http from 'node:http';
import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { findModel, fromLayers } from '../public/models.js';

const PORT = Number(process.env.PORT || 8140);
const HOST = process.env.HOST || '127.0.0.1';              // keep local; expose via a tunnel/n8n on the same machine
const TOKEN = process.env.REQUEST_TOKEN || '';              // optional shared secret for POST /api/request
const COOLDOWN_MS = Number(process.env.USER_COOLDOWN_S ?? 20) * 1000;
const PREFIX = process.env.CHAT_PREFIX ?? '!build';
const MAX_PENDING = Number(process.env.MAX_PENDING || 10);
const MAX_BUILDS_PER_DAY = Number(process.env.MAX_BUILDS_PER_DAY || 0);   // 0 = unlimited; cached and built-in models always play
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(ROOT, 'public'), CACHE_DIR = path.join(ROOT, 'server', 'cache');
const LIBRARY_DIR = path.join(ROOT, 'library');   // pre-built designs (npm run library), committed with the repo
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };

// AI: on with a key (OpenAI or Anthropic) or MOCK_AI=1; without either, only the built-in and cached models play.
const MOCK = process.env.MOCK_AI === '1';
const AI = MOCK || !!(process.env.OPENAI_API_KEY || process.env.ANTHROPIC_API_KEY || process.env.LLM_PROVIDER);
const { mockGuard, mockAgent } = await import('./mock.js');
const runGuard = !AI ? null : MOCK ? mockGuard : (await import('./guard.js')).guard;
const runAgent = !AI ? null : MOCK ? mockAgent : (await import('./agent.js')).buildModel;

const clients = new Set();
let undelivered = [];                                       // builds finished while no page was connected
const send = (msg) => { const s = JSON.stringify(msg); for (const c of clients) if (c.readyState === 1) c.send(s); };
const deliver = (msg) => { if (clients.size) send(msg); else undelivered = [...undelivered, msg].slice(-20); };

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

// ── cache: one JSON file per canonical name; aliases map every wording the guard has seen to it ──
async function readCache(slug) {
  for (const dir of [CACHE_DIR, LIBRARY_DIR]) {   // this machine's own designs win over the shipped library
    try { const it = JSON.parse(await fs.readFile(path.join(dir, slug + '.json'), 'utf8')); return it.v === 2 ? it : { ...it, ops: fromLayers(it.ops) }; }   // v1 counted brick layers, v2 plates
    catch {}
  }
  return null;
}
async function writeCache(slug, item) { await fs.mkdir(CACHE_DIR, { recursive: true }); await fs.writeFile(path.join(CACHE_DIR, slug + '.json'), JSON.stringify(item)); }
const ALIAS_FILE = path.join(CACHE_DIR, '_aliases.json');
let aliases = {}; try { aliases = JSON.parse(readFileSync(ALIAS_FILE, 'utf8')); } catch {}
const rawSlug = (t) => t.toLowerCase().replace(/^\s*(?:a|an|the|some|my|one)\s+/, '').replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '');
const slugVariants = (slug) => { const v = [slug]; if (slug.endsWith('ies')) v.push(slug.slice(0, -3) + 'y'); else if (slug.endsWith('es')) v.push(slug.slice(0, -2)); if (slug.endsWith('s') && !slug.endsWith('ss')) v.push(slug.slice(0, -1)); return v; };
async function remember(raw, slug) { if (!raw || raw === slug || aliases[raw] === slug) return; aliases[raw] = slug; try { await fs.mkdir(CACHE_DIR, { recursive: true }); await fs.writeFile(ALIAS_FILE, JSON.stringify(aliases)); } catch {} }
async function findCached(raw) { for (const v of slugVariants(raw)) { const item = await readCache(aliases[v] || v); if (item) return item; } return null; }

// ── request pipeline ──
let pending = 0, busy = Promise.resolve(), buildsToday = 0, buildDay = '', spentToday = 0;
const today = () => new Date().toISOString().slice(0, 10);
const oneAtATime = (fn) => { const p = busy.then(fn, fn); busy = p.catch(() => {}); return p; };   // the agent designs one model at a time

async function handle(rawName, by) {
  const log = (...a) => console.log(`[${by}]`, ...a);
  const build = (name, ops) => deliver({ type: 'build', name, by, model: { ops } });
  try {
    const known = findModel(rawName);
    if (known) { log('built-in:', known.name); return build(known.name, known.model.ops); }
    const quick = /^[a-z][a-z \-]{1,38}[a-z]$/i.test(rawName) ? rawSlug(rawName) : '';
    const hit = quick && !MOCK ? await findCached(quick) : null;   // wording seen before: no AI call at all
    if (hit) { log('cache hit:', hit.name); return build(hit.name, hit.ops); }
    if (!AI) { log('no AI configured, skipping', JSON.stringify(rawName)); return send({ type: 'rejected', by, reason: `No model for "${rawName}" yet` }); }

    send({ type: 'status', by, text: 'Checking…' });
    const g = await runGuard(rawName);
    if (!g.allowed) { log('rejected:', g.reason); return send({ type: 'rejected', by, reason: g.reason }); }
    log('allowed:', g.name);
    const again = findModel(g.name) ? { name: findModel(g.name).name, ops: findModel(g.name).model.ops } : MOCK ? null : await readCache(g.slug);
    if (again) { if (quick) await remember(quick, g.slug); log('known after guard:', again.name); return build(again.name, again.ops); }

    if (buildDay !== today()) { buildDay = today(); buildsToday = 0; spentToday = 0; }
    if (MAX_BUILDS_PER_DAY && buildsToday >= MAX_BUILDS_PER_DAY) { log('daily build cap reached'); return send({ type: 'rejected', by, reason: "Today's budget for new models is used up - try something already built." }); }
    buildsToday++;
    const item = await oneAtATime(async () => {
      send({ type: 'status', by, text: `Designing ${g.name}…` });
      const t0 = Date.now(), it = await runAgent(g.name, (text) => send({ type: 'status', by, text }));
      spentToday += it.cost || 0;
      log(`designed in ${((Date.now() - t0) / 1000).toFixed(1)}s (${it.steps || '-'}), ${it.stats?.bricks ?? '?'} pieces, ~$${(it.cost || 0).toFixed(3)} [${it.tokens}] (today: ${buildsToday} new, ~$${spentToday.toFixed(2)})`);
      return it;
    });
    if (!MOCK) { await writeCache(g.slug, { v: 2, name: item.name, ops: item.ops }); if (quick) await remember(quick, g.slug); }
    build(item.name, item.ops);
  } catch (e) {
    console.error(`[${by}] failed:`, e?.status ? `${e.status} ${e.message}` : e);
    send({ type: 'rejected', by, reason: "Couldn't build that one - try something else." });
  } finally { pending--; }
}

/** Shared by POST /api/request and the chat readers: sanitising, queue cap and a per-user cooldown. */
const lastByUser = new Map();
function accept(rawName, rawBy, { local = false } = {}) {
  const name = String(rawName ?? '').replace(/\s+/g, ' ').trim().slice(0, 60), by = String(rawBy ?? 'chat').replace(/[^\w .\-@]/g, '').slice(0, 24).trim() || 'chat';
  if (name.length < 2) return { status: 400, body: { error: 'name required' } };
  if (pending >= MAX_PENDING) return { status: 429, body: { error: 'queue full' } };
  const now = Date.now(), last = lastByUser.get(by) || 0;
  if (COOLDOWN_MS && !local && now - last < COOLDOWN_MS) return { status: 429, body: { error: 'cooldown', retry_in_s: Math.ceil((COOLDOWN_MS - (now - last)) / 1000) } };
  lastByUser.set(by, now); pending++;
  handle(name, by);
  return { status: 202, body: { status: 'accepted' } };
}

function body(req, max = 4096) {
  return new Promise((resolve, reject) => { let n = 0; const ch = []; req.on('data', (d) => { n += d.length; if (n > max) { reject(new Error('too large')); req.destroy(); } else ch.push(d); }); req.on('end', () => resolve(Buffer.concat(ch).toString('utf8'))); req.on('error', reject); });
}
const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(obj)); };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type,x-token', 'Access-Control-Allow-Methods': 'GET,POST' }); return res.end(); }
  if (url.pathname === '/api/health') return json(res, 200, { ok: true, ai: AI, mock: MOCK, clients: clients.size, pending });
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
    ws.send(JSON.stringify({ type: 'hello', prefix: PREFIX, ai: AI, mock: MOCK }));
    const flush = undelivered; undelivered = []; for (const m of flush) ws.send(JSON.stringify(m));
  });
});

await new Promise((r) => server.listen(PORT, HOST, r));
console.log(`Brick builder on http://${HOST}:${PORT}  (add ?dev for test controls)`);
if (MOCK) console.log('AI: mock (no API calls; unknown objects become a wrapped present)');
else if (AI) { const { MODELS, PROVIDER } = await import('./llm.js'); console.log(`AI: ${PROVIDER}, guard=${MODELS.guard} agent=${MODELS.agent}`); }
else console.log('AI: off (no OPENAI_API_KEY or ANTHROPIC_API_KEY in .env): only built-in and cached models play');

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
