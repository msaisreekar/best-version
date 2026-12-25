#!/usr/bin/env node
// The switcher. One port serves the page with the version tabs; every version also gets a port of its own, so each
// one runs at "/" exactly like the real site would. Everything listens on this computer only.
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { Transform } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { markStatic, numberSections, scan } from './lib/scan.mjs';
import { home, ownLook, readJson, readState, registerMarks, updateState, versionDir, writeJson } from './lib/state.mjs';

const root = path.resolve(process.argv[2]);
const build = process.argv[3] ?? '';
const web = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');
const serverFile = path.join(home(root), 'server.json');
const picksFile = path.join(home(root), 'picks.json');
const IDLE_MS = 60 * 60 * 1000;
const FIRST_PORT = 4400;

const live = new Map(); // version id -> { id, port, server, watcher, child, childPort, status, log }
const listeners = new Set(); // open switcher pages
let lastUse = Date.now();
let mainPort = 0;

// ---------- small helpers ----------

const TYPES = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', json: 'application/json; charset=utf-8',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  avif: 'image/avif', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
  mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', pdf: 'application/pdf',
  txt: 'text/plain; charset=utf-8', xml: 'application/xml', webmanifest: 'application/manifest+json', wasm: 'application/wasm',
};
const typeOf = (p) => TYPES[path.extname(p).slice(1).toLowerCase()] ?? 'application/octet-stream';
const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function send(res, code, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(body);
}

// Only answer requests addressed to this computer. Stops another website from reaching these ports by name tricks.
const isLocal = (req) => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host ?? '');

