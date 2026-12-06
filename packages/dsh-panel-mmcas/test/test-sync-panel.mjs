#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { apply } from '../lib/index.js';

const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-sync-panel-'));
let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
function git(cwd, args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr || result.stdout}`);
  return (result.stdout || '').trim();
}
function write(ws, rel, text) {
  const file = path.join(ws, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}
async function waitPort(port, tries = 50) {
  for (let i = 0; i < tries; i++) {
    try { const response = await fetch(`http://127.0.0.1:${port}/api/state`); if (response.ok) return true; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

const remote = path.join(ROOT, 'remote.git');
git(ROOT, ['-c', 'init.defaultBranch=main', 'init', '--bare', remote]);
const ws = path.join(ROOT, 'ws');
git(ROOT, ['clone', remote, ws]);
git(ws, ['config', 'user.email', 'test@mmcas.local']);
git(ws, ['config', 'user.name', 'MMCAS Test']);
write(ws, 'tasks/T-001.md', '---\nid: T-001\nstatus: todo\n---\n');
write(ws, 'notices/.keep', '');
git(ws, ['add', '-A']);
git(ws, ['commit', '-m', 'init']);
git(ws, ['push', '-u', 'origin', 'main']);

const disposers = [];
const ctx = {
  logger: { info: () => {}, warn: () => {}, error: () => {} },
  sessions: { list: () => [] },
  agents: { get: () => null },
  tokenMeter: { measure: () => ({ totalTokens: 0, surfaceTokens: 0, nodes: [] }) },
  on: (event, fn) => { if (event === 'dispose') disposers.push(fn); },
};
apply(ctx, {
  workspaceDir: ws,
  localDir: path.join(ROOT, 'local'),
  role: 'coder',
  port: 59050,
  autoSync: true,
  syncIntervalSec: 600,
  a2a: false,
});
await waitPort(59050);

async function sync() {
  const response = await fetch('http://127.0.0.1:59050/api/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  return response.json();
}
async function state() {
  const response = await fetch('http://127.0.0.1:59050/api/state');
  return response.json();
}

console.log('\n[SY1] 计时 + ls-remote 跳过');
{
  const result = await sync();
  check('SY1 sync ok', result.ok === true, JSON.stringify(result.sync || {}).slice(0, 160));
  check('SY1 phases 存在', result.sync?.phases && typeof result.sync.phases.lsRemoteMs === 'number', JSON.stringify(result.sync?.phases || {}));
  check('SY1 远端未变 -> 跳过 fetch', result.sync?.phases?.fetchMs === 0, JSON.stringify(result.sync?.phases || {}));
}

console.log('\n[SY2] 远端变更 -> fetch/merge');
{
  const peer = path.join(ROOT, 'peer');
  git(ROOT, ['clone', remote, peer]);
  git(peer, ['config', 'user.email', 'peer@mmcas.local']);
  git(peer, ['config', 'user.name', 'MMCAS Peer']);
  write(peer, 'tasks/T-002.md', '---\nid: T-002\nstatus: todo\n---\n');
  git(peer, ['add', '-A']);
  git(peer, ['commit', '-m', 'peer card']);
  git(peer, ['push', 'origin', 'main']);
  const result = await sync();
  check('SY2 sync ok', result.ok === true, JSON.stringify(result.sync || {}).slice(0, 160));
  check('SY2 fetch 耗时 > 0', result.sync?.phases?.fetchMs > 0, JSON.stringify(result.sync?.phases || {}));
  check('SY2 合并提示', /并入远端/.test(result.sync?.note || ''), result.sync?.note);
}

console.log('\n[SY3] 文件变更触发 event 同步');
{
  await new Promise((resolve) => setTimeout(resolve, 3600));
  const before = await state();
  write(ws, 'tasks/T-003.md', '---\nid: T-003\nstatus: todo\n---\n');
  await new Promise((resolve) => setTimeout(resolve, 3000));
  const after = await state();
  check('SY3 reason=event', after.sync?.reason === 'event', JSON.stringify(after.sync || {}).slice(0, 160));
  check('SY3 lastRunAt 更新', after.sync?.lastRunAt && after.sync.lastRunAt !== before.sync?.lastRunAt, `${before.sync?.lastRunAt} -> ${after.sync?.lastRunAt}`);
  check('SY3 hint 计数存在', after.sync?.hint && typeof after.sync.hint.sent === 'number', JSON.stringify(after.sync?.hint || {}));
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
for (const fn of disposers) { try { fn(); } catch {} }
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
