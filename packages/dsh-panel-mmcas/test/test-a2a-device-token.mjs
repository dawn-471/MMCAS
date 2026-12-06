#!/usr/bin/env node
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { apply } from '../lib/index.js';

const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-a2a-device-token-'));
const WS = path.join(ROOT, 'ws');
const LOCAL = path.join(ROOT, 'local');
mkdirSync(path.join(WS, 'tasks'), { recursive: true });
mkdirSync(path.join(WS, 'notices'), { recursive: true });
mkdirSync(LOCAL, { recursive: true });
const tokenFile = path.join(LOCAL, 'a2a-token.txt');
writeFileSync(tokenFile, 'device-token-1\n');
writeFileSync(path.join(WS, 'a2a-tokens.json'), JSON.stringify({ coder: 'legacy-token' }) + '\n');
writeFileSync(path.join(WS, 'team.json'), JSON.stringify({
  version: 1,
  captain: 'coder',
  permissions: { mode: 'equal' },
  experts: { host: '', mode: 'observe' },
}, null, 2) + '\n');
writeFileSync(path.join(WS, 'members.json'), JSON.stringify({
  version: 1,
  members: [{ device: os.hostname(), person: 'me', role: 'coder', captain: true, status: 'claimed' }],
}, null, 2) + '\n');
let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
function hash(text) { return createHash('sha256').update(text).digest('hex'); }
function members() { return JSON.parse(readFileSync(path.join(WS, 'members.json'), 'utf8')); }
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => { const port = srv.address().port; srv.close(() => resolve(port)); });
  });
}
async function waitPort(port, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/api/state`); if (r.ok) return true; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}
const port = await freePort();
const a2aPort = await freePort();
const disposers = [];
const ctx = {
  logger: { info() {}, warn() {}, error() {} },
  sessions: { list: () => [] },
  agents: { get: () => null },
  tokenMeter: { measure: () => ({ totalTokens: 0, surfaceTokens: 0, nodes: [] }) },
  on(event, fn) { if (event === 'dispose') disposers.push(fn); },
};
apply(ctx, { workspaceDir: WS, localDir: LOCAL, role: 'coder', port, autoSync: false, a2a: { port: a2aPort, bind: '127.0.0.1' } });
await waitPort(port);
await new Promise((resolve) => setTimeout(resolve, 500));
const base = `http://127.0.0.1:${port}`;
async function api(method, p, body) {
  const r = await fetch(base + p, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json().catch(() => null) };
}

console.log('\n[AD1] 启动发布设备 token 哈希');
{
  check('AD1 本地 token 未变', readFileSync(tokenFile, 'utf8').trim() === 'device-token-1');
  check('AD1 members 写入哈希', members().members[0].a2aTokenHash === hash('device-token-1'), JSON.stringify(members().members[0]));
  const status = await api('GET', '/api/a2a/status');
  check('AD1 状态含 tokenHashCount', status.body?.tokenHashCount === 1, JSON.stringify(status.body));
}

console.log('\n[AD2] 轮换当前设备 token');
{
  const r = await api('POST', '/api/a2a/tokens/rotate', { role: 'coder' });
  check('AD2 轮换成功', r.status === 200 && r.body?.mode === 'device', JSON.stringify(r.body));
  const next = readFileSync(tokenFile, 'utf8').trim();
  check('AD2 token 已换', next && next !== 'device-token-1');
  check('AD2 哈希已更新', members().members[0].a2aTokenHash === hash(next), JSON.stringify(members().members[0]));
  check('AD2 A2A 重启', r.body?.restartRequired === true);
}

console.log('\n[AD3] 吊销当前设备 token');
{
  const r = await api('POST', '/api/a2a/tokens/revoke', { role: 'coder' });
  check('AD3 吊销成功', r.status === 200 && r.body?.mode === 'device', JSON.stringify(r.body));
  check('AD3 哈希已清空', members().members[0].a2aTokenHash === '', JSON.stringify(members().members[0]));
  const next = readFileSync(tokenFile, 'utf8').trim();
  check('AD3 本机保留新 token 防重放', !!next && next !== 'device-token-1');
  check('AD3 吊销状态持久化', existsSync(path.join(LOCAL, 'a2a-revoked.json')));
}

for (const fn of disposers) { try { fn(); } catch {} }
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
process.exit(fail === 0 ? 0 : 1);
