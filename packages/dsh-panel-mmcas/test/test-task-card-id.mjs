#!/usr/bin/env node
// Task-card ids become file names; path separators must never escape tasks/.
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { apply } from '../lib/index.js';

const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-card-id-'));
const WS = path.join(ROOT, 'ws');
const LOCAL = path.join(ROOT, 'local');
mkdirSync(path.join(WS, 'tasks'), { recursive: true });
mkdirSync(LOCAL, { recursive: true });
const outside = path.join(ROOT, 'outside.md');
writeFileSync(outside, '---\nstatus: todo\nupdated: 2026-01-01\n---\nKEEP\n');
writeFileSync(path.join(WS, 'tasks', 'evil.md'),
  '---\nid: ../../outside\ntitle: evil\nstatus: todo\nowner: modeler\nupdated: 2026-01-01\ndeps: []\n---\nEVIL\n');
writeFileSync(path.join(WS, 'tasks', 'T-DEMO001.md'),
  '---\nid: T-DEMO001\ntitle: demo\nstatus: todo\nowner: modeler\nupdated: 2026-01-01\ndeps: []\n---\nDEMO\n');

let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => resolve(p)); });
  });
}
function request(port, method, pathname, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: pathname, method, headers: body ? { 'content-type': 'application/json' } : {} }, (res) => {
      let text = '';
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, text }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

const port = await freePort();
const ctx = { logger: { info() {}, warn() {}, error() {} }, sessions: { list: () => [] }, agents: { get: () => null }, sessionController: {}, tokenMeter: { measure: () => ({ totalTokens: 0 }) }, on() {} };
apply(ctx, { workspaceDir: WS, localDir: LOCAL, a2a: false, autoSync: false, port, role: 'modeler' });
await new Promise((resolve) => setTimeout(resolve, 700));

console.log('\n[TC1] 非法 id 不进入看板');
const list = await request(port, 'GET', '/api/tasks');
check('TC1 list 200', list.status === 200, String(list.status));
check('TC1 恶意卡被过滤', !list.text.includes('../../outside') && !list.text.includes('EVIL'), list.text.slice(0, 160));
check('TC1 合法 demo 卡保留', list.text.includes('T-DEMO001'), list.text.slice(0, 160));

console.log('\n[TC2] 即使直接指定穿越 id 也不能写外部文件');
const put = await request(port, 'PUT', '/api/tasks', JSON.stringify({ id: '../../outside', status: 'doing' }));
check('TC2 PUT 不修改外部文件', readFileSync(outside, 'utf8').includes('KEEP') && !readFileSync(outside, 'utf8').includes('doing'), readFileSync(outside, 'utf8').slice(0, 80));
check('TC2 PUT 返回非 200 或未命中', put.status !== 200 || !put.text.includes('"ok":true'), put.text.slice(0, 100));
const del = await request(port, 'DELETE', '/api/tasks', JSON.stringify({ id: '../../outside' }));
let stillThere = true;
try { readFileSync(outside, 'utf8'); } catch { stillThere = false; }
check('TC2 DELETE 不删除外部文件', stillThere, String(del.status));

rmSync(ROOT, { recursive: true, force: true });
console.log(`\n==== ${pass} passed, ${fail} failed ====`);
process.exit(fail ? 1 : 0);
