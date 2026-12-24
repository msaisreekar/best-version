// Starting, finding and stopping the switcher.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { home, readJson } from './state.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(here, '..', 'server.mjs');
const infoFile = (root) => path.join(home(root), 'server.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

const call = (port, name, method = 'POST', body = {}, wait = 10_000) => fetch(`http://127.0.0.1:${port}/__bv/${name}`, {
  method, headers: { 'content-type': 'application/json' }, body: method === 'POST' ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(wait),
}).then((r) => r.json());

export async function runningServer(root) {
  const info = readJson(infoFile(root));
  if (!info) return null;
  const pong = await call(info.port, 'ping', 'GET', null, 1500).catch(() => null);
  return pong?.root === root && pong.pid === info.pid ? { ...info, build: pong.build } : null;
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
  let info = await runningServer(root);
  const build = buildId();
  if (info && info.build !== build) { await stopServer(root); info = null; }
  if (info) await call(info.port, 'sync');
  else {
    stopOrphans(root);
    const logFile = path.join(home(root), 'server.log');
    const log = fs.openSync(logFile, 'w');
    spawn(process.execPath, [SERVER, root, build], { cwd: root, detached: true, stdio: ['ignore', log, log], windowsHide: true }).unref();
    for (let i = 0; i < 100 && !info; i++) { await sleep(100); info = await runningServer(root); }
    if (!info) throw new Error(`The switcher did not start.\n${fs.readFileSync(logFile, 'utf8').slice(-2000)}`);
  }
  const { port, ports } = readJson(infoFile(root));
  return { port, ports };
}

export async function stopServer(root, chosen) {
  const info = await runningServer(root);
  if (!info) { stopOrphans(root); fs.rmSync(infoFile(root), { force: true }); return false; }
  await call(info.port, 'stop', 'POST', { chosen }).catch(() => {});
  const all = [info.pid, ...(info.children ?? [])];
  for (let i = 0; i < 60 && all.some(alive); i++) await sleep(100);
  for (const pid of all.filter(alive)) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
  return true;
}
