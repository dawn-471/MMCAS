#!/usr/bin/env node
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createAssignments } from './assignments.mjs';

const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-assignments-test-'));
let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
function store(name) {
  return createAssignments(path.join(ROOT, `${name}.json`));
}

console.log('\n[A1] 生命周期');
{
  const s = store('life');
  const item = s.create({ cardId: 'T-C001', sessionId: 's1' });
  check('A1 create pending', item.state === 'pending' && item.cardId === 'T-C001', JSON.stringify(item));
  s.started(item.id);
  check('A1 started running', s.get(item.id).state === 'running' && s.get(item.id).attempts === 1);
  s.ended(item.id, 'done');
  check('A1 ended done', s.get(item.id).state === 'ended' && s.get(item.id).outcome === 'done');
  check('A1 list', s.list({ cardId: 'T-C001' }).length === 1);
}

console.log('\n[A2] 新派工结束旧派工');
{
  const s = store('supersede');
  const first = s.create({ cardId: 'T-001', sessionId: 's1' });
  s.started(first.id);
  const second = s.create({ cardId: 'T-001', sessionId: 's2' });
  check('A2 旧派工 released', s.get(first.id).outcome === 'released');
  check('A2 新派工 pending', s.get(second.id).state === 'pending');
  check('A2 activeForCard', s.activeForCard('T-001').id === second.id);
}

console.log('\n[A3] session 复用');
{
  const s = store('session');
  const first = s.create({ cardId: 'T-001', sessionId: 's1' });
  s.ended(first.id, 'rework');
  const second = s.create({ cardId: 'T-001' });
  s.setSession(second.id, s.sessionForCard('T-001'));
  check('A3 sessionForCard 取最近', s.sessionForCard('T-001') === 's1');
  check('A3 setSession', s.get(second.id).sessionId === 's1');
  check('A3 latestForCard', s.latestForCard('T-001').id === second.id);
}

console.log('\n[A4] 重启恢复');
{
  const s = store('recover');
  const item = s.create({ cardId: 'T-001', sessionId: 's1' });
  s.started(item.id);
  const count = s.recoverInterrupted();
  check('A4 running 转 interrupted', count === 1 && s.get(item.id).outcome === 'interrupted');
}

console.log('\n[A5] poller 迁移');
{
  const s = store('migrate');
  const count = s.migrateFromPoller({
    claims: [{ id: 'T-001', sessionId: 's1', at: '2026-11-14T10:00:00Z' }],
    sessions: { 'T-002': 's2' },
  });
  check('A5 迁移 1 条 claim', count === 1 && s.list().length === 1);
  check('A5 claim 字段', s.list()[0].cardId === 'T-001' && s.list()[0].sessionId === 's1' && s.list()[0].outcome === 'released');
  const s2 = store('migrate-sessions');
  const count2 = s2.migrateFromPoller({ claims: [], sessions: { 'T-002': 's2' } });
  check('A5 迁移 sessions', count2 === 1 && s2.list()[0].cardId === 'T-002');
}

console.log('\n[A6] 上限与损坏容错');
{
  const file = path.join(ROOT, 'trim.json');
  const s = createAssignments(file);
  for (let i = 0; i < 210; i++) {
    const item = s.create({ cardId: `T-${i}` });
    s.ended(item.id, 'done');
  }
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  check('A6 保留上限 200', raw.items.length === 200, String(raw.items.length));
  const active = s.create({ cardId: 'T-active' });
  const raw2 = JSON.parse(readFileSync(file, 'utf8'));
  check('A6 非 ended 不被裁', raw2.items.some((item) => item.id === active.id));
  const bad = path.join(ROOT, 'bad.json');
  writeFileSync(bad, '{not json');
  const s2 = createAssignments(bad);
  check('A6 损坏文件回退空', s2.list().length === 0);
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
