#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deriveStage, openAttention } from './stage.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, 'taskcard.mjs');
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-report-test-'));
let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
function run(tasks, args, env) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    env: { ...process.env, MMCAS_ROLE: undefined, ...(env || {}) },
  });
  return { code: result.status, out: ((result.stdout || '') + (result.stderr || '')).trim() };
}
function card(tasks, id) {
  const text = readFileSync(path.join(tasks, `${id}.md`), 'utf8');
  const fm = {};
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  for (const line of (match ? match[1] : '').split('\n')) {
    const index = line.indexOf(':');
    if (index > 0) fm[line.slice(0, index).trim()] = line.slice(index + 1).trim();
  }
  return { ...fm, body: text.replace(/^---\r?\n[\s\S]*?\r?\n---/, '').trim() };
}

const WS = path.join(ROOT, 'ws');
const TASKS = path.join(WS, 'tasks');
mkdirSync(TASKS, { recursive: true });
writeFileSync(path.join(WS, 'team.json'), JSON.stringify({
  version: 1,
  captain: 'coder',
  permissions: { mode: 'equal' },
}, null, 2) + '\n');

console.log('\n[R1] waiting / answer / ready');
{
  let result = run(TASKS, ['create', TASKS, '报告卡', '--owner', 'coder', '--priority', 'P0', '--as', 'coder']);
  check('R1 建卡', result.code === 0 && /T-C001/.test(result.out), result.out);
  result = run(TASKS, ['report', TASKS, 'T-C001', '--as', 'coder', '--state', 'waiting', '--question', '缺失值？', '--evidence', 'a.py:1']);
  check('R1 waiting OK', result.code === 0, result.out);
  const first = card(TASKS, 'T-C001');
  check('R1 waiting 行格式', /- \d{4}-\d{2}-\d{2} \d{2}:\d{2} \[coder\|waiting\] 问题：缺失值？ 证据：a.py:1/.test(first.body), first.body.slice(-120));
  check('R1 openAttention', openAttention(first)?.question === '缺失值？');
  result = run(TASKS, ['report', TASKS, 'T-C001', '--as', 'coder', '--state', 'waiting', '--question', 'again']);
  check('R1 二次 waiting 被拒', result.code !== 0 && /Attention/.test(result.out), result.out);
  result = run(TASKS, ['report', TASKS, 'T-C001', '--as', 'modeler', '--state', 'answer', '--note', '用中位数']);
  check('R1 任意角色回答 OK', result.code === 0, result.out);
  check('R1 answer 关闭 Attention', openAttention(card(TASKS, 'T-C001')) === null);
  result = run(TASKS, ['report', TASKS, 'T-C001', '--as', 'coder', '--state', 'ready', '--note', '完成']);
  check('R1 ready OK', result.code === 0, result.out);
  const stage = deriveStage({ ...card(TASKS, 'T-C001'), status: 'doing' }, { now: Date.now(), stallMin: 30 });
  check('R1 派生 ready-unflipped', stage.stage === 'ready-unflipped', stage.stage);
}

console.log('\n[R2] 校验与权限');
{
  let result = run(TASKS, ['report', TASKS, 'T-C001', '--as', 'writer', '--state', 'blocked', '--note', 'x']);
  check('R2 非 owner 报告被拒', result.code !== 0 && /captain/.test(result.out), result.out.slice(0, 100));
  result = run(TASKS, ['report', TASKS, 'T-C001', '--as', 'coder', '--state', 'waiting', '--note', '无问题']);
  check('R2 waiting 缺问题被拒', result.code !== 0 && /--question/.test(result.out), result.out);
  result = run(TASKS, ['report', TASKS, 'T-C001', '--as', 'coder', '--state', 'nope']);
  check('R2 非法 state 被拒', result.code !== 0 && /--state/.test(result.out), result.out);
  result = run(TASKS, ['report', TASKS, 'T-C001', '--as', 'coder', '--state', 'answer', '--note', 'x']);
  check('R2 无 Attention 不能 answer', result.code !== 0 && /没有未回答/.test(result.out), result.out);
}

console.log('\n[R3] 状态与阶段');
{
  let result = run(TASKS, ['update', TASKS, 'T-C001', 'doing', '--as', 'coder']);
  check('R3 认领', result.code === 0, result.out);
  result = run(TASKS, ['report', TASKS, 'T-C001', '--as', 'coder', '--state', 'blocked', '--note', '缺数据']);
  check('R3 blocked OK', result.code === 0, result.out);
  check('R3 blocked 阶段', deriveStage({ ...card(TASKS, 'T-C001'), status: 'doing' }, { now: Date.now() }).stage === 'blocked');
  result = run(TASKS, ['report', TASKS, 'T-C001', '--as', 'coder', '--state', 'failed', '--note', '报错']);
  check('R3 failed 阶段', deriveStage({ ...card(TASKS, 'T-C001'), status: 'doing' }, { now: Date.now() }).stage === 'failed');
  result = run(TASKS, ['update', TASKS, 'T-C001', 'done', '--as', 'coder']);
  check('R3 完成', result.code === 0, result.out);
  result = run(TASKS, ['report', TASKS, 'T-C001', '--as', 'coder', '--state', 'progress', '--note', 'x']);
  check('R3 done 卡拒绝报告', result.code !== 0 && /已完成/.test(result.out), result.out);
}

console.log('\n[R4] 旧文本兼容');
{
  const body = '## 进度记录\n- 2026-09-09 开始实现，数据格式确认。 (coder)\n\n## 批注\n';
  check('R4 旧文本不误判报告', deriveStage({ status: 'doing', updated: '2026-09-09', body }, { now: Date.parse('2026-11-14T12:00:00'), stallMin: 30 }).stage === 'stalled');
  check('R4 旧文本无 Attention', openAttention(body) === null);
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
