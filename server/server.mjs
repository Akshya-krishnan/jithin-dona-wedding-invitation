/**
 * Jithin & Dona invitation: shared wishes wall + team rose game.
 *
 * A tiny API server with no dependencies. Everything every guest posts is kept in
 * JSON files on the server, so all guests see the same wishes and game standings.
 *
 *   GET  /api/wishes                  → [{ name, message, at }, ...] newest first
 *   POST /api/wishes  { name, message } → the saved wish
 *   GET  /api/scores                  → { groom, bride, groomPlayers, bridePlayers }
 *   POST /api/scores  { side, score } → the updated team totals
 *
 * In production Nginx serves the site (dist/) and forwards /api/ here.
 * Locally, `npm run serve` also serves dist/ from this server.
 *
 * Settings (environment variables):
 *   PORT      default 3417
 *   HOST      default 127.0.0.1 (only reachable through Nginx)
 *   DATA_DIR  default ./data      where wishes.json and scores.json live
 *   STATIC_DIR  optional: also serve the built site from this folder
 */
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3417;
const HOST = process.env.HOST || '127.0.0.1';
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(here, '..', 'data'));
const STATIC_DIR = process.env.STATIC_DIR ? path.resolve(process.env.STATIC_DIR) : '';

const MAX_WISHES = 2000;
const MAX_SCORE = 500;          // one round can't realistically go beyond this
const MAX_BODY = 8 * 1024;

/* ------------------------------------------------------------------ storage */
fs.mkdirSync(DATA_DIR, { recursive: true });
const WISHES_FILE = path.join(DATA_DIR, 'wishes.json');
const SCORES_FILE = path.join(DATA_DIR, 'scores.json');

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; }
}

let wishes = readJson(WISHES_FILE, []);
if (!Array.isArray(wishes)) wishes = [];
let scores = { groom: 0, bride: 0, groomPlayers: 0, bridePlayers: 0, ...readJson(SCORES_FILE, {}) };

// One write at a time, written to a temp file then renamed, so a crash never leaves a half-written file.
let writing = Promise.resolve();
function save(file, data) {
  writing = writing.then(async () => {
    const tmp = `${file}.${process.pid}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(data));
    await fsp.rename(tmp, file);
  }).catch((e) => console.error('Could not save', file, e));
  return writing;
}

/* ------------------------------------------------------------ rate limiting */
const hits = new Map();
function allowed(ip, bucket, limit, windowMs) {
  const key = `${bucket}:${ip}`;
  const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
  if (list.length >= limit) { hits.set(key, list); return false; }
  list.push(now);
  hits.set(key, list);
  return true;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, list] of hits) if (!list.some((t) => now - t < 10 * 60 * 1000)) hits.delete(k);
}, 10 * 60 * 1000).unref();

/* ------------------------------------------------------------------ helpers */
function send(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function clientIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.socket.remoteAddress || 'unknown';
}

function readBody(req) {
  return new Promise((resolve) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { req.destroy(); resolve(null); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (e) { resolve({}); }
    });
    req.on('error', () => resolve(null));
  });
}

const clean = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max);

/* ---------------------------------------------------------------- handlers */
async function handleWishes(req, res) {
  if (req.method === 'GET') return send(res, 200, wishes.slice(0, 300));
  if (req.method === 'POST') {
    // generous: guests on the venue Wi-Fi or one mobile network share an address
    if (!allowed(clientIp(req), 'wish', 40, 60 * 1000)) return send(res, 429, { error: 'Too many wishes at once, please wait a minute' });
    const body = await readBody(req);
    if (!body) return send(res, 413, { error: 'Too large' });
    const message = clean(body.message, 500);
    const name = clean(body.name, 60) || 'A well-wisher';
    if (!message) return send(res, 400, { error: 'Message is required' });
    const wish = { name, message, at: Date.now() };
    wishes.unshift(wish);
    if (wishes.length > MAX_WISHES) wishes.length = MAX_WISHES;
    await save(WISHES_FILE, wishes);
    return send(res, 201, wish);
  }
  res.setHeader('Allow', 'GET, POST');
  return send(res, 405, { error: 'Method not allowed' });
}

async function handleScores(req, res) {
  if (req.method === 'GET') return send(res, 200, scores);
  if (req.method === 'POST') {
    if (!allowed(clientIp(req), 'score', 200, 60 * 1000)) return send(res, 429, { error: 'Too many games at once, please wait a minute' });
    const body = await readBody(req);
    if (!body) return send(res, 413, { error: 'Too large' });
    const side = body.side === 'bride' ? 'bride' : body.side === 'groom' ? 'groom' : null;
    const score = Math.floor(Number(body.score));
    if (!side || !Number.isFinite(score) || score < 0 || score > MAX_SCORE) return send(res, 400, { error: 'Invalid score' });
    scores = { ...scores, [side]: scores[side] + score, [`${side}Players`]: scores[`${side}Players`] + 1 };
    await save(SCORES_FILE, scores);
    return send(res, 200, scores);
  }
  res.setHeader('Allow', 'GET, POST');
  return send(res, 405, { error: 'Method not allowed' });
}

/* ------------------------------------------- optional static site (local use) */
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
  '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.json': 'application/json', '.ico': 'image/x-icon'
};
function serveStatic(req, res, pathname) {
  let file = path.join(STATIC_DIR, decodeURIComponent(pathname));
  if (!file.startsWith(STATIC_DIR)) { res.writeHead(403); return res.end(); }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) file = path.join(STATIC_DIR, 'index.html');
  const stat = fs.statSync(file);
  const type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const rel = path.relative(STATIC_DIR, file).replace(/\\/g, '/');
  // the page: always fresh; bundles with a content hash in the name: forever; photos, music, video: a week
  const cache = rel === 'index.html' ? 'no-cache'
    : /^assets\/index-[\w-]+\.(js|css)$/.test(rel) ? 'public, max-age=31536000, immutable'
    : 'public, max-age=604800';
  const base = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': cache, 'Last-Modified': stat.mtime.toUTCString() };
  if (req.headers['if-modified-since'] && new Date(req.headers['if-modified-since']) >= new Date(stat.mtime.toUTCString())) {
    res.writeHead(304, base);
    return res.end();
  }
  const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
  if (range) {
    const start = range[1] ? Number(range[1]) : 0;
    const end = range[2] ? Math.min(Number(range[2]), stat.size - 1) : stat.size - 1;
    res.writeHead(206, { ...base, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': end - start + 1 });
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...base, 'Content-Length': stat.size });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

/* ------------------------------------------------------------------- server */
const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  try {
    if (pathname === '/api/wishes') return await handleWishes(req, res);
    if (pathname === '/api/scores') return await handleScores(req, res);
    if (pathname === '/api/health') return send(res, 200, { ok: true, wishes: wishes.length, ...scores });
    if (STATIC_DIR) return serveStatic(req, res, pathname);
    return send(res, 404, { error: 'Not found' });
  } catch (e) {
    console.error(e);
    return send(res, 500, { error: 'Server error' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Invitation API on http://${HOST}:${PORT} (data in ${DATA_DIR}${STATIC_DIR ? `, site from ${STATIC_DIR}` : ''})`);
});
