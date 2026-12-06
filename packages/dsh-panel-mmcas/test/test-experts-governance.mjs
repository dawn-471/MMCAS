#!/usr/bin/env node
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { apply } from '../lib/index.js';

const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-experts-governance-'));
const WS = path.join(ROOT, 'ws');
const HOME = path.join(ROOT, 'expert-home');
mkdirSync(path.join(WS, 'tasks'), { recursive: true });
mkdirSync(path.join(WS, 'notices'), { recursive: true });
mkdirSync(path.join(WS, 'workspace', 'modeling'), { recursive: true });
writeFileSync(path.join(WS, 'tasks', 'T-001.md'), '---\nid: T-001\ntitle: governance\nstatus: doing\nowner: coder\n---\n' + 'x'.repeat(1000));
writeFileSync(path.join(WS, 'workspace', 'modeling', 'model.md'), 'model\n' + 'y'.repeat(1000));
const fake = path.join(ROOT, 'fake-dsh.cjs');
writeFileSync(fake, `
const fs = require('node:fs');
fs.writeFileSync('report.md', '# report\\nA finding\\n');
console.log(JSON.stringify({ type: 'session', sessionId: 's-gov' }));
console.log(JSON.stringify({ type: 'final', text: 'done' }));
process.exit(0);
`);
let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
async function waitPort(port, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try { const response = await fetch(`http://127.0.0.1:${port}/api/state`); if (response.ok) return true; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}
function writeTeam(budget) {
  const team = {
    version: 1,
    captain: 'coder',
    permissions: { mode: 'equal' },
    experts: {
      host: 'modeler',
      mode: 'notify',
      dshBin: fake,
      home: HOME,
      reviewer: { enabled: true, triggers: [], dailyBudgetCny: budget, timeoutMs: 10000 },
      guide: { enabled: true, triggers: [], dailyBudgetCny: 50 },
    },
  };
  writeFileSync(path.join(WS, 'team.json'), JSON.stringify(team, null, 2) + '\n');
  return team;
}
function notices() {
  try {
    return readdirSync(path.join(WS, 'notices')).filter((f) => f.endsWith('.md')).map((f) => readFileSync(path.join(WS, 'notices', f), 'utf8'));
  } catch { return []; }
}
async function api(port, method, p, body) {
  const r = await fetch(`http://127.0.0.1:${port}${p}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json().catch(() => null) };
}

writeTeam(0.001);
const port = 59160;
const disposers = [];
const ctx = {
  logger: { info() {}, warn() {}, error() {} },
  sessions: { list: () => [] },
  agents: { get: () => null },
  tokenMeter: { measure: () => ({ totalTokens: 0, surfaceTokens: 0, nodes: [] }) },
  on(event, fn) { if (event === 'dispose') disposers.push(fn); },
};
apply(ctx, { workspaceDir: WS, localDir: path.join(ROOT, 'local-modeler'), role: 'modeler', port, autoSync: false, a2a: false, expertHome: HOME });
await waitPort(port);

console.log('\n[EG1] 非 captain 不能绕过预算');
{
  const r = await api(port, 'POST', '/api/experts/run', { mode: 'reviewer', dimension: 'model', cardId: 'T-001', confirm: true });
  check('EG1 超预算需 captain', r.body?.ok === false && r.body?.needsCaptainApproval === true, JSON.stringify(r.body).slice(0, 300));
  const r2 = await api(port, 'POST', '/api/experts/run', { mode: 'reviewer', dimension: 'model', cardId: 'T-001', confirm: false });
  check('EG1 首次返回 needsConfirm+尚待批准', r2.body?.needsConfirm === true && r2.body?.needsCaptainApproval === true, JSON.stringify(r2.body).slice(0, 300));
}

console.log('\n[EG2] 非 captain 不能改预算/模式');
{
  const r = await api(port, 'PUT', '/api/audit/config', { maxFeeCny: 999 });
  check('EG2 guide/audit 预算 403', r.status === 403 && r.body?.ok === false, JSON.stringify(r.body));
  const team = writeTeam(0.001);
  const next = JSON.parse(JSON.stringify(team));
  next.experts.reviewer.dailyBudgetCny = 999;
  const r2 = await api(port, 'POST', '/api/team', next);
  check('EG2 team 预算 403', r2.status === 403 && r2.body?.ok === false, JSON.stringify(r2.body));
  const repo = JSON.parse(JSON.stringify(team));
  repo.repo = 'git@example/repo.git';
  const r3 = await api(port, 'POST', '/api/team', repo);
  check('EG2 非预算字段仍可改', r3.status === 200 && r3.body?.ok === true, JSON.stringify(r3.body).slice(0, 200));
}

console.log('\n[EG3] 专家报告通知 captain + owner/requester');
{
  writeTeam(100);
  const before = notices().length;
  const r = await api(port, 'POST', '/api/experts/run', { mode: 'reviewer', dimension: 'model', cardId: 'T-001', confirm: true });
  check('EG3 预算内可运行', r.body?.ok === true, JSON.stringify(r.body).slice(0, 300));
  const all = notices();
  const added = all.slice(before);
  check('EG3 通知已生成', added.length >= 2, JSON.stringify(added.map((t) => t.match(/^to: (.*)$/m)?.[1])));
  check('EG3 包含 captain/owner coder', added.some((t) => /^to: coder$/m.test(t)));
  check('EG3 包含 requester modeler', added.some((t) => /^to: modeler$/m.test(t)));
}

for (const fn of disposers) { try { fn(); } catch {} }
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
process.exit(fail === 0 ? 0 : 1);
