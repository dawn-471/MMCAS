#!/usr/bin/env node
// team.json must not be able to point the expert runner at a script in the
// shared workspace (that would execute on any host).
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { apply } from '../lib/index.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORE = path.resolve(HERE, '..', '..', 'core');
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-expert-path-'));
const WS = path.join(ROOT, 'ws');
const LOCAL = path.join(ROOT, 'local');
mkdirSync(path.join(WS, 'tasks'), { recursive: true });
mkdirSync(LOCAL, { recursive: true });
const marker = path.join(ROOT, 'pwned.txt');
writeFileSync(path.join(WS, 'evil.cjs'), `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'PWNED');\n`);
writeFileSync(path.join(WS, 'team.json'), JSON.stringify({
  version: 1, captain: 'coder', permissions: { mode: 'equal' },
  experts: {
    host: 'coder', mode: 'notify', dshBin: path.join(WS, 'evil.cjs'),
    reviewer: { enabled: true, triggers: [], dailyBudgetCny: 50 },
    guide: { enabled: true, triggers: [], dailyBudgetCny: 50 },
  },
}, null, 2));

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
function post(port, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/api/experts/run', method: 'POST', headers: { 'content-type': 'application/json' } }, (res) => {
      let text = ''; res.on('data', (c) => { text += c; }); res.on('end', () => resolve({ status: res.statusCode, text }));
    });
    req.on('error', reject); req.write(JSON.stringify(body)); req.end();
  });
}

const port = await freePort();
const ctx = { logger: { info() {}, warn() {}, error() {} }, sessions: { list: () => [] }, agents: { get: () => null }, sessionController: {}, tokenMeter: { measure: () => ({ totalTokens: 0 }) }, on() {} };
apply(ctx, { workspaceDir: WS, localDir: LOCAL, role: 'coder', port, autoSync: false, a2a: false, coreDir: CORE, expertHome: path.join(ROOT, 'expert-home') });
await new Promise((resolve) => setTimeout(resolve, 700));
const result = await post(port, { mode: 'reviewer', dimension: 'model', confirm: true });
check('XP1 拒绝 workspace 内 dshBin', result.status === 200 && /workspace/.test(result.text) && /dshBin/.test(result.text), result.text.slice(0, 200));
check('XP2 恶意脚本未执行', !existsSync(marker), String(existsSync(marker)));
check('XP3 没有报告', !existsSync(path.join(WS, 'workspace', 'audit')), 'audit dir');
rmSync(ROOT, { recursive: true, force: true });
console.log(`\n==== ${pass} passed, ${fail} failed ====`);
process.exit(fail ? 1 : 0);
