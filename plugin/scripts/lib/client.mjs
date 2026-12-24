// Starting, finding and stopping the switcher.
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { home, readJson } from './state.mjs';

// Neither "import" nor "fetch" here: both can also load the certificates of the computer, and that crashes Node in a sandbox.
const http = createRequire(import.meta.url)('node:http');

const here = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(here, '..', 'server.mjs');
const infoFile = (root) => path.join(home(root), 'server.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Which assistant runs this command, if any. Both leave a trace in the environment. Codex is looked at first, because it
// can be started from a terminal of Claude Code, and then both traces are there.
export const assistant = () => (process.env.CODEX_THREAD_ID || process.env.CODEX_SANDBOX ? 'Codex' : process.env.CLAUDECODE ? 'Claude' : null);

// The version page could not be started or reached. "blocked" means that a sandbox does not allow it, as the one of Codex does.
export class NoPage extends Error {
  constructor(why, blocked = false) { super(why); this.blocked = blocked; }
}
const inSandbox = () => Boolean(process.env.CODEX_SANDBOX_NETWORK_DISABLED);
const forbidden = (e) => ['EPERM', 'EACCES'].includes(e.code);

// On a Mac, trying shows what the sandbox allows. Elsewhere, starting a page can seem to work, but it would be out of
// reach for the browser and end together with this command.
const sealed = () => inSandbox() && process.platform !== 'darwin';
const portsAllowed = () => new Promise((done) => {
  if (sealed()) { done(false); return; }
  const test = net.createServer().on('error', (e) => done(!forbidden(e))).listen(0, '127.0.0.1', () => test.close(() => done(true)));
});

// Changes with every update of the plugin, so an old switcher is replaced instead of kept.
function buildId() {
  const sum = crypto.createHash('sha1');
  for (const dir of [here, path.join(here, '..'), path.join(here, '..', '..', 'web')]) {
    for (const f of fs.readdirSync(dir).sort()) if (/\.(mjs|js|css|html)$/.test(f)) sum.update(fs.readFileSync(path.join(dir, f)));
  }
  return sum.digest('hex').slice(0, 10);
}

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

const call = (port, name, method = 'POST', body = {}, wait = 10_000) => new Promise((resolve, reject) => {
  const options = { host: '127.0.0.1', port, path: `/__bv/${name}`, method, headers: { 'content-type': 'application/json' }, agent: false, signal: AbortSignal.timeout(wait) };
  const request = http.request(options, (res) => {
    let text = '';
    res.setEncoding('utf8').on('data', (d) => { text += d; }).on('error', reject);
    res.on('end', () => { try { resolve(JSON.parse(text)); } catch (e) { reject(e); } });
  });
  request.on('error', reject).end(method === 'POST' ? JSON.stringify(body) : undefined);
});

// "cutOff" means: one was started and may still run, but the sandbox does not let this command reach it.
export async function findServer(root) {
  const info = readJson(infoFile(root));
  if (!info) return {};
  if (sealed()) return { cutOff: true };
  try {
    const pong = await call(info.port, 'ping', 'GET', null, 1500);
    return pong.root === root && pong.pid === info.pid ? { server: { ...info, build: pong.build } } : {};
  } catch (e) {
    return { cutOff: inSandbox() || forbidden(e) };
  }
}
export const runningServer = async (root) => (await findServer(root)).server ?? null;

// For changes that a running switcher has to hear about.
export async function reachServer(root) {
  const { server, cutOff } = await findServer(root);
  if (cutOff) throw new NoPage('The sandbox does not let this command reach the version page.', true);
  return server ?? null;
}

// Dev servers whose switcher was killed keep running and would block new ones. Only ones this plugin started are listed.
function stopOrphans(root) {
  if (process.platform === 'win32') return;
  for (const pid of readJson(infoFile(root))?.children ?? []) {
    const command = spawnSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).stdout ?? '';
    if (/\bnext\b/.test(command)) try { process.kill(-pid, 'SIGTERM'); } catch { /* gone */ }
  }
}

// Two commands at the same moment would each start a switcher, and one of them would never be stopped.
async function oneAtATime(root, work) {
  const lock = path.join(home(root), '.starting');
  const leftBehind = () => { try { return Date.now() - fs.statSync(lock).mtimeMs > 20_000; } catch { return false; } };
  for (;;) {
    try { fs.mkdirSync(lock); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      if (leftBehind()) fs.rmSync(lock, { recursive: true, force: true }); else await sleep(100);
    }
  }
  try { return await work(); } finally { fs.rmSync(lock, { recursive: true, force: true }); }
}

export const ensureServer = (root) => oneAtATime(root, () => startOrSync(root));

async function startOrSync(root) {
  let info = await reachServer(root);
  if (!info && !(await portsAllowed())) throw new NoPage('The sandbox allows no ports.', true);
  const build = buildId();
  if (info && info.build !== build) { await stopServer(root); info = null; }
  if (info) await call(info.port, 'sync');
  else {
    stopOrphans(root);
    const logFile = path.join(home(root), 'server.log');
    const log = fs.openSync(logFile, 'w');
    const child = spawn(process.execPath, [SERVER, root, build], { cwd: root, detached: true, stdio: ['ignore', log, log], windowsHide: true });
    let ended = false;
    child.on('exit', () => { ended = true; });
    child.unref();
    for (let i = 0; i < 100 && !info && !ended; i++) { await sleep(100); info = await runningServer(root); }
    if (!info) throw new NoPage(fs.readFileSync(logFile, 'utf8').slice(-2000));
  }
  const { port, ports } = readJson(infoFile(root));
  return { port, ports };
}

export async function stopServer(root, chosen) {
  const info = await reachServer(root);
  if (!info) { stopOrphans(root); fs.rmSync(infoFile(root), { force: true }); return false; }
  await call(info.port, 'stop', 'POST', { chosen }).catch(() => {});
  const all = [info.pid, ...(info.children ?? [])];
  for (let i = 0; i < 60 && all.some(alive); i++) await sleep(100);
  for (const pid of all.filter(alive)) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
  return true;
}
