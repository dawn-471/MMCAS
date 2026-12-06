#!/usr/bin/env node
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply } from '../lib/index.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORE = path.resolve(HERE, '..', '..', 'core');
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-handoff-'));
let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
async function waitPort(port, tries = 50) {
  for (let i = 0; i < tries; i++) {
    try { const response = await fetch(`http://127.0.0.1:${port}/api/state`); if (response.ok) return true; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

const WS = path.join(ROOT, 'ws');
mkdirSync(path.join(WS, 'tasks'), { recursive: true });
mkdirSync(path.join(WS, 'notices'), { recursive: true });
writeFileSync(path.join(WS, 'team.json'), JSON.stringify({ version: 1, repo: '', tailscale: { enabled: false }, captain: 'modeler', deputy: 'writer', permissions: { mode: 'equal' }, experts: { host: '', mode: 'observe' } }, null, 2) + '\n');
writeFileSync(path.join(WS, 'tasks', 'T-001.md'), `---\nid: T-001\ntitle: handoff\nstatus: doing\nowner: coder\ncreatedBy: coder\npriority: P1\ncreated: 2026-11-16\nupdated: 2026-11-16\ndeps: []\n---\n## 目标\nhandoff\n\n## 产出物\n- [ ]\n\n## 进度记录\n\n## 批注\n`);
writeFileSync(path.join(WS, 'tasks', 'T-002.md'), `---\nid: T-002\ntitle: done\nstatus: done\nowner: coder\ncreatedBy: coder\npriority: P1\ncreated: 2026-11-16\nupdated: 2026-11-16\ndeps: []\n---\n## 目标\ndone\n\n## 产出物\n- [x]\n\n## 进度记录\n\n## 批注\n`);

const disposers = [];
const ctx = {
  logger: { info: () => {}, warn: () => {}, error: () => {} },
  sessions: { list: () => [] },
  agents: { get: () => null },
  tokenMeter: { measure: () => ({ totalTokens: 0, surfaceTokens: 0, nodes: [] }) },
  on: (event, fn) => { if (event === 'dispose') disposers.push(fn); },
};
apply(ctx, { workspaceDir: WS, localDir: path.join(ROOT, 'local'), role: 'coder', port: 59174, autoSync: false, a2a: false, coreDir: CORE });
await waitPort(59174);

async function post(p, body) {
  const response = await fetch(`http://127.0.0.1:59174${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  return response.json();
}

console.log('\n[HO1] owner 转交 + 通知 + 进度行');
{
  let result = await post('/api/tasks/handoff', { id: 'T-001', to: 'modeler', reason: '需要建模确认' });
  check('HO1 转交成功', result.ok === true && result.owner === 'modeler', JSON.stringify(result).slice(0, 200));
  const text = readFileSync(path.join(WS, 'tasks', 'T-001.md'), 'utf8');
  check('HO1 owner 已改', /^owner: modeler$/m.test(text));
  check('HO1 进度行', /\[coder\|handoff\] 转交给 modeler：需要建模确认/.test(text), text.match(/handoff.*/)?.[0] || '');
  check('HO1 通知已发', !!result.notice, JSON.stringify(result.notice));
}

console.log('\n[HO2] 校验');
{
  let result = await post('/api/tasks/handoff', { id: 'T-001', to: 'modeler' });
  check('HO2 同 owner 拒绝', result.ok === false, JSON.stringify(result));
  result = await post('/api/tasks/handoff', { id: 'T-001', to: 'nobody' });
  check('HO2 非法 owner 拒绝', result.ok === false, JSON.stringify(result));
  result = await post('/api/tasks/handoff', { id: 'T-002', to: 'modeler' });
  check('HO2 done 卡拒绝', result.ok === false, JSON.stringify(result));
  result = await post('/api/tasks/handoff', { id: 'T-404', to: 'modeler' });
  check('HO2 不存在拒绝', result.ok === false, JSON.stringify(result));
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
for (const fn of disposers) { try { fn(); } catch {} }
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
