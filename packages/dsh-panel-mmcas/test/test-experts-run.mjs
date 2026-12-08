#!/usr/bin/env node
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { apply } from '../lib/index.js';

const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-experts-run-'));
let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
function write(rel, content) {
  const file = path.join(WS, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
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
mkdirSync(path.join(WS, 'memory'), { recursive: true });
write('tasks/T-001.md', '---\nid: T-001\ntitle: audit me\nstatus: doing\nowner: coder\n---\n' + 'x'.repeat(2000));
write('memory/coder/2026-11-15.md', '## 10:00\n' + 'y'.repeat(500));
write('workspace/modeling/model.md', 'model assumptions\n' + 'z'.repeat(1000));
write('workspace/code/a.py', 'print(1)\n');

const fake = path.join(ROOT, 'fake-dsh.cjs');
writeFileSync(fake, `
const fs = require('node:fs');
const readOnly = process.env.DSH_PERMISSION_MODE === 'read-only';
if (!readOnly) fs.writeFileSync('report.md', '# Fake report\\n\\nA: high finding\\nB: medium finding\\n');
console.log(JSON.stringify({ type: 'session', sessionId: 's-expert', cwd: process.cwd() }));
console.log(JSON.stringify({ type: 'status', phase: 'step_end', usage: { inputTokens: 3, outputTokens: 4, totalTokens: 7 } }));
console.log(JSON.stringify({ type: 'text', text: 'done' }));
console.log(JSON.stringify({ type: 'final', text: readOnly ? 'read-only final report' : 'done' }));
process.exit(0);
`);
const badFake = path.join(ROOT, 'bad-dsh.cjs');
writeFileSync(badFake, `
console.log(JSON.stringify({ type: 'session', sessionId: 's-bad' }));
console.log(JSON.stringify({ type: 'error', message: 'expert boom' }));
process.exit(1);
`);

const teamFile = path.join(WS, 'team.json');
function writeTeam(dshBin, budget) {
  writeFileSync(teamFile, JSON.stringify({
    version: 1,
    captain: 'coder',
    permissions: { mode: 'equal' },
    experts: {
      host: 'coder',
      mode: 'notify',
      dshBin,
      home: path.join(ROOT, 'expert-home'),
      reviewer: { enabled: true, triggers: ['card.done'], dailyBudgetCny: budget, timeoutMs: 10000 },
      guide: { enabled: true, triggers: ['card.created:P0'], dailyBudgetCny: 50 },
    },
  }, null, 2) + '\n');
}
writeTeam(fake, 0.001);

const disposers = [];
const ctx = {
  logger: { info: () => {}, warn: () => {}, error: () => {} },
  sessions: { list: () => [] },
  agents: { get: () => null },
  tokenMeter: { measure: () => ({ totalTokens: 0, surfaceTokens: 0, nodes: [] }) },
  on: (event, fn) => { if (event === 'dispose') disposers.push(fn); },
};
apply(ctx, { workspaceDir: WS, localDir: path.join(ROOT, 'local'), role: 'coder', port: 59150, autoSync: false, a2a: false, expertHome: path.join(ROOT, 'expert-home') });
await waitPort(59150);

async function run(body) {
  const response = await fetch('http://127.0.0.1:59150/api/experts/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return response.json();
}
async function status() {
  const response = await fetch('http://127.0.0.1:59150/api/experts/status');
  return response.json();
}

console.log('\n[XR1] 预算确认');
{
  const result = await run({ mode: 'reviewer', dimension: 'model', cardId: 'T-001', note: 'check assumptions' });
  check('XR1 needsConfirm', result.ok === false && result.needsConfirm === true, JSON.stringify(result).slice(0, 160));
  check('XR1 有估算', result.estimate > result.budget, `${result.estimate}/${result.budget}`);
  const jobs = (await status()).jobs?.reviewer || [];
  check('XR1 未创建 job', jobs.length === 0, JSON.stringify(jobs));
}

console.log('\n[XR2] 手动运行成功');
{
  const result = await run({ mode: 'reviewer', dimension: 'model', cardId: 'T-001', note: 'check assumptions', confirm: true });
  check('XR2 ok', result.ok === true, JSON.stringify(result).slice(0, 200));
  check('XR2 job ready', result.job?.status === 'ready', JSON.stringify(result.job || {}));
  check('XR2 report 路径', result.reportPath && existsSync(result.reportPath), result.reportPath);
  const report = readFileSync(result.reportPath, 'utf8');
  check('XR2 report 内容', /# Reviewer · model/.test(report) && /A: high finding/.test(report), report.slice(0, 160));
  check('XR2 sandbox 复制', existsSync(path.join(result.sandbox, 'tasks', 'T-001.md')));
  check('XR2 usage', result.usage?.totalTokens === 7, JSON.stringify(result.usage));
  const memoryFiles = readdirSync(path.join(WS, 'memory', 'coder')).filter((f) => f.endsWith('.md'));
  const memoryText = memoryFiles.map((f) => readFileSync(path.join(WS, 'memory', 'coder', f), 'utf8')).join('\n');
  check('XR2 专家记忆', /expert reviewer/.test(memoryText) && /T-001/.test(memoryText) && /audit\//.test(memoryText), memoryText.slice(-220));
  const jobLog = existsSync(path.join(WS, 'experts', 'jobs.jsonl')) ? readFileSync(path.join(WS, 'experts', 'jobs.jsonl'), 'utf8') : '';
  check('XR2 跨宿主任务日志', /"mode":"reviewer"/.test(jobLog) && /"cardId":"T-001"/.test(jobLog) && /"host":"coder"/.test(jobLog), jobLog.slice(-220));
  check('XR2 跨宿主日志不含本机绝对路径', !/[A-Za-z]:[\\/]/.test(jobLog) && !jobLog.includes('\\Users\\'), jobLog.slice(-220));
  const notices = readdirSync(path.join(WS, 'notices')).filter((f) => f.endsWith('.md'));
  check('XR2 通知', notices.length >= 1, JSON.stringify(notices));
  const st = await status();
  check('XR2 status jobs/spent', st.jobs?.reviewer?.length >= 1 && st.spentCny > 0, JSON.stringify({ spent: st.spentCny, jobs: st.jobs?.reviewer?.length }));
}

console.log('\n[XR3] 运行失败');
{
  writeTeam(badFake, 50);
  const result = await run({ mode: 'reviewer', dimension: 'code', cardId: 'T-001', confirm: true });
  check('XR3 ok=false', result.ok === false && /boom/.test(result.error || ''), JSON.stringify(result).slice(0, 160));
  check('XR3 job failed', result.job?.status === 'failed', JSON.stringify(result.job || {}));
  check('XR3 无报告', !result.reportPath, result.reportPath || '');
}

console.log('\n[XR4] 只读沙箱（final 文本作报告）');
{
  writeTeam(fake, 50);
  const result = await run({ mode: 'guide', dimension: 'direction', cardId: 'T-001', readOnly: true, confirm: true });
  check('XR4 ok', result.ok === true, JSON.stringify(result).slice(0, 200));
  check('XR4 permissionMode', result.job?.permissionMode === 'read-only', JSON.stringify(result.job || {}));
  const report = result.reportPath && existsSync(result.reportPath) ? readFileSync(result.reportPath, 'utf8') : '';
  check('XR4 使用 final 文本', /read-only final report/.test(report), report.slice(0, 160));
  check('XR4 忽略 report.md', !/A: high finding/.test(report), report.slice(0, 160));
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
for (const fn of disposers) { try { fn(); } catch {} }
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
