#!/usr/bin/env node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BRIDGE = path.join(HERE, 'codex-bridge.mjs');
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
async function waitFor(fn, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try { const value = await fn(); if (value) return value; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return null;
}

const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-bridge-auth-'));
const port = await freePort();
const token = 'bridge-test-token-123';
const cfg = path.join(ROOT, 'codex-bridge.json');
writeFileSync(cfg, JSON.stringify({ host: '127.0.0.1', port, models: ['test-model'], codexHome: path.join(ROOT, 'codex-home'), authToken: token, timeoutMs: 1000 }, null, 2));
const child = spawn(process.execPath, [BRIDGE, '--config=' + cfg], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
let logs = '';
child.stdout.on('data', (chunk) => { logs += chunk; });
child.stderr.on('data', (chunk) => { logs += chunk; });
try {
  const ready = await waitFor(async () => {
    const r = await fetch(`http://127.0.0.1:${port}/health`);
    return r.ok;
  });
  check('BA1 bridge 启动', !!ready, logs.slice(0, 200));
  const health = await fetch(`http://127.0.0.1:${port}/health`);
  check('BA2 /health 无 token 可用', health.status === 200, String(health.status));
  const noToken = await fetch(`http://127.0.0.1:${port}/v1/models`);
  check('BA3 /v1/models 无 token 401', noToken.status === 401, String(noToken.status));
  const badToken = await fetch(`http://127.0.0.1:${port}/v1/models`, { headers: { Authorization: 'Bearer wrong' } });
  check('BA4 /v1/models 错 token 401', badToken.status === 401, String(badToken.status));
  const good = await fetch(`http://127.0.0.1:${port}/v1/models`, { headers: { Authorization: 'Bearer ' + token } });
  check('BA5 /v1/models 正确 token 200', good.status === 200, String(good.status));
  const post = await fetch(`http://127.0.0.1:${port}/v1/responses`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'test-model', input: [] }) });
  check('BA6 /v1/responses 无 token 401', post.status === 401, String(post.status));
} finally {
  try { child.kill('SIGKILL'); } catch {}
  rmSync(ROOT, { recursive: true, force: true });
}
console.log(`\n==== ${pass} passed, ${fail} failed ====`);
process.exit(fail ? 1 : 0);