function listen(handler, wanted, onUpgrade) {
  return new Promise((resolve, reject) => {
    const attempt = (port, triesLeft) => {
      const server = http.createServer(handler);
      if (onUpgrade) server.on('upgrade', onUpgrade);
      server.once('error', (e) => {
        if (triesLeft && (e.code === 'EADDRINUSE' || e.code === 'EACCES')) attempt(port + 1, triesLeft - 1);
        else reject(e);
      });
      server.listen(port, '127.0.0.1', () => {
        // Browsers may try the IPv6 address of "localhost" first, so make sure nobody else is answering there.
        const twin = http.createServer(handler);
        if (onUpgrade) twin.on('upgrade', onUpgrade);
        twin.once('error', (e) => {
          if (e.code === 'EADDRINUSE' && triesLeft) server.close(() => attempt(port + 1, triesLeft - 1));
          else resolve({ port, close: () => server.close() });
        });
        twin.listen(port, '::1', () => resolve({ port, close: () => { server.close(); twin.close(); } }));
      });
    };
    attempt(wanted, 200);
  });
}

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer().once('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

// ---------- putting the helper script into pages ----------

const helperTag = (id) => `<script src="/__bv/frame.js" data-v="${id}" data-shell="${mainPort}"></script>`;
const asksForPage = (req) => /^(document|iframe|frame)$/.test(req.headers['sec-fetch-dest'] ?? 'document');
const wantsRaw = (req) => 'x-bv-raw' in req.headers;

function insertAt(html) {
  const m = /<head(?:\s[^>]*)?>/i.exec(html) ?? /<html(?:\s[^>]*)?>/i.exec(html) ?? /<!doctype[^>]*>/i.exec(html);
  return m ? m.index + m[0].length : 0;
}

// Adds the helper right after <head> without holding the page back, so streamed pages still stream.
class AddHelper extends Transform {
  constructor(tag) { super(); this.tag = tag; this.held = []; this.size = 0; this.done = false; }
  _transform(chunk, _enc, next) {
    if (this.done) return next(null, chunk);
    this.held.push(chunk);
    this.size += chunk.length;
    const all = Buffer.concat(this.held);
    if (/<head(?:\s[^>]*)?>/i.test(all.toString('latin1')) || this.size > 65536) this.release(all);
    next();
  }
  _flush(next) { if (!this.done) this.release(Buffer.concat(this.held)); next(); }
  release(all) {
    this.done = true;
    const at = insertAt(all.toString('latin1'));
    this.push(all.subarray(0, at));
    this.push(this.tag);
    this.push(all.subarray(at));
  }
}

// ---------- plain HTML versions ----------

function findStatic(dir, urlPath) {
  let rel;
  try { rel = decodeURIComponent(urlPath); } catch { return null; }
  if (rel.includes('\0') || rel.split(/[/\\]/).some((s) => s === '..' || (s.startsWith('.') && s !== '.well-known'))) return null;
  const base = path.join(dir, rel);
  if (base !== dir && !base.startsWith(dir + path.sep)) return null;
  if (rel.startsWith('/node_modules/') && dir !== root && !fs.existsSync(base)) return findStatic(root, urlPath); // shared, not copied
  const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
  const options = rel.endsWith('/') ? [path.join(base, 'index.html')] : [base, `${base}.html`, path.join(base, 'index.html')];
  return options.find(isFile) ?? null;
}

function serveStatic(v, req, res) {
  const dir = versionDir(root, v.id);
  const url = new URL(req.url, 'http://localhost');
  let file = findStatic(dir, url.pathname);
  let code = 200;
  if (!file) { file = findStatic(dir, '/404.html'); code = 404; }
  if (!file) return send(res, 404, `<!doctype html><title>Not in ${v.id}</title><body style="font:16px system-ui;padding:4rem">${helperTag(v.id)}<p>${v.id} has no page at ${escapeHtml(url.pathname)}</p>`, TYPES.html);
  // "/docs" served from docs/index.html needs the slash, or its relative links break.
  if (code === 200 && path.basename(file) === 'index.html' && !url.pathname.endsWith('/') && !url.pathname.endsWith('index.html')) {
    res.writeHead(302, { location: `${url.pathname}/${url.search}` });
    return res.end();
  }
  const type = typeOf(file);
  const headers = { 'content-type': type, 'cache-control': 'no-store', 'accept-ranges': 'bytes' };
  if (type === TYPES.html && !wantsRaw(req) && asksForPage(req)) {
    const html = fs.readFileSync(file);
    const at = insertAt(html.toString('latin1'));
    res.writeHead(code, headers);
    return res.end(Buffer.concat([html.subarray(0, at), Buffer.from(helperTag(v.id)), html.subarray(at)]));
  }
  const { size } = fs.statSync(file);
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? ''); // Safari only plays video with ranges
  if (range && size && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start > end) { res.writeHead(416, { 'content-range': `bytes */${size}` }); return res.end(); }
    res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 });
    return req.method === 'HEAD' ? res.end() : fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(code, { ...headers, 'content-length': size });
  return req.method === 'HEAD' ? res.end() : fs.createReadStream(file).pipe(res);
}

function watchStatic(v) {
  let timer;
  try {
    v.watcher = fs.watch(versionDir(root, v.id), { recursive: true }, (_event, name) => {
      if (name && /(^|[/\\])(node_modules|\.git)([/\\]|$)/.test(name)) return;
      clearTimeout(timer);
      timer = setTimeout(() => broadcast('reload', { v: v.id }), 80);
    });
    v.watcher.on('error', () => {});
  } catch { /* no live reload on this system; refreshing the page still works */ }
}

// ---------- Next.js versions ----------

function nextBin(dir) {
  for (let d = dir; ; d = path.dirname(d)) {
    const p = path.join(d, 'node_modules', 'next', 'dist', 'bin', 'next');
    if (fs.existsSync(p)) return p;
    if (d === path.dirname(d)) return null;
  }
}

// Changes when packages are installed or removed, which a running dev server would not notice.
function packagesKey(dir) {
  const stamp = (p) => { try { return fs.statSync(p).mtimeMs; } catch { return 0; } };
  return ['package.json', 'node_modules/.package-lock.json', 'node_modules/.modules.yaml', 'node_modules/.yarn-state.yml']
    .map((p) => stamp(path.join(dir, p))).join(':');
}

