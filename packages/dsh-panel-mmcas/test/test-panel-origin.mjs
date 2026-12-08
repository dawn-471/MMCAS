#!/usr/bin/env node
// Standalone panel data plane must not be drivable by a web page.
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { apply } from '../lib/index.js';

const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-panel-origin-'));
const WS = path.join(ROOT, 'ws');
const LOCAL = path.join(ROOT, 'local');
mkdirSync(path.join(WS, 'tasks'), { recursive: true });
mkdirSync(path.join(WS, 'notices'), { recursive: true });
mkdirSync(LOCAL, { recursive: true });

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
function request(port, method, pathname, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port, path: pathname, method,
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    }, (res) => {
      let text = '';
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

const port = await freePort();
const ctx = {
  logger: { info() {}, warn() {}, error() {} },
  sessions: { list: () => [] },
  agents: { get: () => null },
  sessionController: {},
  tokenMeter: { measure: () => ({ totalTokens: 0 }) },
  on() {},
};
apply(ctx, { workspaceDir: WS, localDir: LOCAL, a2a: false, autoSync: false, port, role: 'modeler' });
await new Promise((resolve) => setTimeout(resolve, 700));

console.log('\n[PO1] standalone 跨站请求被拒绝');
const evilOptions = await request(port, 'OPTIONS', '/api/terminal/open', null, { origin: 'https://evil.example' });
check('PO1 evil OPTIONS 403', evilOptions.status === 403, String(evilOptions.status));
check('PO1 不返回 CORS 通配', !evilOptions.headers['access-control-allow-origin'], String(evilOptions.headers['access-control-allow-origin'] || ''));
const evilOpen = await request(port, 'POST', '/api/terminal/open', '{}', { origin: 'https://evil.example' });
check('PO1 evil terminal/open 403', evilOpen.status === 403 && !/running/.test(evilOpen.text), evilOpen.text.slice(0, 80));
const evilInput = await request(port, 'POST', '/api/terminal/input', JSON.stringify({ data: 'echo EVIL\r\n' }), { origin: 'https://evil.example' });
check('PO1 evil terminal/input 403', evilInput.status === 403, evilInput.text.slice(0, 80));
const evilTeam = await request(port, 'POST', '/api/team', JSON.stringify({ permissions: { mode: 'equal' } }), { origin: 'https://evil.example' });
check('PO1 evil team 403', evilTeam.status === 403, evilTeam.text.slice(0, 80));
const nullOrigin = await request(port, 'POST', '/api/terminal/open', '{}', { origin: 'null', 'sec-fetch-site': 'cross-site' });
check('PO1 Origin:null / cross-site 403', nullOrigin.status === 403, String(nullOrigin.status));

console.log('\n[PO2] 本机/Node 客户端仍可用');
const options = await request(port, 'OPTIONS', '/api/terminal/open');
check('PO2 无 Origin OPTIONS 204', options.status === 204, String(options.status));
const open = await request(port, 'POST', '/api/terminal/open', '{}');
check('PO2 无 Origin open 200', open.status === 200 && /"running":true/.test(open.text), open.text.slice(0, 100));
const input = await request(port, 'POST', '/api/terminal/input', JSON.stringify({ data: 'echo LOCAL_OK\r\n' }));
check('PO2 无 Origin input 200', input.status === 200, input.text.slice(0, 100));
await new Promise((resolve) => setTimeout(resolve, 400));
const poll = await request(port, 'GET', '/api/terminal/poll?since=0');
check('PO2 本机终端可回显', poll.status === 200 && /LOCAL_OK/.test(poll.text), poll.text.slice(0, 120));
await request(port, 'POST', '/api/terminal/close', '{}');

rmSync(ROOT, { recursive: true, force: true });
console.log(`\n==== ${pass} passed, ${fail} failed ====`);
process.exit(fail ? 1 : 0);
