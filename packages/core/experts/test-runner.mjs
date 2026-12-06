#!/usr/bin/env node
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseExpertEvent, runExpert, summarizeEvents } from './runner.mjs';

const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-expert-runner-'));
let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
function writeFake(name, body) {
  const file = path.join(ROOT, name);
  writeFileSync(file, body);
  return file;
}

const okBin = writeFake('fake-ok.mjs', `
console.log(JSON.stringify({ type: 'session', sessionId: 's-fake', cwd: process.cwd() }));
console.log(JSON.stringify({ type: 'status', phase: 'step_end', usage: { inputTokens: 3, outputTokens: 4, totalTokens: 7 } }));
console.log(JSON.stringify({ type: 'text', text: 'OK' }));
console.log(JSON.stringify({ type: 'final', text: 'OK: ' + process.env.DSH_HOME + '|' + process.cwd() }));
process.exit(0);
`);

console.log('\n[ER1] 成功事件');
{
  const sandbox = path.join(ROOT, 'sandbox');
  mkdirSync(sandbox, { recursive: true });
  const events = [];
  const result = await runExpert({
    dshBin: okBin,
    profile: 'guide',
    task: 'test',
    cwd: sandbox,
    expertHome: 'C:/expert-home',
    timeoutMs: 5000,
    onEvent: (event) => events.push(event.type),
  });
  check('ER1 ok', result.ok === true && result.code === 0, `${result.code}`);
  check('ER1 sessionId', result.sessionId === 's-fake', result.sessionId);
  check('ER1 usage', result.usage.inputTokens === 3 && result.usage.outputTokens === 4 && result.usage.totalTokens === 7, JSON.stringify(result.usage));
  check('ER1 finalText/env/cwd', /OK: C:\/expert-home\|/.test(result.finalText), result.finalText);
  check('ER1 sandbox cwd', path.resolve(result.cwd).toLowerCase() === path.resolve(sandbox).toLowerCase(), result.cwd);
  check('ER1 onEvent', events.includes('session') && events.includes('final'), JSON.stringify(events));
}

console.log('\n[ER2] 失败退出');
{
  const badBin = writeFake('fake-bad.mjs', `
console.log(JSON.stringify({ type: 'session', sessionId: 's-bad' }));
console.log(JSON.stringify({ type: 'error', message: 'boom' }));
console.log(JSON.stringify({ type: 'final', text: 'partial' }));
process.exit(1);
`);
  const result = await runExpert({ dshBin: badBin, profile: 'reviewer', task: 'test', cwd: ROOT, timeoutMs: 5000 });
  check('ER2 ok=false', result.ok === false && result.code === 1, `${result.code}`);
  check('ER2 final 保留', result.finalText === 'partial', result.finalText);
  check('ER2 error', /boom/.test(result.error), result.error);
}

console.log('\n[ER3] 超时');
{
  const slowBin = writeFake('fake-slow.mjs', `
console.log(JSON.stringify({ type: 'session', sessionId: 's-slow' }));
setInterval(() => {}, 1000);
`);
  const result = await runExpert({ dshBin: slowBin, profile: 'guide', task: 'slow', cwd: ROOT, timeoutMs: 1200 });
  check('ER3 timedOut', result.timedOut === true && result.ok === false, `${result.timedOut}/${result.code}`);
  check('ER3 session 保留', result.sessionId === 's-slow', result.sessionId);
}

console.log('\n[ER4] 解析与校验');
{
  check('ER4 parse', parseExpertEvent('{"type":"final","text":"x"}')?.text === 'x');
  check('ER4 parse 非法', parseExpertEvent('not json') === null);
  const summary = summarizeEvents([
    { type: 'session', sessionId: 's1' },
    { type: 'status', usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 } },
    { type: 'status', usage: { inputTokens: 4, outputTokens: 5, totalTokens: 9 } },
    { type: 'final', text: 'done' },
  ]);
  check('ER4 usage 累加', summary.usage.totalTokens === 12 && summary.sessionId === 's1', JSON.stringify(summary.usage));
  let rejected = false;
  try { await runExpert({ dshBin: okBin, profile: 'nope', task: 'x' }); } catch { rejected = true; }
  check('ER4 非法 profile 拒绝', rejected);
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
