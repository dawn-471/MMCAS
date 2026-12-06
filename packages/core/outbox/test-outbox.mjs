#!/usr/bin/env node
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createOutbox } from './outbox.mjs';

const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-outbox-test-'));
let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
function store(name) {
  return createOutbox(path.join(ROOT, `${name}.json`));
}

console.log('\n[O1] 入队与合并');
{
  const o = store('enqueue');
  const a = o.enqueue({ kind: 'inject', stream: 'card:T-001', key: 'k1', payload: { n: 1 }, now: 0 });
  const b = o.enqueue({ kind: 'inject', stream: 'card:T-001', key: 'k1', payload: { n: 2 }, now: 0 });
  check('O1 同 key 合并', a.id === b.id && o.list().length === 1 && o.get(a.id).payload.n === 2);
  const c = o.enqueue({ kind: 'inject', stream: 'card:T-001', key: 'k2', now: 0 });
  check('O1 不同 key 入队', c.seq > a.seq && o.list().length === 2);
}

console.log('\n[O2] stream 保序');
{
  const o = store('order');
  const a1 = o.enqueue({ kind: 'inject', stream: 'card:A', key: 'a1', now: 0 });
  const a2 = o.enqueue({ kind: 'inject', stream: 'card:A', key: 'a2', now: 0 });
  o.enqueue({ kind: 'inject', stream: 'card:B', key: 'b1', now: 0 });
  let due = o.due(0);
  check('O2 每条 stream 只出队首', due.length === 2 && due.some((x) => x.id === a1.id) && due.some((x) => x.key === 'b1'));
  check('O2 阻塞后续', !due.some((x) => x.id === a2.id));
  o.claim(a1.id, { owner: 'test', leaseMs: 60000, now: 0 });
  due = o.due(0);
  check('O2 running 阻塞', !due.some((x) => x.id === a2.id));
  o.succeed(a1.id);
  due = o.due(0);
  check('O2 成功后释放后续', due.some((x) => x.id === a2.id));
}

console.log('\n[O3] 退避与最大次数');
{
  const o = store('backoff');
  const item = o.enqueue({ kind: 'inject', stream: 'card:A', key: 'a1', now: 0 });
  o.claim(item.id, { now: 0 });
  o.fail(item.id, 'boom', { now: 0 });
  check('O3 首次退避 2s', o.get(item.id).nextAt === 2000, String(o.get(item.id).nextAt));
  check('O3 1s 内不到期', o.due(1000).length === 0);
  check('O3 2s 到期', o.due(2000).length === 1);
  for (let i = 2; i <= 5; i++) {
    o.claim(item.id, { now: 2000 * i });
    o.fail(item.id, 'boom', { now: 2000 * i });
  }
  check('O3 5 次后 failed', o.get(item.id).state === 'failed');
  const later = o.enqueue({ kind: 'inject', stream: 'card:A', key: 'a2', now: 0 });
  check('O3 failed 释放后续', o.due(100000).some((x) => x.id === later.id));
}

console.log('\n[O4] wait/recover/retry/drop');
{
  const o = store('life');
  const item = o.enqueue({ kind: 'inject', stream: 'card:A', key: 'a1', now: 0 });
  o.claim(item.id, { owner: 'test', leaseMs: 1000, now: 0 });
  o.wait(item.id, 'no session', 5000, { now: 0 });
  check('O4 wait 状态', o.get(item.id).state === 'waiting');
  check('O4 wait 不到期', o.due(4999).length === 0);
  check('O4 wait 到期', o.due(5000).length === 1);
  o.claim(item.id, { owner: 'test', leaseMs: 1000, now: 5000 });
  const recovered = o.recover(7000);
  check('O4 lease 过期回收', recovered === 1 && o.get(item.id).state === 'pending');
  o.claim(item.id, { now: 7000 });
  o.fail(item.id, 'boom', { now: 7000, maxAttempts: 1 });
  check('O4 手动 failed', o.get(item.id).state === 'failed');
  o.retry(item.id, 9000);
  check('O4 retry 重置', o.get(item.id).state === 'pending' && o.get(item.id).attempts === 0);
  o.drop(item.id, 'card gone');
  check('O4 drop', o.get(item.id).state === 'dropped');
  check('O4 drop 不再出队', o.due(99999).length === 0);
}

console.log('\n[O5] 上限与损坏容错');
{
  const file = path.join(ROOT, 'trim.json');
  const o = createOutbox(file);
  for (let i = 0; i < 260; i++) {
    const item = o.enqueue({ kind: 'inject', stream: 's' + i, key: 'k' + i, now: 0 });
    o.claim(item.id, { now: 0 });
    o.succeed(item.id);
  }
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  check('O5 终态保留上限 200', raw.items.length === 200, String(raw.items.length));
  const active = o.enqueue({ kind: 'inject', stream: 'active', key: 'active', now: 0 });
  const raw2 = JSON.parse(readFileSync(file, 'utf8'));
  check('O5 非终态不被裁', raw2.items.some((item) => item.id === active.id));
  const bad = path.join(ROOT, 'bad.json');
  writeFileSync(bad, '{not json');
  check('O5 损坏回退空', createOutbox(bad).list().length === 0);
}

console.log('\n[O6] 跨进程锁/过期接管');
{
  const file = path.join(ROOT, 'o6.json');
  const a = createOutbox(file);
  const b = createOutbox(file);
  a.enqueue({ kind: 'inject', stream: 'a', key: 'a1', now: 0 });
  b.enqueue({ kind: 'inject', stream: 'b', key: 'b1', now: 0 });
  const c = createOutbox(file);
  check('O6 双实例不丢条目', c.list().length === 2 && c.list().some((x) => x.key === 'a1') && c.list().some((x) => x.key === 'b1'), JSON.stringify(c.list().map((x) => x.key)));
  const lock = path.join(ROOT, 'o6.lock');
  writeFileSync(lock, 'stale');
  const old = new Date(Date.now() - 60000);
  utimesSync(lock, old, old);
  c.enqueue({ kind: 'inject', stream: 'c', key: 'c1', now: 0 });
  check('O6 过期锁可接管', !existsSync(lock) && c.list().some((x) => x.key === 'c1'));
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
