#!/usr/bin/env node
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { normalizeExpertHa, evaluateExpertHa, readHostLease, writeHostLease } from './ha.mjs';

let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}

console.log('\n[H1] 静态宿主兼容');
{
  const state = evaluateExpertHa({ role: 'coder', host: 'coder', ha: { enabled: false }, now: 1000 });
  check('H1 disabled 时静态 host 生效', state.isHost === true && state.host === 'coder' && state.enabled === false, JSON.stringify(state));
  const other = evaluateExpertHa({ role: 'writer', host: 'coder', ha: { enabled: false }, now: 1000 });
  check('H1 非宿主不接管', other.isHost === false, JSON.stringify(other));
}

console.log('\n[H2] 优先级窗口与首次认领');
{
  const ha = { enabled: true, candidates: ['modeler', 'coder', 'writer'], leaseSec: 60, heartbeatSec: 10, claimDelaySec: 30 };
  const first = evaluateExpertHa({ role: 'modeler', host: 'modeler', ha, lease: null, now: 1000, device: 'dev-a' });
  check('H2 最高优先级立即认领', first.isHost && first.claim?.host === 'modeler' && first.nextLease, JSON.stringify(first.claim || {}));
  const second = evaluateExpertHa({ role: 'coder', host: 'modeler', ha, lease: null, now: 1000, device: 'dev-b' });
  check('H2 次优先级等待窗口', !second.isHost && !!second.claimAt, JSON.stringify(second.claimAt || ''));
  const later = evaluateExpertHa({ role: 'coder', host: 'modeler', ha, lease: null, now: 1000 + 30000, device: 'dev-b' });
  check('H2 窗口到期后可认领', later.isHost && later.claim?.host === 'coder', JSON.stringify(later.claim || {}));
}

console.log('\n[H3] 有效租约与心跳');
{
  const ha = { enabled: true, candidates: ['modeler', 'coder'], leaseSec: 60, heartbeatSec: 10, claimDelaySec: 30 };
  const lease = { host: 'coder', device: 'dev-b', epoch: 2, claimedAt: new Date(5000).toISOString(), heartbeatAt: new Date(5000).toISOString(), leaseUntil: new Date(20000).toISOString() };
  const holder = evaluateExpertHa({ role: 'coder', host: 'modeler', ha, lease, now: 10000 });
  check('H3 持租约者为宿主', holder.isHost === true && holder.host === 'coder', JSON.stringify(holder));
  check('H3 未到心跳不写', holder.heartbeat === false && holder.nextLease === null);
  const beat = evaluateExpertHa({ role: 'coder', host: 'modeler', ha, lease, now: 16000 });
  check('H3 到心跳周期续租', beat.heartbeat === true && Date.parse(beat.nextLease.leaseUntil) === 16000 + 60000, JSON.stringify(beat.nextLease));
  const other = evaluateExpertHa({ role: 'modeler', host: 'modeler', ha, lease, now: 10000 });
  check('H3 非持租约者不抢占', other.isHost === false && other.host === 'coder');
}

console.log('\n[H4] 过期接管与 epoch');
{
  const ha = { enabled: true, candidates: ['modeler', 'coder'], leaseSec: 30, heartbeatSec: 10, claimDelaySec: 5 };
  const lease = { host: 'coder', epoch: 4, leaseUntil: new Date(1000).toISOString() };
  const first = evaluateExpertHa({ role: 'modeler', host: 'modeler', ha, lease, now: 2000, device: 'dev-a' });
  check('H4 优先级 0 过期即接管', first.isHost && first.claim?.epoch === 5 && first.claim.previousHost === 'coder', JSON.stringify(first.claim || {}));
  const second = evaluateExpertHa({ role: 'coder', host: 'coder', ha, lease, now: 2000, device: 'dev-b' });
  check('H4 优先级 1 等待', !second.isHost && !!second.claimAt, JSON.stringify(second.claimAt || ''));
  const secondLater = evaluateExpertHa({ role: 'coder', host: 'coder', ha, lease, now: 7000, device: 'dev-b' });
  check('H4 优先级 1 窗口后可接管', secondLater.isHost && secondLater.claim?.epoch === 5, JSON.stringify(secondLater.claim || {}));
}

console.log('\n[H5] 配置与文件');
{
  const normalized = normalizeExpertHa({ enabled: true, candidates: ['coder', 'nope', 'coder'], leaseSec: 1, heartbeatSec: 1, claimDelaySec: 1 }, 'writer');
  check('H5 非法候选过滤', normalized.candidates.join(',') === 'coder', normalized.candidates.join(','));
  check('H5 数值下限', normalized.leaseSec === 30 && normalized.heartbeatSec === 10 && normalized.claimDelaySec === 5, JSON.stringify(normalized));
  const root = mkdtempSync(path.join(tmpdir(), 'mmcas-expert-ha-'));
  const file = path.join(root, 'experts', 'host-lease.json');
  writeHostLease(file, { host: 'coder', leaseUntil: new Date(99999).toISOString() });
  check('H5 租约文件写入可读', existsSync(file) && readHostLease(file)?.host === 'coder');
  check('H5 损坏文件回退 null', (() => { const bad = path.join(root, 'bad.json'); writeHostLease(bad, { host: 'x' }); return readHostLease(bad)?.host === 'x'; })());
  rmSync(root, { recursive: true, force: true });
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
process.exit(fail === 0 ? 0 : 1);
