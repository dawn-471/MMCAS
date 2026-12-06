#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DAEMON = path.join(HERE, 'sync-daemon.mjs');
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-sync-daemon-relay-'));
let pass = 0;
let fail = 0;
let child = null;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
function git(cwd, args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr || result.stdout}`);
  return (result.stdout || '').trim();
}
function fileUrl(p) { return 'file://' + path.resolve(p).replace(/\\/g, '/'); }
async function waitFor(fn, timeoutMs = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await fn();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return null;
}
const waitCell = new Int32Array(new SharedArrayBuffer(4));
function stopChild() {
  if (!child) return;
  try { child.kill('SIGKILL'); } catch {}
  child = null;
  try { Atomics.wait(waitCell, 0, 0, 300); } catch {}
}
function startDaemon(cfgFile) {
  stopChild();
  child = spawn(process.execPath, [DAEMON, '--config', cfgFile], { encoding: 'utf8', windowsHide: true });
  let output = '';
  child.stdout.on('data', (d) => { output += d; });
  child.stderr.on('data', (d) => { output += d; });
  return () => output;
}

const relay = path.join(ROOT, 'relay.git');
const origin = path.join(ROOT, 'origin.git');
git(ROOT, ['-c', 'init.defaultBranch=main', 'init', '--bare', relay]);
git(ROOT, ['-c', 'init.defaultBranch=main', 'init', '--bare', origin]);
const ws = path.join(ROOT, 'ws');
git(ROOT, ['clone', origin, ws]);
git(ws, ['config', 'user.email', 'test@mmcas.local']);
git(ws, ['config', 'user.name', 'MMCAS Test']);
writeFileSync(path.join(ws, 'README.md'), 'init\n');
writeFileSync(path.join(ws, 'team.json'), JSON.stringify({
  version: 1,
  repo: 'git@example/relay-daemon.git',
  tailscale: { enabled: true },
  captain: 'coder',
  permissions: { mode: 'equal' },
  transport: { profile: 'relay-hybrid', relay: { url: fileUrl(relay), enabled: true } },
}, null, 2) + '\n');
git(ws, ['add', '-A']);
git(ws, ['commit', '-m', 'init']);
git(ws, ['push', '-u', 'origin', 'main']);

const logDir = path.join(ROOT, 'logs');
mkdirSync(logDir, { recursive: true });
const mmcasHome = path.join(ROOT, 'mmcas');
mkdirSync(path.join(mmcasHome, 'coder'), { recursive: true });
writeFileSync(path.join(mmcasHome, 'coder', 'relay-backup.json'), JSON.stringify({ at: new Date().toISOString(), file: 'seed' }) + '\n');
const cfgFile = path.join(ROOT, 'sync.config.json');
writeFileSync(cfgFile, JSON.stringify({
  repoDir: ws,
  gitBin: 'git',
  pullIntervalSec: 2,
  conflictRetrySec: 30,
  pushMaxRetries: 1,
  authorName: 'mmcas-coder',
  authorEmail: 'coder@mmcas.local',
  role: 'coder',
  mmcasHome,
  remote: 'origin',
  branch: 'main',
  logDir,
}, null, 2) + '\n');

function readState() {
  try { return JSON.parse(readFileSync(path.join(logDir, 'sync.state.json'), 'utf8')); } catch { return null; }
}

console.log('\n[DR1] relay 优先 + 镜像');
{
  startDaemon(cfgFile);
  const state = await waitFor(() => { const s = readState(); return s && s.mode === 'normal' ? s : null; }, 15000);
  check('DR1 state normal', !!state, JSON.stringify(state || {}));
  check('DR1 remote=relay', state?.remote === 'mmcas-relay', state?.remote || '');
  check('DR1 relay 分支', git(relay, ['rev-parse', 'main']).length >= 7);
  check('DR1 origin 镜像', git(origin, ['rev-parse', 'main']).length >= 7);
}

console.log('\n[DR2] relay 更新拉取');
{
  const peer = path.join(ROOT, 'peer');
  git(ROOT, ['clone', '-q', '-b', 'main', relay, peer]);
  git(peer, ['config', 'user.email', 'peer@example.com']);
  git(peer, ['config', 'user.name', 'Peer']);
  mkdirSync(path.join(peer, 'tasks'), { recursive: true });
  writeFileSync(path.join(peer, 'tasks', 'T-002.md'), '---\nid: T-002\nstatus: todo\n---\n');
  git(peer, ['add', '-A']);
  git(peer, ['commit', '-m', 'peer']);
  git(peer, ['push', 'origin', 'main']);
  const found = await waitFor(() => existsSync(path.join(ws, 'tasks', 'T-002.md')), 15000);
  check('DR2 relay 拉取卡', !!found);
}

console.log('\n[DR3] hybrid 回落 / relay-only 失败');
{
  const hybridBad = {
    version: 1,
    repo: 'git@example/relay-daemon.git',
    tailscale: { enabled: true },
    captain: 'coder',
    permissions: { mode: 'equal' },
    transport: { profile: 'relay-hybrid', relay: { url: fileUrl(path.join(ROOT, 'missing.git')), enabled: true } },
  };
  writeFileSync(path.join(ws, 'team.json'), JSON.stringify(hybridBad, null, 2) + '\n');
  startDaemon(cfgFile);
  const fallback = await waitFor(() => { const s = readState(); return s && s.mode === 'normal' && s.remote === 'origin' ? s : null; }, 15000);
  check('DR3 hybrid 回落 origin', !!fallback, JSON.stringify(fallback || {}));
  const only = { ...hybridBad, transport: { profile: 'relay-only', relay: { url: fileUrl(path.join(ROOT, 'missing.git')), enabled: true } } };
  writeFileSync(path.join(ws, 'team.json'), JSON.stringify(only, null, 2) + '\n');
  startDaemon(cfgFile);
  const degraded = await waitFor(() => { const s = readState(); return s && s.mode === 'degraded' ? s : null; }, 15000);
  check('DR3 relay-only 失败可见', !!degraded && /mmcas-relay.*失败/.test(degraded.lastEvent || ''), JSON.stringify(degraded || {}));
}

console.log('\n[DR4] relay-only 备份守门');
{
  const only = {
    version: 1,
    repo: 'git@example/relay-daemon.git',
    tailscale: { enabled: true },
    captain: 'coder',
    permissions: { mode: 'equal' },
    transport: { profile: 'relay-only', relay: { url: fileUrl(relay), enabled: true } },
  };
  writeFileSync(path.join(ws, 'team.json'), JSON.stringify(only, null, 2) + '\n');
  rmSync(path.join(mmcasHome, 'coder', 'relay-backup.json'), { force: true });
  startDaemon(cfgFile);
  const blocked = await waitFor(() => { const s = readState(); return s && s.mode === 'degraded' && s.backupRequired === true ? s : null; }, 15000);
  check('DR4 无备份阻断', !!blocked && /备份/.test(blocked.lastEvent || ''), JSON.stringify(blocked || {}));
  writeFileSync(path.join(mmcasHome, 'coder', 'relay-backup.json'), JSON.stringify({ at: new Date().toISOString(), file: 'fresh' }) + '\n');
  startDaemon(cfgFile);
  const fresh = await waitFor(() => { const s = readState(); return s && s.mode === 'normal' && s.remote === 'mmcas-relay' ? s : null; }, 15000);
  check('DR4 备份后允许同步', !!fresh, JSON.stringify(fresh || {}));
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
stopChild();
await new Promise((resolve) => setTimeout(resolve, 300));
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
