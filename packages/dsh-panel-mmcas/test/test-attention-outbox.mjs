#!/usr/bin/env node
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply } from '../lib/index.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORE = path.resolve(HERE, '..', '..', 'core');
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-attention-outbox-'));
let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
async function waitFor(fn, timeoutMs = 8000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await fn();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  return null;
}

const WS = path.join(ROOT, 'ws');
const LOCAL = path.join(ROOT, 'local');
mkdirSync(path.join(WS, 'tasks'), { recursive: true });
mkdirSync(path.join(WS, 'notices'), { recursive: true });
mkdirSync(path.join(LOCAL, 'coder'), { recursive: true });
writeFileSync(path.join(WS, 'tasks', 'T-001.md'), `---\nid: T-001\ntitle: attention\nstatus: doing\nowner: coder\npriority: P1\ncreated: 2026-11-16\nupdated: 2026-11-16\ndeps: []\n---\n## 目标\nattention\n\n## 产出物\n- [ ]\n\n## 进度记录\n- 2026-11-16 10:00 [coder|waiting] 问题：缺失值？\n- 2026-11-16 10:10 [modeler|answer] 用中位数\n\n## 批注\n`);
writeFileSync(path.join(LOCAL, 'coder', 'poller.json'), JSON.stringify({ mode: 'off', sessions: { 'T-001': 's1' }, enabled: false, autoClaim: false }) + '\n');

const injected = [];
const disposers = [];
const ctx = {
  logger: { info: () => {}, warn: () => {}, error: () => {} },
  sessions: { list: () => [{ id: 's1', updatedAt: Date.now() }] },
  agents: { get: (id) => id === 's1' ? {
    followup: (msg) => injected.push({ sessionId: id, mode: 'queue', text: msg.content[0].text }),
    steer: (msg) => injected.push({ sessionId: id, mode: 'steer', text: msg.content[0].text }),
  } : null },
  tokenMeter: { measure: () => ({ totalTokens: 0, surfaceTokens: 0, nodes: [] }) },
  on: (event, fn) => { if (event === 'dispose') disposers.push(fn); },
};
apply(ctx, { workspaceDir: WS, localDir: LOCAL, role: 'coder', port: 59172, autoSync: false, a2a: false, coreDir: CORE });
await waitFor(async () => { try { return (await fetch('http://127.0.0.1:59172/api/state')).ok ? true : null; } catch { return null; } });

async function scan() {
  const response = await fetch('http://127.0.0.1:59172/api/attention/scan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  return response.json();
}

console.log('\n[AT1] answer → owner outbox → session');
{
  let result = await scan();
  check('AT1 scan ok', result.ok === true, JSON.stringify(result).slice(0, 160));
  const msg = await waitFor(() => injected.find((item) => /MMCAS 回答 T-001/.test(item.text)));
  check('AT1 注入回答', !!msg && /用中位数/.test(msg.text), JSON.stringify(injected));
  check('AT1 注入到 s1', msg?.sessionId === 's1', msg?.sessionId || '');
  const before = injected.length;
  result = await scan();
  check('AT1 二次 scan 不重复', injected.length === before, `${before} -> ${injected.length}`);
  const status = await (await fetch('http://127.0.0.1:59172/api/attention/status')).json();
  check('AT1 delivered 计数', status.delivered >= 1, JSON.stringify(status));
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
for (const fn of disposers) { try { fn(); } catch {} }
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
