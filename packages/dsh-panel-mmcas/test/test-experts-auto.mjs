#!/usr/bin/env node
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { apply } from '../lib/index.js';

const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-experts-auto-'));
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
function writeCard(ws, id, status = 'todo', owner = 'coder') {
  writeFileSync(path.join(ws, 'tasks', `${id}.md`), `---\nid: ${id}\ntitle: ${id}\nstatus: ${status}\nowner: ${owner}\npriority: P1\ncreated: 2026-11-15\nupdated: 2026-11-15\ndeps: []\n---\n## 目标\n${id}\n\n## 产出物\n- [ ]\n\n## 进度记录\n\n## 批注\n${'x'.repeat(600)}`);
}
function writeTeam(ws, budget) {
  writeFileSync(path.join(ws, 'team.json'), JSON.stringify({
    version: 1,
    captain: 'coder',
    permissions: { mode: 'equal' },
    experts: {
      host: 'coder',
      mode: 'auto',
      dshBin: path.join(ROOT, 'fake-dsh.cjs'),
      home: path.join(ROOT, 'expert-home'),
      reviewer: { enabled: true, triggers: ['card.done'], dailyBudgetCny: budget, timeoutMs: 10000 },
      guide: { enabled: true, triggers: ['card.created:P0'], dailyBudgetCny: 50 },
    },
  }, null, 2) + '\n');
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

const WS = makeWs();
writeTeam(WS, 10);
writeCard(WS, 'T-001', 'todo');
const fake = path.join(ROOT, 'fake-dsh.cjs');
writeFileSync(fake, `
const fs = require('node:fs');
fs.writeFileSync('report.md', '# Auto report\\n\\nA: auto finding\\n');
console.log(JSON.stringify({ type: 'session', sessionId: 's-auto' }));
console.log(JSON.stringify({ type: 'status', phase: 'step_end', usage: { inputTokens: 2, outputTokens: 3, totalTokens: 5 } }));
console.log(JSON.stringify({ type: 'final', text: 'done' }));
process.exit(0);
`);

const disposers = [];
const ctx = {
  logger: { info: () => {}, warn: () => {}, error: () => {} },
  sessions: { list: () => [] },
  agents: { get: () => null },
  tokenMeter: { measure: () => ({ totalTokens: 0, surfaceTokens: 0, nodes: [] }) },
  on: (event, fn) => { if (event === 'dispose') disposers.push(fn); },
};
apply(ctx, { workspaceDir: WS, localDir: path.join(ROOT, 'local'), role: 'coder', port: 59170, autoSync: false, a2a: false, expertHome: path.join(ROOT, 'expert-home') });
await waitFor(async () => { try { return (await fetch('http://127.0.0.1:59170/api/experts/status')).ok ? true : null; } catch { return null; } });
async function scan() {
  const response = await fetch('http://127.0.0.1:59170/api/experts/scan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  return response.json();
}
async function status() {
  const response = await fetch('http://127.0.0.1:59170/api/experts/status');
  return response.json();
}
async function outbox() {
  const response = await fetch('http://127.0.0.1:59170/api/outbox');
  return response.json();
}
function reports() {
  const dir = path.join(WS, 'workspace', 'audit');
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.md')) : [];
}

console.log('\n[AU1] auto 触发执行');
{
  await scan();
  writeCard(WS, 'T-002', 'todo');
  await scan();
  writeCard(WS, 'T-002', 'done');
  const result = await scan();
  check('AU1 auto-queued', result.triggers?.some((t) => t.rule === 'card.done' && t.action === 'auto-queued' && t.dimension === 'code'), JSON.stringify(result.triggers || []));
  const report = await waitFor(() => reports().length ? reports()[0] : null);
  check('AU1 报告生成', !!report, JSON.stringify(reports()));
  const st = await status();
  check('AU1 job auto/ready', st.jobs?.reviewer?.some((job) => job.status === 'ready' && job.trigger === 'auto' && job.dimension === 'code'), JSON.stringify(st.jobs?.reviewer || []));
  check('AU1 requester auto', st.jobs?.reviewer?.some((job) => job.requester === 'auto'), JSON.stringify(st.jobs?.reviewer || []));
  const ob = await outbox();
  check('AU1 expert outbox done', ob.items?.some((item) => item.kind === 'expert' && item.state === 'done' && item.payload?.trigger === 'auto'), JSON.stringify(ob.items || []));
}

console.log('\n[AU2] auto 预算守门');
{
  writeTeam(WS, 0.0001);
  const before = reports().length;
  writeCard(WS, 'T-003', 'todo');
  await scan();
  writeCard(WS, 'T-003', 'done');
  const result = await scan();
  check('AU2 auto-queued', result.triggers?.some((t) => t.rule === 'card.done' && t.action === 'auto-queued'), JSON.stringify(result.triggers || []));
  await waitFor(async () => {
    const ob = await outbox();
    return ob.items?.some((item) => item.kind === 'expert' && item.state === 'failed' && item.payload?.cardId === 'T-003') ? true : null;
  }, 5000);
  const ob = await outbox();
  check('AU2 expert failed(budget)', ob.items?.some((item) => item.kind === 'expert' && item.state === 'failed' && item.payload?.cardId === 'T-003'), JSON.stringify(ob.items || []));
  check('AU2 未生成新报告', reports().length === before, `${before} -> ${reports().length}`);
  const notices = readdirSync(path.join(WS, 'notices')).filter((f) => f.endsWith('.md'));
  const text = notices.map((f) => readFileSync(path.join(WS, 'notices', f), 'utf8')).join('\n');
  check('AU2 预算通知', /需预算确认/.test(text), text.slice(0, 200));
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
for (const fn of disposers) { try { fn(); } catch {} }
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
