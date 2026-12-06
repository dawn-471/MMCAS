#!/usr/bin/env node
import { deriveStage, latestReport, openAttention, parseReports } from './stage.mjs';

let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
function stage(card, options = {}) {
  return deriveStage(card, { now: Date.parse('2026-11-14T12:00:00'), stallMin: 30, ...options });
}
function line(at, role, state, text) {
  return `- ${at} [${role}|${state}] ${text}`;
}

console.log('\n[S1] 解析');
{
  const body = [
    '## 进度记录',
    line('2026-11-14 10:00', 'coder', 'progress', '开始'),
    line('2026-11-14 10:10', 'coder', 'waiting', '问题：缺失值？ 证据：a.py:1'),
    '旧自由文本不匹配',
    line('2026-11-14 10:20', 'modeler', 'answer', '用中位数'),
    line('2026-11-14 10:30', 'coder', 'ready', '完成'),
  ].join('\n');
  const reports = parseReports(body);
  check('S1 解析 4 条', reports.length === 4, String(reports.length));
  check('S1 最新报告 ready', latestReport(body)?.state === 'ready');
  check('S1 answer 已关闭 Attention', openAttention(body) === null);
}

console.log('\n[S2] Attention');
{
  const body = line('2026-11-14 10:10', 'coder', 'waiting', '问题：缺失值？ 证据：a.py:1');
  const attention = openAttention(body);
  check('S2 未回答问题', attention?.question === '缺失值？', JSON.stringify(attention));
  check('S2 awaiting-answer', stage({ status: 'doing', body }).stage === 'awaiting-answer');
  const closed = `${body}\n${line('2026-11-14 10:20', 'modeler', 'answer', '用中位数')}`;
  check('S2 answer 关闭', openAttention(closed) === null);
}

console.log('\n[S3] 基本阶段');
{
  check('S3 done', stage({ status: 'done', body: '' }).stage === 'done');
  check('S3 blocked', stage({ status: 'doing', body: line('2026-11-14 11:50', 'coder', 'blocked', '缺数据') }).stage === 'blocked');
  check('S3 failed', stage({ status: 'doing', body: line('2026-11-14 11:50', 'coder', 'failed', '报错') }).stage === 'failed');
  check('S3 ready-unflipped', stage({ status: 'doing', body: line('2026-11-14 11:50', 'coder', 'ready', '完成') }).stage === 'ready-unflipped');
  check('S3 working', stage({ status: 'doing', body: line('2026-11-14 11:50', 'coder', 'progress', '跑实验') }).stage === 'working');
  check('S3 stalled', stage({ status: 'doing', body: line('2026-11-14 10:00', 'coder', 'progress', '跑实验') }).stage === 'stalled');
  check('S3 queued', stage({ status: 'todo', body: '' }).stage === 'queued');
  check('S3 waiting-deps', stage({ status: 'todo', body: '' }, { depsPending: ['T-C002'] }).stage === 'waiting-deps');
  check('S3 delivery-failed', stage({ status: 'doing', body: '' }, { deliveryFailed: true }).stage === 'delivery-failed');
  check('S3 unknown', stage({ status: 'weird', body: '' }).stage === 'unknown');
}

console.log('\n[S4] 优先级');
{
  const body = line('2026-11-14 10:00', 'coder', 'waiting', '问题：x');
  check('S4 attention 高于 stalled', stage({ status: 'doing', body }).stage === 'awaiting-answer');
  const failedBody = line('2026-11-14 11:50', 'coder', 'failed', 'x');
  check('S4 failed 高于 stalled', stage({ status: 'doing', body: failedBody }).stage === 'failed');
  check('S4 delivery-failed 优先于 working', stage({ status: 'doing', body: '' }, { deliveryFailed: true }).stage === 'delivery-failed');
}

console.log('\n[S5] needsPerson');
{
  check('S5 awaiting-answer 需人', stage({ status: 'doing', body: line('2026-11-14 11:50', 'coder', 'waiting', '问题：x') }).needsPerson === true);
  check('S5 working 不需人', stage({ status: 'doing', body: line('2026-11-14 11:50', 'coder', 'progress', 'x') }).needsPerson === false);
  check('S5 queued 不需人', stage({ status: 'todo', body: '' }).needsPerson === false);
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
process.exit(fail === 0 ? 0 : 1);