function startNext(v) {
  if (v.starting) return v.starting;
  const dir = versionDir(root, v.id);
  v.starting = (async () => {
    const bin = nextBin(dir);
    if (!bin) throw new Error('Next.js is not installed here. Run the install command (npm install) in the site folder first.');
    const dev = readJson(path.join(dir, 'package.json'), {})?.scripts?.dev ?? '';
    const flags = ['--turbopack', '--turbo', '--webpack'].filter((f) => dev.split(/\s+/).includes(f));
    v.childPort = await freePort();
    v.packages = packagesKey(dir);
    v.log = '';
    setStatus(v, 'starting');
    const env = { ...process.env, NEXT_TELEMETRY_DISABLED: '1' };
    delete env.PORT;
    delete env.NODE_ENV;
    // Its own process group, so stopping it also stops the workers it starts.
    const child = spawn(process.execPath, [bin, 'dev', '-p', String(v.childPort), '-H', 'localhost', ...flags],
      { cwd: dir, env, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    v.child = child;
    saveServerFile();
    const note = (d) => { v.log = (v.log + d).slice(-6000); };
    child.stdout.on('data', note);
    child.stderr.on('data', note);
    let gone = false;
    child.on('exit', () => {
      gone = true;
      if (v.child === child) { v.child = null; v.starting = null; setStatus(v, 'stopped'); saveServerFile(); }
    });
    for (let i = 0; i < 600 && !gone; i++) {
      if (await canConnect(v.childPort)) { setStatus(v, 'ready'); return v.childPort; }
      await new Promise((r) => setTimeout(r, 100));
    }
    stopChild(v);
    throw new Error(`The dev server for ${v.id} did not start.\n\n${v.log.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '')}`);
  })();
  v.starting.catch(() => { v.starting = null; setStatus(v, 'failed'); });
  return v.starting;
}

const connectAt = (port, host) => new Promise((resolve) => {
  const s = net.connect({ port, host }, () => { s.destroy(); resolve(true); });
  s.on('error', () => resolve(false));
});
const canConnect = async (port) => (await connectAt(port, '127.0.0.1')) || (await connectAt(port, '::1'));

const HIDE = ['x-frame-options', 'content-security-policy', 'content-security-policy-report-only'];

async function proxyNext(v, req, res) {
  let port;
  try { port = await startNext(v); } catch (e) {
    return send(res, 502, `<!doctype html><title>${v.id} did not start</title><body style="font:15px/1.5 system-ui;padding:3rem">${helperTag(v.id)}<h1 style="font-size:1.25rem">${v.id} did not start</h1><pre style="white-space:pre-wrap;font:13px/1.5 ui-monospace,monospace">${escapeHtml(e.message)}</pre>`, TYPES.html);
  }
  const page = asksForPage(req);
  const headers = { ...req.headers };
  if (page) headers['accept-encoding'] = 'identity'; // the helper can only be added to uncompressed HTML
  const up = http.request({ host: 'localhost', port, method: req.method, path: req.url, headers }, (r) => {
    const out = { ...r.headers };
    for (const h of HIDE) delete out[h];
    if (out.location) out.location = out.location.replace(new RegExp(`^https?://(localhost|127\\.0\\.0\\.1):${port}`), '');
    const addHelper = page && !wantsRaw(req) && /text\/html/i.test(out['content-type'] ?? '') && !out['content-encoding'];
    if (addHelper) delete out['content-length'];
    res.writeHead(r.statusCode, out);
    if (addHelper) r.pipe(new AddHelper(helperTag(v.id))).pipe(res);
    else r.pipe(res);
    r.on('error', () => res.destroy());
  });
  up.on('error', (e) => { if (!res.headersSent) send(res, 502, `${v.id}: ${e.message}`); else res.destroy(); });
  res.on('close', () => up.destroy());
  req.pipe(up);
}

async function proxySocket(v, req, socket, head) {
  socket.on('error', () => {});
  try {
    const port = await startNext(v);
    const up = net.connect({ port, host: 'localhost' }, () => {
      let raw = `${req.method} ${req.url} HTTP/1.1\r\n`;
      for (let i = 0; i < req.rawHeaders.length; i += 2) raw += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
      up.write(raw + '\r\n');
      if (head.length) up.write(head);
      socket.pipe(up).pipe(socket);
    });
    up.on('error', () => socket.destroy());
    up.on('close', () => socket.destroy());
    socket.on('close', () => up.destroy());
  } catch { socket.destroy(); }
}

function stopChild(v) {
  const child = v.child;
  v.child = null;
  v.starting = null;
  if (!child?.pid) return;
  const signal = (name) => {
    try {
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
      else process.kill(-child.pid, name);
    } catch { /* already gone */ }
  };
  signal('SIGTERM');
  setTimeout(() => signal('SIGKILL'), 1500).unref();
}

// ---------- versions ----------

function setStatus(v, status) {
  if (v.status === status) return;
  v.status = status;
  broadcast('state', snapshot());
}

async function syncVersions() {
  const state = readState(root);
  if (!state) return shutdown(); // "choose" finished, so there is nothing left to show
  for (const [id, v] of live) if (!state.versions.some((s) => s.id === id)) closeVersion(v);
  const wanted = readJson(serverFile, {})?.ports ?? {};
  for (const { id } of state.versions) {
    if (live.has(id)) continue;
    const v = { id, status: state.type === 'next' ? 'stopped' : 'ready', log: '' };
    live.set(id, v);
    const handler = (req, res) => {
      if (!isLocal(req)) return send(res, 403, 'This address only works on this computer.');
      lastUse = Date.now();
      if (req.url.startsWith('/__bv/frame.js')) return send(res, 200, fs.readFileSync(path.join(web, 'frame.js')), TYPES.js);
      return state.type === 'next' ? proxyNext(v, req, res) : serveStatic(v, req, res);
    };
    const onUpgrade = (req, socket, head) => (state.type === 'next' && isLocal(req) ? proxySocket(v, req, socket, head) : socket.destroy());
    const bound = await listen(handler, wanted[id] ?? mainPort + 1, onUpgrade);
    v.port = bound.port;
    v.close = bound.close;
    if (state.type === 'static') watchStatic(v);
  }
  for (const v of live.values()) {
    if (v.child && v.packages !== packagesKey(versionDir(root, v.id))) { stopChild(v); setStatus(v, 'stopped'); broadcast('reload', { v: v.id }); }
  }
  saveServerFile();
  broadcast('state', snapshot());
}

function closeVersion(v) {
  live.delete(v.id);
  v.watcher?.close();
  stopChild(v);
  v.close?.();
}

function saveServerFile() {
  if (!fs.existsSync(home(root))) return;
  writeJson(serverFile, {
    pid: process.pid, port: mainPort, build,
    ports: Object.fromEntries([...live].map(([id, v]) => [id, v.port])),
    children: [...live.values()].filter((v) => v.child).map((v) => v.child.pid),
  });
}

function snapshot() {
  const state = readState(root);
  if (!state) return null;
  return {
    key: `${root} ${build}`, root, assistant: state.assistant ?? 'Claude', project: path.basename(root), type: state.type, home: state.home, current: state.current, sections: state.sections,
    versions: state.versions.map((s) => ({ ...s, ownLook: ownLook(state, s.id), port: live.get(s.id)?.port, status: live.get(s.id)?.status })),
    picks: readJson(picksFile, {}),
  };
}

function broadcast(event, data) {
  for (const res of listeners) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

// ---------- the switcher page ----------

const isMark = (m) => typeof m === 'string' && /^[\w./-]{1,80}$/.test(m);
const readBody = (req) => new Promise((resolve) => {
  let body = '';
  req.on('data', (d) => { body += d; if (body.length > 1e6) req.destroy(); });
  req.on('end', () => { try { resolve(JSON.parse(body || '{}')); } catch { resolve({}); } });
});

async function onMain(req, res) {
  if (!isLocal(req)) return send(res, 403, 'This address only works on this computer.');
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/__bv/ping') return send(res, 200, JSON.stringify({ root, build, pid: process.pid }), TYPES.json);
  lastUse = Date.now();
  if (req.method === 'POST') {
    // A JSON body forces a preflight from other origins, and none is ever approved here.
    if (!/^application\/json/.test(req.headers['content-type'] ?? '')) return send(res, 415, 'JSON only');
    const body = await readBody(req);
    if (url.pathname === '/__bv/sync') { await syncVersions(); return send(res, 200, JSON.stringify(snapshot()), TYPES.json); }
    if (url.pathname === '/__bv/stop') { send(res, 200, '{}', TYPES.json); broadcast('bye', { chosen: body.chosen ?? null }); return shutdown(); }
    if (url.pathname === '/__bv/picks') {
      const state = readState(root);
      const picks = Object.entries(body.picks ?? {}).filter(([mark, id]) => isMark(mark) && state?.versions.some((v) => v.id === id));
      if (state) writeJson(picksFile, Object.fromEntries(picks));
      return send(res, 200, '{}', TYPES.json);
    }
    if (url.pathname === '/__bv/number') { // mix mode was opened: give sections that were added since a number too
      const state = readState(root);
      if (state?.type === 'static') {
        const versions = [];
        for (const { id } of state.versions) { markStatic(root, state, id); versions.push(await scan(root, state, id)); }
        updateState(root, (s) => { numberSections(s, versions); });
        broadcast('state', snapshot());
      }
      return send(res, 200, '{}', TYPES.json);
    }
    if (url.pathname === '/__bv/marks') {
      const marks = (body.marks ?? []).filter(isMark);
      const state = readState(root);
      if (state && marks.length && registerMarks(state, marks)) {
        updateState(root, (s) => { registerMarks(s, marks); });
        broadcast('state', snapshot());
      }
      return send(res, 200, '{}', TYPES.json);
    }
    return send(res, 404, 'Not found');
  }
  if (url.pathname === '/__bv/state') return send(res, 200, JSON.stringify(snapshot()), TYPES.json);
  if (url.pathname === '/__bv/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    res.write(`event: state\ndata: ${JSON.stringify(snapshot())}\n\n`);
    listeners.add(res);
    req.on('close', () => { listeners.delete(res); lastUse = Date.now(); });
    return undefined;
  }
  const asset = { '/': 'shell.html', '/__bv/shell.js': 'shell.js', '/__bv/shell.css': 'shell.css' }[url.pathname];
  if (asset) return send(res, 200, fs.readFileSync(path.join(web, asset)), typeOf(asset));
  return send(res, 404, 'Not found');
}

// ---------- life cycle ----------

let closing = false;
function shutdown() {
  if (closing) return;
  closing = true;
  for (const res of listeners) res.end();
  const children = [...live.values()].flatMap((v) => v.child?.pid ?? []);
  for (const v of [...live.values()]) closeVersion(v);
  if (readJson(serverFile)?.pid === process.pid) fs.rmSync(serverFile, { force: true });
  // Wait until the dev servers and the workers they started are gone. stopChild ends stubborn ones after 1.5 seconds.
  const running = (pid) => { try { process.kill(process.platform === 'win32' ? pid : -pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
  const until = Date.now() + 1700;
  setInterval(() => { if (Date.now() > until || !children.some(running)) process.exit(0); }, 50);
}
for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, shutdown);
process.on('uncaughtException', (e) => { console.error(e); });
process.on('unhandledRejection', (e) => { console.error(e); });

setInterval(() => {
  if (!fs.existsSync(home(root)) || (!listeners.size && Date.now() - lastUse > IDLE_MS)) shutdown();
}, 30_000).unref();

const main = await listen(onMain, readJson(serverFile, {})?.port ?? FIRST_PORT);
mainPort = main.port;
await syncVersions();
console.log(`ready http://localhost:${mainPort}`);
