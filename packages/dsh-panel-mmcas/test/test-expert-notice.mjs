#!/usr/bin/env node
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { apply } from '../lib/index.js';

const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-expert-notice-'));
const WS = path.join(ROOT, 'ws');
const HOME = path.join(ROOT, 'expert-home');
mkdirSync(path.join(WS, 'tasks'), { recursive: true });
mkdirSync(path.join(WS, 'notices'), { recursive: true });
mkdirSync(path.join(WS, 'workspace', 'modeling'), { recursive: true });
writeFileSync(path.join(WS, 'workspace', 'modeling', 'm.md'), 'm\n' + 'x'.repeat(800));
const fake = path.join(ROOT, 'fake.cjs');
writeFileSync(fake, "const fs=require('node:fs');fs.writeFileSync('report.md','# report\\nA finding\\n');console.log(JSON.stringify({type:'session',sessionId:'s-notice'}));console.log(JSON.stringify({type:'final',text:'done'}));process.exit(0);\n");
const noticeId = 'N-20261117-090000-aa';
writeFileSync(path.join(WS, 'notices', noticeId + '.md'), [
  '---',
  'id: ' + noticeId,
  'from: modeler',
  'to: reviewer',
  'kind: info',
  'urgency: normal',
  'scope: T-001',
  'status: pending',
  'at: 2026-11-17T09:00:00.000Z',
  '---',
  '## 正文',
  JSON.stringify({ dimension: 'model', cardId: 'T-001', note: 'notice expert request' }),
  '',
].join('\n'));
writeFileSync(path.join(WS, 'team.json'), JSON.stringify({
  version: 1,
  captain: 'coder',
  permissions: { mode: 'equal' },
  experts: {
    host: 'coder',
    mode: 'notify',
    dshBin: fake,
    home: HOME,
    reviewer: { enabled: true, triggers: [], dailyBudgetCny: 100, timeoutMs: 10000 },
    guide: { enabled: true, triggers: [], dailyBudgetCny: 50 },
  },
}, null, 2) + '\n');
let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
async function waitPort(port, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/api/state`); if (r.ok) return true; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}
const port = 59170;
const disposers = [];
const ctx = {
  logger: { info() {}, warn() {}, error() {} },
  sessions: { list: () => [] },
  agents: { get: () => null },
  tokenMeter: { measure: () => ({ totalTokens: 0, surfaceTokens: 0, nodes: [] }) },
  on(event, fn) { if (event === 'dispose') disposers.push(fn); },
};
apply(ctx, { workspaceDir: WS, localDir: path.join(ROOT, 'local'), role: 'coder', port, autoSync: false, a2a: false, expertHome: HOME });
await waitPort(port);
const r = await fetch(`http://127.0.0.1:${port}/api/poller/now`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
const tick = await r.json();
console.log('  tick:', JSON.stringify(tick.tick?.notices || tick.tick?.note || {}).slice(0, 160));
await new Promise((resolve) => setTimeout(resolve, 2500));
const notice = readFileSync(path.join(WS, 'notices', noticeId + '.md'), 'utf8');
check('EN1 notice 标记 delivered', /^status: delivered$/m.test(notice), notice.slice(0, 160));
const reports = existsSync(path.join(WS, 'workspace', 'audit')) ? readdirSync(path.join(WS, 'workspace', 'audit')) : [];
check('EN2 专家报告已生成', reports.some((f) => /^AUDIT-model/.test(f)), JSON.stringify(reports));
check('EN3 jobs.jsonl 有记录', existsSync(path.join(WS, 'experts', 'jobs.jsonl')) && /reviewer/.test(readFileSync(path.join(WS, 'experts', 'jobs.jsonl'), 'utf8')));
for (const fn of disposers) { try { fn(); } catch {} }
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
process.exit(fail === 0 ? 0 : 1);
