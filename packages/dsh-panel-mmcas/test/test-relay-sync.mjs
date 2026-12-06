#!/usr/bin/env node
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply } from '../lib/index.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORE = path.resolve(HERE, '..', '..', 'core');
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-relay-sync-'));
let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
function git(cwd, args) { return spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }); }
function fileUrl(p) { return 'file://' + path.resolve(p).replace(/\\/g, '/'); }
async function waitPort(port, tries = 50) {
  for (let i = 0; i < tries; i++) {
    try { const response = await fetch(`http://127.0.0.1:${port}/api/state`); if (response.ok) return true; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

const WS = path.join(ROOT, 'ws');
const RELAY = path.join(ROOT, 'relay.git');
const ORIGIN = path.join(ROOT, 'origin.git');
mkdirSync(path.join(WS, 'tasks'), { recursive: true });
mkdirSync(path.join(WS, 'notices'), { recursive: true });
git(ROOT, ['init', '--bare', 'relay.git']);
git(ROOT, ['init', '--bare', 'origin.git']);
git(WS, ['init', '-b', 'main']);
git(WS, ['config', 'user.email', 'test@example.com']);
git(WS, ['config', 'user.name', 'Test']);
git(WS, ['remote', 'add', 'origin', fileUrl(ORIGIN)]);
writeFileSync(path.join(WS, 'tasks', 'T-001.md'), '---\nid: T-001\ntitle: relay\nstatus: todo\nowner: coder\n---\n');
const team = {
  version: 1,
  repo: 'git@example/relay.git',
  tailscale: { enabled: true },
  captain: 'coder',
  deputy: 'writer',
  permissions: { mode: 'equal' },
  experts: { host: '', mode: 'observe' },
  transport: { profile: 'relay-hybrid', relay: { url: fileUrl(RELAY), enabled: true } },
};
writeFileSync(path.join(WS, 'team.json'), JSON.stringify(team, null, 2) + '\n');
git(WS, ['add', '-A']);
git(WS, ['commit', '-q', '-m', 'init']);

const disposers = [];
const ctx = {
  logger: { info: () => {}, warn: () => {}, error: () => {} },
  sessions: { list: () => [] },
  agents: { get: () => null },
  tokenMeter: { measure: () => ({ totalTokens: 0, surfaceTokens: 0, nodes: [] }) },
  on: (event, fn) => { if (event === 'dispose') disposers.push(fn); },
};
apply(ctx, { workspaceDir: WS, localDir: path.join(ROOT, 'local'), role: 'coder', port: 59178, autoSync: false, a2a: false, coreDir: CORE });
await waitPort(59178);
async function post(p, body) {
  const response = await fetch(`http://127.0.0.1:59178${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  return response.json();
}

console.log('\n[RS1] relay 首次推送 + 镜像');
{
  const result = await post('/api/sync', {});
  check('RS1 同步成功', result.ok === true, JSON.stringify(result).slice(0, 220));
  const relayHead = git(RELAY, ['rev-parse', 'main']);
  const originHead = git(ORIGIN, ['rev-parse', 'main']);
  check('RS1 relay 有分支', relayHead.status === 0, String(relayHead.stderr || '').slice(0, 120));
  check('RS1 origin 镜像', originHead.status === 0, String(originHead.stderr || '').slice(0, 120));
  check('RS1 relay remote', result.sync?.remote === 'mmcas-relay', result.sync?.remote || '');
  const doctor = await (await fetch('http://127.0.0.1:59178/api/transport/doctor')).json();
  check('RS1 relay 可达体检', doctor.ok === true && doctor.checks.some((c) => c.id === 'relayReachable' && c.status === 'ok'), JSON.stringify(doctor.checks || []).slice(0, 200));
}

console.log('\n[RS2] 从 relay 拉取更新');
{
  const PEER = path.join(ROOT, 'peer');
  const cloned = git(ROOT, ['clone', '-q', '-b', 'main', RELAY, PEER]);
  check('RS2 peer 克隆 relay', cloned.status === 0 && existsSync(PEER), String(cloned.stderr || '').slice(0, 160));
  mkdirSync(path.join(PEER, 'tasks'), { recursive: true });
  git(PEER, ['config', 'user.email', 'peer@example.com']);
  git(PEER, ['config', 'user.name', 'Peer']);
  writeFileSync(path.join(PEER, 'tasks', 'T-002.md'), '---\nid: T-002\ntitle: peer\nstatus: todo\nowner: writer\n---\n');
  git(PEER, ['add', '-A']);
  git(PEER, ['commit', '-q', '-m', 'peer']);
  const pushed = git(PEER, ['push', 'origin', 'main']);
  check('RS2 peer 推送 relay', pushed.status === 0, String(pushed.stderr || '').slice(0, 120));
  const result = await post('/api/sync', {});
  check('RS2 同步成功', result.ok === true, JSON.stringify(result).slice(0, 220));
  check('RS2 卡片已拉取', existsSync(path.join(WS, 'tasks', 'T-002.md')));
  const mirrored = git(ORIGIN, ['show', 'main:tasks/T-002.md']);
  check('RS2 GitHub 镜像更新', mirrored.status === 0 && /T-002/.test(mirrored.stdout || ''), String(mirrored.stderr || '').slice(0, 120));
}

console.log('\n[RS3] relay 不可达回落 / relay-only 失败');
{
  writeFileSync(path.join(ROOT, 'local', 'coder', 'relay-backup.json'), JSON.stringify({ ok: true, at: new Date().toISOString(), file: 'pre-seeded' }) + '\n');
  const bad = { ...team, transport: { profile: 'relay-hybrid', relay: { url: fileUrl(path.join(ROOT, 'missing.git')), enabled: true } } };
  writeFileSync(path.join(WS, 'team.json'), JSON.stringify(bad, null, 2) + '\n');
  let result = await post('/api/sync', {});
  check('RS3 hybrid 回落 origin', result.ok === true && /回落/.test(result.sync?.note || ''), JSON.stringify(result).slice(0, 220));
  const only = { ...team, transport: { profile: 'relay-only', relay: { url: fileUrl(path.join(ROOT, 'missing.git')), enabled: true } } };
  writeFileSync(path.join(WS, 'team.json'), JSON.stringify(only, null, 2) + '\n');
  result = await post('/api/sync', {});
  check('RS3 relay-only 拒绝', result.ok === false && /relay 不可达/.test(result.sync?.note || ''), JSON.stringify(result).slice(0, 220));
}

console.log('\n[RS4] 备份导出');
{
  const result = await post('/api/relay/backup', {});
  check('RS4 bundle 成功', result.ok === true && result.bytes > 0 && existsSync(result.file), JSON.stringify(result));
}

console.log('\n[RS5] relay-only 备份守门');
{
  rmSync(path.join(ROOT, 'local', 'coder', 'relay-backup.json'), { force: true });
  const only = { ...team, transport: { profile: 'relay-only', relay: { url: fileUrl(RELAY), enabled: true } } };
  writeFileSync(path.join(WS, 'team.json'), JSON.stringify(only, null, 2) + '\n');
  let result = await post('/api/sync', {});
  check('RS5 无备份阻断同步', result.ok === false && result.sync?.backupRequired === true, JSON.stringify(result).slice(0, 260));
  const made = await post('/api/relay/backup', {});
  check('RS5 导出备份', made.ok === true && made.bytes > 0, JSON.stringify(made));
  result = await post('/api/sync', {});
  check('RS5 备份后允许同步', result.ok === true && !result.sync?.backupRequired, JSON.stringify(result).slice(0, 260));
  const status = await (await fetch('http://127.0.0.1:59178/api/relay/status')).json();
  check('RS5 状态暴露 backupFresh', status.backupFresh === true && status.backupMaxAgeHours >= 1, JSON.stringify(status).slice(0, 260));
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
for (const fn of disposers) { try { fn(); } catch {} }
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
