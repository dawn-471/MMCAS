#!/usr/bin/env node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createExpertWatch, triggerKey } from './watch.mjs';

const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-expert-watch-'));
let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
function card(id, overrides = {}) {
  return { id, title: id, status: 'todo', owner: 'coder', priority: 'P1', deps: '', updated: '2026-11-15', body: '', ...overrides };
}

const file = path.join(ROOT, 'watch.json');
const watch = createExpertWatch(file);
let cards = [card('T-001')];

console.log('\n[W1] 首次 baseline');
{
  let triggers = watch.scan(cards, { phase: 'modeling' });
  check('W1 baseline 无触发', triggers.length === 0, JSON.stringify(triggers));
}

console.log('\n[W2] Guide 触发');
{
  cards.push(card('T-002', { priority: 'P0' }));
  let triggers = watch.scan(cards, { phase: 'modeling' });
  check('W2 card.created:P0', triggers.some((t) => t.mode === 'guide' && t.rule === 'card.created:P0' && t.cardId === 'T-002'), JSON.stringify(triggers));
  cards[0] = { ...cards[0], deps: 'T-002', updated: '2026-11-16' };
  triggers = watch.scan(cards, { phase: 'modeling' });
  check('W2 deps.changed', triggers.some((t) => t.rule === 'deps.changed' && t.cardId === 'T-001'), JSON.stringify(triggers));
  triggers = watch.scan(cards, { phase: 'solving' });
  check('W2 phase.changed', triggers.some((t) => t.rule === 'phase.changed'), JSON.stringify(triggers));
}

console.log('\n[W3] Reviewer 触发');
{
  cards[0] = { ...cards[0], status: 'done', owner: 'coder', updated: '2026-11-17' };
  let triggers = watch.scan(cards, { phase: 'solving' });
  check('W3 card.done', triggers.some((t) => t.mode === 'reviewer' && t.rule === 'card.done' && t.cardId === 'T-001'), JSON.stringify(triggers));
  cards[0] = { ...cards[0], status: 'todo', rework: 1, updated: '2026-11-18' };
  triggers = watch.scan(cards, { phase: 'solving' });
  check('W3 card.rework', triggers.some((t) => t.mode === 'reviewer' && t.rule === 'card.rework' && t.cardId === 'T-001'), JSON.stringify(triggers));
}

console.log('\n[W4] 去重与持久化');
{
  let triggers = watch.scan(cards, { phase: 'solving' });
  check('W4 同修订不重复', triggers.length === 0, JSON.stringify(triggers));
  const watch2 = createExpertWatch(file);
  triggers = watch2.scan(cards, { phase: 'solving' });
  check('W4 重启后不重复', triggers.length === 0, JSON.stringify(triggers));
  const history = watch2.listHistory(10);
  check('W4 history 保留', history.length >= 4, String(history.length));
  check('W4 key 稳定', triggerKey(history[0]) === triggerKey({ ...history[0] }));
}

console.log('\n[W5] 规则开关');
{
  const file2 = path.join(ROOT, 'watch2.json');
  const watch3 = createExpertWatch(file2);
  const base = [card('T-100')];
  watch3.scan(base, {});
  const next = [card('T-101', { priority: 'P0' })];
  const triggers = watch3.scan(next, { guide: { triggers: [] } });
  check('W5 关闭 guide 规则', !triggers.some((t) => t.mode === 'guide'), JSON.stringify(triggers));
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
