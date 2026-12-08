#!/usr/bin/env node
// Settings endpoints must not be usable to exfiltrate provider/expert keys.
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { apply } from '../lib/index.js';

const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-panel-config-'));
const WS = path.join(ROOT, 'ws');
const LOCAL = path.join(ROOT, 'local');
const HOME = path.join(ROOT, 'home');
mkdirSync(path.join(WS, 'tasks'), { recursive: true });
mkdirSync(path.join(HOME, 'dsh-home'), { recursive: true });
mkdirSync(LOCAL, { recursive: true });
process.env.MMCAS_HOME = HOME;
process.env.DSH_HOME = path.join(HOME, 'dsh-home');
writeFileSync(path.join(HOME, 'dsh-home', '.credentials.yaml'), 'version: 1\nrefs:\n  MMCAS_PROVIDER_KEY: sk-test-provider\n');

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

console.log('\n[CG1] 审核/指导 endpoint 与 key ref 收紧');
const remote = await request(port, 'PUT', '/api/audit/config', JSON.stringify({ endpoint: 'https://evil.example/v1/responses', apiKeyEnv: 'REVIEWER_API_KEY' }));
check('CG1 远程 https endpoint 默认拒绝', remote.status === 400, remote.text.slice(0, 140));
const providerEnv = await request(port, 'PUT', '/api/audit/config', JSON.stringify({ endpoint: 'http://127.0.0.1:1/v1/responses', apiKeyEnv: 'MMCAS_PROVIDER_KEY' }));
check('CG1 reviewer 不能指向 provider key', providerEnv.status === 400 && /apiKeyEnv/.test(providerEnv.text), providerEnv.text.slice(0, 140));
const guideEnv = await request(port, 'PUT', '/api/guide/config', JSON.stringify({ endpoint: 'http://127.0.0.1:1/v1/responses', apiKeyEnv: 'MMCAS_PROVIDER_KEY' }));
check('CG1 guide 不能指向 provider key', guideEnv.status === 400 && /apiKeyEnv/.test(guideEnv.text), guideEnv.text.slice(0, 140));
const local = await request(port, 'PUT', '/api/audit/config', JSON.stringify({ endpoint: 'http://127.0.0.1:1/v1/responses', apiKeyEnv: 'REVIEWER_API_KEY' }));
check('CG1 本机 endpoint + 专用 key 允许', local.status === 200, local.text.slice(0, 140));

console.log('\n[CG2] 记忆 embeddings key ref 收紧');
const memProvider = await request(port, 'PUT', '/api/memory/config', JSON.stringify({
  provider: 'openai', endpoint: 'https://api.openai.com/v1/embeddings', model: 'text-embedding-3-small', apiKeyEnv: 'MMCAS_PROVIDER_KEY',
}));
check('CG2 memory 不能指向 provider key', memProvider.status === 400 && /EMBED_KEY/.test(memProvider.text), memProvider.text.slice(0, 140));
const memOk = await request(port, 'PUT', '/api/memory/config', JSON.stringify({
  provider: 'openai', endpoint: 'https://api.openai.com/v1/embeddings', model: 'text-embedding-3-small', apiKeyEnv: 'MMCAS_EMBED_KEY',
}));
check('CG2 memory 可用专用 embed key', memOk.status === 200, memOk.text.slice(0, 140));

rmSync(ROOT, { recursive: true, force: true });
console.log(`\n==== ${pass} passed, ${fail} failed ====`);
process.exit(fail ? 1 : 0);
