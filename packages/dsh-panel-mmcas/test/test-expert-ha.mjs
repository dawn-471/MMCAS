#!/usr/bin/env node
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { apply } from '../lib/index.js';

const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-expert-ha-panel-'));
const WS = path.join(ROOT, 'ws');
mkdirSync(path.join(WS, 'tasks'), { recursive: true });
mkdirSync(path.join(WS, 'notices'), { recursive: true });
mkdirSync(path.join(WS, 'experts'), { recursive: true });
let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
function writeTeam(extra = {}) {
  writeFileSync(path.join(WS, 'team.json'), JSON.stringify({
    version: 1,
    captain: 'coder',
    permissions: { mode: 'equal' },
    experts: {
      host: 'coder',
      mode: 'observe',
      ha: {
        enabled: true,
        candidates: ['coder', 'modeler'],
        leaseSec: 60,
        heartbeatSec: 10,
        claimDelaySec: 5,
        ...extra,
      },
      guide: { enabled: true, triggers: [], dailyBudgetCny: 50 },
      reviewer: { enabled: true, triggers: [], dailyBudgetCny: 30 },
    },
  }, null, 2) + '\n');
}
function writeLease(lease) {
  writeFileSync(path.join(WS, 'experts', 'host-lease.json'), JSON.stringify({ version: 1, ...lease }, null, 2) + '\n');
}
function readLease() {
  try { return JSON.parse(readFileSync(path.join(WS, 'experts', 'host-lease.json'), 'utf8')); } catch { return null; }
}
async function waitPort(port, tries = 50) {
  for (let i = 0; i < tries; i++) {
    try { const response = await fetch(`http://127.0.0.1:${port}/api/state`); if (response.ok) return true; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}
async function start(port, role) {
  const disposers = [];
  const ctx = {
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    sessions: { list: () => [] },
    agents: { get: () => null },
    tokenMeter: { measure: () => ({ totalTokens: 0, surfaceTokens: 0, nodes: [] }) },
    on: (event, fn) => { if (event === 'dispose') disposers.push(fn); },
  };
  apply(ctx, { workspaceDir: WS, localDir: path.join(ROOT, 'local-' + role), role, port, autoSync: false, a2a: false });
  await waitPort(port);
  return {
    async scan() { const r = await fetch(`http://127.0.0.1:${port}/api/experts/scan`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); return r.json(); },
    async status() { const r = await fetch(`http://127.0.0.1:${port}/api/experts/status`); return r.json(); },
    dispose() { for (const fn of disposers) { try { fn(); } catch {} } },
  };
}

console.log('\n[EH1] 最高优先级无租约时认领');
writeTeam();
{
  const coder = await start(59070, 'coder');
  const scan = await coder.scan();
  const status = await coder.status();
  const lease = readLease();
  check('EH1 coder 成为宿主', status.isHost === true && status.host === 'coder', JSON.stringify(status));
  check('EH1 租约落盘', lease?.host === 'coder' && Date.parse(lease.leaseUntil) > Date.now(), JSON.stringify(lease));
  check('EH1 scan 不被跳过', scan.ok === true && scan.host === 'coder', JSON.stringify(scan));
  const modeler = await start(59071, 'modeler');
  const modelerStatus = await modeler.status();
  const modelerScan = await modeler.scan();
  check('EH1 次优先级不夺租约', modelerStatus.isHost === false && modelerStatus.host === 'coder', JSON.stringify(modelerStatus));
  check('EH1 次优先级 scan 跳过', modelerScan.skipped === 'not expert host', JSON.stringify(modelerScan));
  modeler.dispose();
  coder.dispose();
}

console.log('\n[EH2] 租约过期后接管');
{
  writeLease({
    host: 'coder',
    device: 'old',
    epoch: 2,
    claimedAt: new Date(Date.now() - 70000).toISOString(),
    heartbeatAt: new Date(Date.now() - 70000).toISOString(),
    leaseUntil: new Date(Date.now() - 1000).toISOString(),
  });
  const modeler = await start(59072, 'modeler');
  const modelerStatus = await modeler.status();
  check('EH2 窗口未到不认领', modelerStatus.isHost === false, JSON.stringify(modelerStatus));
  await new Promise((resolve) => setTimeout(resolve, 5600));
  const scan = await modeler.scan();
  const status = await modeler.status();
  const lease = readLease();
  check('EH2 过期 + 窗口后接管', status.isHost === true && status.host === 'modeler', JSON.stringify(status));
  check('EH2 epoch 递增', lease?.epoch === 3 && lease?.previousHost === 'coder', JSON.stringify(lease));
  check('EH2 接管事件落 jobs.jsonl', existsSync(path.join(WS, 'experts', 'jobs.jsonl'))
    && /expert-host/.test(readFileSync(path.join(WS, 'experts', 'jobs.jsonl'), 'utf8')));
  check('EH2 scan 成功', scan.ok === true && scan.host === 'modeler', JSON.stringify(scan));
  modeler.dispose();
}

console.log('\n[EH3] 租约心跳续期');
{
  writeLease({
    host: 'coder',
    device: 'coder-dev',
    epoch: 5,
    claimedAt: new Date(Date.now() - 20000).toISOString(),
    heartbeatAt: new Date(Date.now() - 20000).toISOString(),
    leaseUntil: new Date(Date.now() + 40000).toISOString(),
  });
  const coder = await start(59073, 'coder');
  const status = await coder.status();
  check('EH3 有效租约持有者', status.isHost === true && status.host === 'coder', JSON.stringify(status));
  await coder.scan();
  const lease = readLease();
  check('EH3 心跳已更新', Date.parse(lease.heartbeatAt) > Date.now() - 10000 && Date.parse(lease.leaseUntil) > Date.now() + 40000, JSON.stringify(lease));
  coder.dispose();
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
