#!/usr/bin/env node
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply } from '../lib/index.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORE = path.resolve(HERE, '..', '..', 'core');
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-experts-a2a-'));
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
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return null;
}

const WS = makeWs();
writeFileSync(path.join(WS, 'tasks', 'T-001.md'), '---\nid: T-001\ntitle: audit\nstatus: done\nowner: coder\n---\n' + 'x'.repeat(1200));
writeFileSync(path.join(WS, 'memory', '2026-11-15.md'), '## 10:00\n' + 'y'.repeat(300));
const fake = path.join(ROOT, 'fake-dsh.cjs');
writeFileSync(fake, `
const fs = require('node:fs');
fs.writeFileSync('report.md', '# A2A report\\n\\nA: finding via A2A\\n');
console.log(JSON.stringify({ type: 'session', sessionId: 's-a2a' }));
console.log(JSON.stringify({ type: 'status', phase: 'step_end', usage: { inputTokens: 2, outputTokens: 3, totalTokens: 5 } }));
console.log(JSON.stringify({ type: 'final', text: 'done' }));
process.exit(0);
`);
writeFileSync(path.join(WS, 'team.json'), JSON.stringify({
  version: 1,
  captain: 'coder',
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
  localDir: path.join(ROOT, 'local'),
  role: 'coder',
  port: 59160,
  autoSync: false,
  coreDir: CORE,
  expertHome: path.join(ROOT, 'expert-home'),
  a2a: { token: 'expert-a2a-token', bind: '127.0.0.1', port: 19520 },
});
await waitFor(async () => {
  try { const r = await fetch('http://127.0.0.1:59160/api/a2a/status'); const j = await r.json(); return j.running ? j : null; } catch { return null; }
});

console.log('\n[EA1] A2A → Reviewer 队列');
{
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const id = 'A-' + now.getUTCFullYear() + pad(now.getUTCMonth() + 1) + pad(now.getUTCDate()) + '-' + pad(now.getUTCHours()) + pad(now.getUTCMinutes()) + pad(now.getUTCSeconds()) + '-a1b2';
  const response = await fetch('http://127.0.0.1:19520/a2a/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer expert-a2a-token' },
    body: JSON.stringify({
      v: 1,
      id,
      from: 'coder',
      to: 'reviewer',
      kind: 'query',
      urgency: 'normal',
      scope: 'T-001',
      body: JSON.stringify({ dimension: 'model', cardId: 'T-001', note: 'check assumptions' }),
      at: new Date().toISOString(),
      ttl: 60,
    }),
  });
  const body = await response.json();
  check('EA1 accepted', response.status === 200 && body.ok === true && body.delivered === true, JSON.stringify(body));
  const report = await waitFor(() => {
    const dir = path.join(WS, 'workspace', 'audit');
    if (!existsSync(dir)) return null;
    const files = readdirSync(dir).filter((f) => f.endsWith('.md'));
    return files.length ? path.join(dir, files[0]) : null;
  }, 8000);
  check('EA1 报告生成', !!report && existsSync(report), report || '');
  const status = await (await fetch('http://127.0.0.1:59160/api/experts/status')).json();
  check('EA1 reviewer job ready', status.jobs?.reviewer?.some((job) => job.status === 'ready' && job.trigger === 'a2a'), JSON.stringify(status.jobs?.reviewer || []));
  const outbox = await (await fetch('http://127.0.0.1:59160/api/outbox')).json();
  check('EA1 expert entry done', outbox.items?.some((item) => item.kind === 'expert' && item.key === 'expert|' + id && item.state === 'done'), JSON.stringify(outbox.items || []));
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
for (const fn of disposers) { try { fn(); } catch {} }
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
