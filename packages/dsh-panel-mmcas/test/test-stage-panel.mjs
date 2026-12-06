#!/usr/bin/env node
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { apply } from '../lib/index.js';

const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-stage-panel-'));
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
function writeCard(ws, id, { status = 'doing', body = '' } = {}) {
  writeFileSync(path.join(ws, 'tasks', `${id}.md`), `---\nid: ${id}\ntitle: ${id}\nstatus: ${status}\nowner: coder\npriority: P1\ncreated: 2026-11-14\nupdated: 2026-11-14\ndeps: []\n---\n## 目标\n${id}\n\n## 产出物\n- [ ]\n\n## 进度记录\n${body}\n\n## 批注\n`);
}

const WS = path.join(ROOT, 'ws');
mkdirSync(path.join(WS, 'tasks'), { recursive: true });
mkdirSync(path.join(WS, 'notices'), { recursive: true });
writeCard(WS, 'T-001', {
  status: 'doing',
  body: '- 2026-11-14 10:00 [coder|waiting] 问题：缺失值怎么处理？ 证据：a.py:1\n',
});

const disposers = [];
const ctx = {
  logger: { info: () => {}, warn: () => {}, error: () => {} },
  sessions: { list: () => [] },
  agents: { get: () => null },
  tokenMeter: { measure: () => ({ totalTokens: 0, surfaceTokens: 0, nodes: [] }) },
  on: (event, fn) => { if (event === 'dispose') disposers.push(fn); },
};
apply(ctx, { workspaceDir: WS, localDir: path.join(ROOT, 'local'), role: 'coder', port: 59020, autoSync: false, a2a: false });
await waitPort(59020);

async function state() {
  const response = await fetch('http://127.0.0.1:59020/api/state');
  return response.json();
}

console.log('\n[SP1] /api/state 阶段');
{
  const data = await state();
  const card = (data.cards || []).find((item) => item.id === 'T-001');
  check('SP1 card.stage=awaiting-answer', card?.stage === 'awaiting-answer', JSON.stringify(card || {}));
  check('SP1 card.stageLabel', card?.stageLabel === '等待回答', card?.stageLabel);
  check('SP1 attention 列表', (data.attention || []).some((item) => item.id === 'T-001'), JSON.stringify(data.attention || []));
  check('SP1 attention question', (data.attention || []).find((item) => item.id === 'T-001')?.question === '缺失值怎么处理？');
}

console.log('\n[SP2] answer 关闭 + ready');
{
  writeCard(WS, 'T-001', {
    status: 'doing',
    body: '- 2026-11-14 10:00 [coder|waiting] 问题：缺失值怎么处理？\n- 2026-11-14 10:10 [modeler|answer] 用中位数\n- 2026-11-14 10:20 [coder|ready] 完成\n',
  });
  const data = await state();
  const card = (data.cards || []).find((item) => item.id === 'T-001');
  check('SP2 stage=ready-unflipped', card?.stage === 'ready-unflipped', JSON.stringify(card || {}));
  const ready = (data.attention || []).find((item) => item.id === 'T-001');
  check('SP2 仍待处理（待落 done）', !!ready && !ready.question, JSON.stringify(ready || {}));
}

console.log('\n[SP3] /api/tasks 带 stage');
{
  const response = await fetch('http://127.0.0.1:59020/api/tasks');
  const data = await response.json();
  const card = (data.cards || []).find((item) => item.id === 'T-001');
  check('SP3 stage 存在', card?.stage === 'ready-unflipped', JSON.stringify(card || {}));
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
for (const fn of disposers) { try { fn(); } catch {} }
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
