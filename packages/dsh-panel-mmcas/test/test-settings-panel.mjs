#!/usr/bin/env node
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply } from '../lib/index.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORE = path.resolve(HERE, '..', '..', 'core');

const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-settings-panel-'));
const WS = path.join(ROOT, 'ws');
const LOCAL = path.join(ROOT, 'local');
const HOME = path.join(ROOT, 'home');
const DSH = path.join(ROOT, 'dsh');
mkdirSync(path.join(WS, 'tasks'), { recursive: true });
mkdirSync(path.join(WS, 'notices'), { recursive: true });
mkdirSync(LOCAL, { recursive: true });
mkdirSync(HOME, { recursive: true });
mkdirSync(path.join(DSH, 'profiles', 'web'), { recursive: true });
writeFileSync(path.join(DSH, 'profiles', 'web', 'cordis.patch.yml'), '[]\n');
writeFileSync(path.join(DSH, 'profiles', 'web', 'package.json'), JSON.stringify({ name: 'dsh-profile-web' }) + '\n');
const providersFile = path.join(ROOT, 'providers.yaml');
writeFileSync(providersFile, [
  'providers:',
  '  - id: mock-a',
  '    name: Mock A',
  '    base_url: https://mock-a.example/v1',
  '    api_key: sk-mock-a-secret',
  '    models: [mock-a-1, mock-a-2]',
  '  - id: mock-b',
  '    name: Mock B',
  '    base_url: https://mock-b.example/v1',
  '    api_key: sk-mock-b-secret',
  '    models: [mock-b-1]',
  'default: mock-a',
  '',
].join('\n'));
process.env.MMCAS_HOME = HOME;
process.env.DSH_HOME = DSH;
process.env.MMCAS_PROVIDERS = providersFile;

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
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}
async function waitPort(port, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try { const response = await fetch(`http://127.0.0.1:${port}/api/state`); if (response.ok) return true; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}
async function api(base, method, p, body) {
  const r = await fetch(base + p, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const j = await r.json().catch(() => null);
  return { status: r.status, ok: r.ok, body: j };
}

const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const disposers = [];
const ctx = {
  logger: { info() {}, warn() {}, error() {} },
  sessions: { list: () => [] },
  agents: { get: () => null },
  tokenMeter: { measure: () => ({ totalTokens: 0, surfaceTokens: 0, nodes: [] }) },
  on(event, fn) { if (event === 'dispose') disposers.push(fn); },
};
apply(ctx, { workspaceDir: WS, localDir: LOCAL, role: 'coder', port, autoSync: false, a2a: false, coreDir: CORE });
await waitPort(port);

console.log('\n[ST1] Providers');
{
  const list = await api(base, 'GET', '/api/providers');
  check('ST1 provider 列表', list.ok && list.body.ok && list.body.providers.length === 2, JSON.stringify(list.body));
  check('ST1 不回显 key', !JSON.stringify(list.body).includes('sk-mock-a-secret') && list.body.providers[0].hasKey === true, JSON.stringify(list.body.providers?.[0]));
  const good = await api(base, 'POST', '/api/providers/switch', { id: 'mock-a', model: 'mock-a-2', dryRun: true });
  check('ST1 dry-run 切换', good.status === 200 && good.body.ok === true, JSON.stringify(good.body));
  const badModel = await api(base, 'POST', '/api/providers/switch', { id: 'mock-a', model: 'nope', dryRun: true });
  check('ST1 非法模型拒绝', badModel.status === 400 && badModel.body.ok === false, JSON.stringify(badModel.body));
  const badId = await api(base, 'POST', '/api/providers/switch', { id: 'nope', dryRun: true });
  check('ST1 非法来源拒绝', badId.status === 400 && badId.body.ok === false, JSON.stringify(badId.body));
}

console.log('\n[ST2] Memory config / stats / archive');
{
  const initial = await api(base, 'GET', '/api/memory/config');
  check('ST2 默认 hash', initial.ok && initial.body.config.provider === 'hash', JSON.stringify(initial.body));
  const saved = await api(base, 'PUT', '/api/memory/config', {
    provider: 'openai',
    endpoint: 'https://embed.example/v1/embeddings',
    model: 'embed-1',
    apiKeyEnv: 'EMBED_KEY',
    dim: 1536,
    batchSize: 8,
    timeoutMs: 10000,
    maxChars: 1000,
  });
  check('ST2 保存 embeddings 配置', saved.ok && saved.body.config.model === 'embed-1', JSON.stringify(saved.body));
  const file = path.join(HOME, 'memory-embed.json');
  check('ST2 配置落盘且无明文 key', existsSync(file) && !readFileSync(file, 'utf8').includes('sk-'), file);
  const loaded = await api(base, 'GET', '/api/memory/config');
  check('ST2 读回配置', loaded.ok && loaded.body.config.provider === 'openai' && loaded.body.config.dim === 1536, JSON.stringify(loaded.body));
  const bad = await api(base, 'PUT', '/api/memory/config', { provider: 'openai', endpoint: '', model: '' });
  check('ST2 缺 endpoint 拒绝', bad.status === 400 && bad.body.ok === false, JSON.stringify(bad.body));
  const stats = await api(base, 'GET', '/api/memory/stats?staleDays=30');
  check('ST2 索引统计可用', stats.ok && stats.body.ok === true && stats.body.docs !== undefined, JSON.stringify(stats.body).slice(0, 200));
  const archive = await api(base, 'POST', '/api/memory/archive', { before: '2026-01-01', apply: false });
  check('ST2 归档预检可用', archive.ok && archive.body.ok === true && Array.isArray(archive.body.items), JSON.stringify(archive.body).slice(0, 200));
}

console.log('\n[ST3] Team / HA 设置');
{
  const team = {
    version: 1,
    repo: 'git@example/team.git',
    tailscale: { enabled: true },
    captain: 'coder',
    deputy: 'writer',
    permissions: { mode: 'equal' },
    transport: { profile: 'tailscale-hybrid' },
    experts: {
      host: 'coder',
      mode: 'notify',
      ha: { enabled: true, candidates: ['coder', 'modeler'], leaseSec: 120, heartbeatSec: 30, claimDelaySec: 15 },
      guide: { enabled: true, triggers: [], dailyBudgetCny: 50 },
      reviewer: { enabled: true, triggers: [], dailyBudgetCny: 30 },
    },
  };
  const saved = await api(base, 'POST', '/api/team', team);
  check('ST3 保存 team/HA', saved.ok && saved.body.ok === true, JSON.stringify(saved.body));
  const read = await api(base, 'GET', '/api/team');
  check('ST3 HA 配置回读', read.ok && read.body.team.experts.ha.enabled === true && read.body.team.experts.ha.candidates.join(',') === 'coder,modeler', JSON.stringify(read.body.team?.experts?.ha));
  const state = await api(base, 'GET', '/api/state');
  check('ST3 state 带 team/HA', state.ok && state.body.team?.experts?.ha?.enabled === true, JSON.stringify(state.body.team?.experts?.ha));
}

for (const fn of disposers) { try { fn(); } catch {} }
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
process.exit(fail === 0 ? 0 : 1);
