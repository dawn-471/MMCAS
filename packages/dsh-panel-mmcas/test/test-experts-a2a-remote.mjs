#!/usr/bin/env node
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply } from '../lib/index.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORE = path.resolve(HERE, '..', '..', 'core');

const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-experts-a2a-remote-'));
let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
function makeWs() {
  const ws = path.join(ROOT, 'ws');
  mkdirSync(path.join(ws, 'tasks'), { recursive: true });
  mkdirSync(path.join(ws, 'notices'), { recursive: true });
  mkdirSync(path.join(ws, 'memory'), { recursive: true });
  return ws;
}
async function waitFor(fn, timeoutMs = 8000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await fn();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  return null;
}
async function start(port, role, a2a) {
  const disposers = [];
  const ctx = {
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    sessions: { list: () => [] },
    agents: { get: () => null },
    tokenMeter: { measure: () => ({ totalTokens: 0, surfaceTokens: 0, nodes: [] }) },
    on: (event, fn) => { if (event === 'dispose') disposers.push(fn); },
  };
  apply(ctx, {
    workspaceDir: WS,
    localDir: path.join(ROOT, 'local-' + role),
    role,
    port,
    autoSync: false,
    coreDir: CORE,
    expertHome: path.join(ROOT, 'expert-home'),
    a2a,
  });
  await waitFor(async () => { try { return (await fetch(`http://127.0.0.1:${port}/api/state`)).ok ? true : null; } catch { return null; } });
  await waitFor(async () => {
    try { const r = await fetch(`http://127.0.0.1:${port}/api/a2a/status`); const j = await r.json(); return j.running ? true : null; } catch { return null; }
  });
  return {
    async post(p, body) {
      const response = await fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
      return response.json();
    },
    async get(p) { const response = await fetch(`http://127.0.0.1:${port}${p}`); return response.json(); },
    dispose() { for (const fn of disposers) { try { fn(); } catch {} } },
  };
}

const WS = makeWs();
writeFileSync(path.join(WS, 'tasks', 'T-001.md'), '---\nid: T-001\ntitle: remote audit\nstatus: done\nowner: coder\n---\n' + 'x'.repeat(1200));
writeFileSync(path.join(WS, 'memory', '2026-11-15.md'), '## 10:00\n' + 'y'.repeat(300));
const fake = path.join(ROOT, 'fake-dsh.cjs');
writeFileSync(fake, `
const fs = require('node:fs');
fs.writeFileSync('report.md', '# Remote A2A report\\n\\nA: remote finding\\n');
console.log(JSON.stringify({ type: 'session', sessionId: 's-remote' }));
console.log(JSON.stringify({ type: 'status', phase: 'step_end', usage: { inputTokens: 2, outputTokens: 3, totalTokens: 5 } }));
console.log(JSON.stringify({ type: 'final', text: 'done' }));
process.exit(0);
`);
writeFileSync(path.join(WS, 'team.json'), JSON.stringify({
  version: 1,
  captain: 'modeler',
  permissions: { mode: 'equal' },
  experts: {
    host: 'coder',
    mode: 'notify',
    dshBin: fake,
    home: path.join(ROOT, 'expert-home'),
    reviewer: { enabled: true, triggers: ['card.done'], dailyBudgetCny: 10, timeoutMs: 10000 },
    guide: { enabled: true, triggers: ['card.created:P0'], dailyBudgetCny: 50 },
  },
}, null, 2) + '\n');

const host = await start(59180, 'coder', { token: 'shared-token', bind: '127.0.0.1', port: 19530 });
const remote = await start(59181, 'modeler', {
  token: 'shared-token',
  bind: '127.0.0.1',
  port: 19531,
  peers: { coder: { ip: '127.0.0.1', port: 19530, online: true } },
});

console.log('\n[ER1] 远端 → 专家 host');
{
  const send = await remote.post('/api/a2a/send', {
    to: 'reviewer',
    kind: 'query',
    scope: 'T-001',
    body: JSON.stringify({ dimension: 'model', cardId: 'T-001', note: 'remote check' }),
  });
  check('ER1 a2a 发送成功', send.ok === true && send.mode === 'a2a', JSON.stringify(send).slice(0, 160));
  const report = await waitFor(() => {
    const dir = path.join(WS, 'workspace', 'audit');
    if (!existsSync(dir)) return null;
    const files = readdirSync(dir).filter((f) => f.endsWith('.md'));
    return files.length ? files[0] : null;
  }, 8000);
  check('ER1 远端触发报告', !!report, JSON.stringify(report));
  const status = await host.get('/api/experts/status');
  check('ER1 job requester=modeler', status.jobs?.reviewer?.some((job) => job.status === 'ready' && job.requester === 'modeler' && job.trigger === 'a2a'), JSON.stringify(status.jobs?.reviewer || []));
}

console.log('\n[ER2] 专家 token 轮换');
{
  const rotated = await host.post('/api/a2a/tokens/rotate', { role: 'reviewer' });
  check('ER2 rotate ok', rotated.ok === true && rotated.role === 'reviewer', JSON.stringify(rotated).slice(0, 160));
  const tokens = JSON.parse(readFileSync(path.join(ROOT, 'local-coder', 'a2a-tokens.json'), 'utf8'));
  check('ER2 token 落盘', typeof tokens.reviewer === 'string' && tokens.reviewer.length > 10, Object.keys(tokens).join(','));
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
host.dispose();
remote.dispose();
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
